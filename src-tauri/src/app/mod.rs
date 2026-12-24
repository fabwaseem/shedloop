// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Glue between the core and the window: state, background jobs and events.
pub mod coach;
pub mod config;
pub mod housekeeping;
pub mod jobs;
pub mod practice;
pub mod recorder;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use serde::Serialize;
use tauri::ipc::Channel;

use crate::core::audio::mic::Mic;
use crate::core::audio::pcm::Pcm;
use crate::core::engine::player::{Event, Order, Player, State};
use crate::core::engine::{Mix, Song};
use crate::core::midi::{Connection, Trigger};
use crate::core::separate::stem_path;
use crate::db::{Db, check_id};
use crate::error::{AppError, Result};
use config::Settings;

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Everything the window can be told about.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AppEvent {
    Player { state: State },
    Jobs { jobs: Vec<jobs::JobView> },
    /// Something about this song changed outside the window's own requests.
    Changed { song_id: String, ready: bool },
    Exported { path: String },
    Problem { error: AppError },
    Tuner { midi: Option<f64>, hz: f64, level: f32 },
    Recording { seconds: f64, level: f32 },
    /// None when the coach has stopped.
    Coach { view: Option<Box<coach::View>> },
    CoachLevel { level: f32 },
    /// The microphone went away while recording.
    RecordingEnded,
    Midi { trigger: Trigger },
}

#[derive(Default)]
pub struct Events(Mutex<Option<Channel<AppEvent>>>);

impl Events {
    pub fn connect(&self, c: Channel<AppEvent>) {
        *lock(&self.0) = Some(c);
    }

    pub fn send(&self, e: AppEvent) {
        if let Some(c) = lock(&self.0).as_ref() {
            let _ = c.send(e);
        }
    }
}

/// The song on the player.
#[derive(Debug, Clone)]
pub struct Open {
    pub id: String,
    pub looped: Option<(f64, f64)>,
    pub mix: Mix,
}

pub struct App {
    pub root: PathBuf,
    pub model: PathBuf,
    pub db: Db,
    pub events: Arc<Events>,
    pub jobs: jobs::Queue,
    pub player: OnceLock<Player>,
    pub open: Mutex<Option<Open>>,
    pub practice: Mutex<practice::Tracker>,
    pub tuner: Mutex<Option<Mic>>,
    pub recording: Mutex<Option<recorder::Recording>>,
    pub coach: Mutex<Option<coach::Session>>,
    /// The part the coach measured last, kept because measuring takes a moment.
    pub reference: Mutex<Option<(String, Arc<crate::core::analysis::coach::Reference>)>>,
    pub midi: Mutex<Option<(String, Connection)>>,
}

impl App {
    pub fn new(root: PathBuf, model: PathBuf) -> Result<Arc<Self>> {
        std::fs::create_dir_all(root.join("songs"))?;
        let db = Db::open(&root.join("library.db"))?;
        let app = Arc::new(Self {
            root,
            model,
            db,
            events: Arc::default(),
            jobs: jobs::Queue::default(),
            player: OnceLock::new(),
            open: Mutex::new(None),
            practice: Mutex::default(),
            tuner: Mutex::new(None),
            recording: Mutex::new(None),
            coach: Mutex::new(None),
            reference: Mutex::new(None),
            midi: Mutex::new(None),
        });
        let weak = Arc::downgrade(&app);
        let player = Player::start(move |e| {
            let Some(app) = weak.upgrade() else { return };
            match e {
                Event::State(state) => {
                    if let Err(e) = lock(&app.practice).heard(&state, &app.db) {
                        tracing::error!(error = %e, "history");
                    }
                    if let Some(c) = lock(&app.coach).as_ref() {
                        c.heard(&state);
                    }
                    app.events.send(AppEvent::Player { state });
                }
                Event::Began(at) => {
                    if let Some(r) = lock(&app.recording).as_ref() {
                        r.began(at);
                    }
                    if let Some(c) = lock(&app.coach).as_ref() {
                        c.began(at);
                    }
                }
                Event::Failed(error) => {
                    if let Some(c) = lock(&app.coach).as_ref() {
                        c.end();
                    }
                    app.events.send(AppEvent::Problem { error });
                }
            }
        })?;
        let _ = app.player.set(player);
        app.apply_settings(&app.settings()?);
        Ok(app)
    }

    pub fn order(&self, o: Order) {
        if let Some(p) = self.player.get() {
            p.send(o);
        }
    }

    pub fn settings(&self) -> Result<Settings> {
        Ok(self.db.setting("app")?.unwrap_or_default())
    }

    pub fn apply_settings(self: &Arc<Self>, s: &Settings) {
        self.order(Order::Device(s.output.clone(), s.ready_ms));
        self.connect_midi(s.midi_device.as_deref());
    }

    /// Follows the chosen device. A pedal that is unplugged is not an error.
    pub fn connect_midi(self: &Arc<Self>, name: Option<&str>) {
        let mut now = lock(&self.midi);
        if now.as_ref().map(|m| m.0.as_str()) == name {
            return;
        }
        *now = None;
        let Some(name) = name else { return };
        let events = self.events.clone();
        match crate::core::midi::connect(name, move |trigger| events.send(AppEvent::Midi { trigger })) {
            Ok(c) => *now = Some((name.into(), c)),
            Err(e) => tracing::info!(%e, name, "midi device not connected"),
        }
    }

    pub fn song_dir(&self, id: &str) -> Result<PathBuf> {
        check_id(id)?;
        Ok(self.root.join("songs").join(id))
    }

    /// The song's parts: four stems, or the one recording.
    pub fn build(&self, id: &str) -> Result<Arc<Song>> {
        let row = self.db.song(id)?;
        let dir = self.song_dir(id)?;
        let mut parts = Vec::new();
        if row.stems != "none" {
            for i in 0..4 {
                parts.push(Pcm::open(&stem_path(&dir, i))?);
            }
        } else {
            parts.push(Pcm::open(&dir.join("song.wav"))?);
        }
        let frames = parts[0].frames() as i64;
        Ok(Arc::new(Song { parts, frames, beats: self.db.doc(id)?.grid() }))
    }

    pub fn is_open(&self, id: &str) -> bool {
        lock(&self.open).as_ref().is_some_and(|o| o.id == id)
    }

    /// Gives the player new stems or beats if it holds this song.
    pub fn refresh_player(&self, id: &str) -> Result<()> {
        if self.is_open(id) {
            self.order(Order::Replace(self.build(id)?));
        }
        Ok(())
    }

    pub fn close_song(&self, id: &str) {
        if self.is_open(id) {
            self.stop_coach();
        }
        let mut o = lock(&self.open);
        if o.as_ref().is_some_and(|o| o.id == id) {
            *o = None;
            self.order(Order::Load(None, 0));
        }
    }
}

/// Windows refuses to delete a file that is still mapped, and the player lets
/// go of the old one a moment after it is told to.
pub fn remove_soon(p: &Path) -> Result<()> {
    for i in 0.. {
        let r = if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) };
        match r {
            Ok(()) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(e) if i >= 40 => return Err(e.into()),
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(50)),
        }
    }
    Ok(())
}
