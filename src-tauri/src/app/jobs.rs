// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Long work: importing, separating, exporting. Quick jobs do not wait for a
//! separation, and every job can be cancelled.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use serde::Serialize;

use super::{App, AppEvent, lock, remove_soon};
use crate::core::analysis::analyse;
use crate::core::audio::decode::decode;
use crate::core::audio::pcm::{Pcm, Writer};
use crate::core::engine::Loop;
use crate::core::engine::player::Order;
use crate::core::export;
use crate::core::sample;
use crate::core::separate::{Separator, default_threads, stem_path};
use crate::core::SR;
use crate::db::doc::{Doc, Note, SavedLoop, Section};
use crate::db::store::SongRow;
use crate::db::{new_id, now_ms};
use crate::error::{AppError, Result};

pub fn to_loop((a, b): (f64, f64)) -> Loop {
    Loop { start: (a * SR).round() as i64, end: (b * SR).round() as i64 }
}

pub enum Work {
    Import(PathBuf),
    Sample,
    Separate,
    Analyse,
    Export(Box<export::Job>, PathBuf),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Import,
    Separate,
    Analyse,
    Export,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: u64,
    /// For an import, the id the song will have.
    pub song_id: String,
    pub title: String,
    pub kind: Kind,
    /// 0 to 1. None while waiting its turn.
    pub progress: Option<f32>,
    pub seconds_left: Option<u32>,
}

struct Entry {
    view: JobView,
    work: Option<Work>,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Queue {
    list: Mutex<(u64, Vec<Entry>)>,
    more: Condvar,
}

impl App {
    pub fn add_job(&self, song_id: &str, title: &str, kind: Kind, work: Work) -> Result<u64> {
        let mut l = lock(&self.jobs.list);
        if kind == Kind::Separate && l.1.iter().any(|e| e.view.kind == kind && e.view.song_id == song_id) {
            return Err(AppError::invalid("This song is already in the queue."));
        }
        l.0 += 1;
        let id = l.0;
        let view = JobView { id, song_id: song_id.into(), title: title.into(), kind, progress: None, seconds_left: None };
        l.1.push(Entry { view, work: Some(work), cancel: Arc::default() });
        drop(l);
        self.jobs.more.notify_all();
        self.tell_jobs();
        Ok(id)
    }

    pub fn job_views(&self) -> Vec<JobView> {
        lock(&self.jobs.list).1.iter().map(|e| e.view.clone()).collect()
    }

    pub fn tell_jobs(&self) {
        self.events.send(AppEvent::Jobs { jobs: self.job_views() });
    }

    pub fn cancel_job(&self, id: u64) {
        let mut l = lock(&self.jobs.list);
        l.1.retain(|e| {
            if e.view.id == id {
                e.cancel.store(true, Ordering::SeqCst);
            }
            // One that has not started simply leaves the list.
            e.view.id != id || e.work.is_none()
        });
        drop(l);
        self.remember_queue();
        self.tell_jobs();
    }

    pub fn cancel_song(&self, song: &str) {
        for j in self.job_views().iter().filter(|j| j.song_id == song) {
            self.cancel_job(j.id);
        }
    }

    pub fn cancel_all(&self) {
        for j in self.job_views() {
            if j.kind != Kind::Separate {
                self.cancel_job(j.id);
            }
        }
    }

    pub fn queue_separation(&self, id: &str) -> Result<()> {
        let s = self.db.song(id)?;
        if s.stems != "none" {
            return Err(AppError::invalid("This song already has its stems."));
        }
        let need = (s.seconds * SR * 16.0) as u64 + 500_000_000;
        if crate::platform::free_space(&self.root).is_some_and(|f| f < need) {
            return Err(AppError::new("disk_full", format!("Stems for this song need {:.1} GB free.", need as f64 / 1e9), "Free some space, then try again."));
        }
        self.add_job(id, &s.title, Kind::Separate, Work::Separate)?;
        self.remember_queue();
        Ok(())
    }

    /// Separations still to do survive a restart.
    fn remember_queue(&self) {
        let ids: Vec<String> = lock(&self.jobs.list).1.iter().filter(|e| e.view.kind == Kind::Separate).map(|e| e.view.song_id.clone()).collect();
        if let Err(e) = self.db.set_setting("queue", &ids) {
            tracing::error!(error = %e, "queue");
        }
    }

    pub fn resume_queue(&self) {
        for id in self.db.setting::<Vec<String>>("queue").ok().flatten().unwrap_or_default() {
            if let Err(e) = self.queue_separation(&id) {
                tracing::info!(%e, id, "not resumed");
            }
        }
    }

    pub fn start_workers(self: &Arc<Self>) -> std::io::Result<()> {
        for heavy in [false, true] {
            let app = self.clone();
            std::thread::Builder::new().name(if heavy { "separate" } else { "jobs" }.into()).spawn(move || {
                // At normal priority: the model's threads all wait for this one, so on a busy PC a
                // lower priority made separation many times slower. Half of the cores stay free instead.
                app.worker(heavy);
            })?;
        }
        Ok(())
    }

    fn worker(&self, heavy: bool) {
        loop {
            let (view, work, cancel) = {
                let mut l = lock(&self.jobs.list);
                loop {
                    let next = l.1.iter_mut().find(|e| e.work.is_some() && (e.view.kind == Kind::Separate) == heavy);
                    if let Some((e, w)) = next.and_then(|e| e.work.take().map(|w| (e, w))) {
                        e.view.progress = Some(0.0);
                        break (e.view.clone(), w, e.cancel.clone());
                    }
                    l = self.jobs.more.wait(l).unwrap_or_else(std::sync::PoisonError::into_inner);
                }
            };
            self.tell_jobs();
            let began = Instant::now();
            let mut told = Instant::now();
            let mut progress = |p: f32| {
                if told.elapsed().as_millis() < 120 {
                    return;
                }
                told = Instant::now();
                let spent = began.elapsed().as_secs_f32();
                if let Some(e) = lock(&self.jobs.list).1.iter_mut().find(|e| e.view.id == view.id) {
                    e.view.progress = Some(p);
                    e.view.seconds_left = (p > 0.04 && spent > 2.0).then(|| (spent / p * (1.0 - p)).ceil() as u32);
                }
                self.tell_jobs();
            };
            let song = view.song_id.clone();
            let run = std::panic::AssertUnwindSafe(|| match work {
                Work::Import(p) => self.import(&song, &p, &cancel, &mut progress),
                Work::Sample => self.add_sample(&song, &cancel, &mut progress),
                Work::Separate => self.separate(&song, &cancel, &mut progress),
                Work::Analyse => self.measure(&song, &cancel, &mut progress),
                Work::Export(job, path) => export::write(&job, &path, &cancel, &mut progress).map(|()| {
                    self.events.send(AppEvent::Exported { path: path.to_string_lossy().into_owned() });
                }),
            });
            // One broken file must not end the worker for all the others.
            let result = std::panic::catch_unwind(run).unwrap_or_else(|_| {
                Err(AppError::new("crashed", format!("Something went wrong with \"{}\".", view.title), "Try again. If it happens with this file every time, convert it to WAV first."))
            });
            lock(&self.jobs.list).1.retain(|e| e.view.id != view.id);
            self.remember_queue();
            self.tell_jobs();
            match result {
                Ok(()) if view.kind != Kind::Export => self.events.send(AppEvent::Changed { song_id: view.song_id, ready: true }),
                Ok(()) => {}
                Err(e) if e.is_cancelled() => self.events.send(AppEvent::Changed { song_id: view.song_id, ready: false }),
                Err(mut e) => {
                    e.message = if view.kind == Kind::Import { format!("{}: {}", view.title, e.message) } else { e.message };
                    self.events.send(AppEvent::Problem { error: e });
                }
            }
        }
    }

    fn import(&self, id: &str, src: &std::path::Path, cancel: &AtomicBool, progress: &mut dyn FnMut(f32)) -> Result<()> {
        let dir = self.song_dir(id)?;
        std::fs::create_dir_all(&dir)?;
        let run = || -> Result<()> {
            let (frames, tags) = decode(src, &dir.join("song.wav"), cancel, |p| progress(p * 0.5))?;
            let pcm = Pcm::open(&dir.join("song.wav"))?;
            let a = analyse(&pcm, None, cancel, |p| progress(0.5 + p * 0.5))?;
            let name = src.file_stem().map(|s| s.to_string_lossy().trim().to_string()).unwrap_or_default();
            // "Artist - Title" is how many files are named.
            let split = name.split_once(" - ").map(|(a, t)| (a.trim().to_string(), t.trim().to_string()));
            let title = tags.title.filter(|t| !t.is_empty()).or(split.as_ref().map(|s| s.1.clone())).filter(|t| !t.is_empty());
            let artist = tags.artist.or(split.map(|s| s.0)).unwrap_or_default();
            let row = SongRow {
                id: id.into(),
                title: title.unwrap_or(if name.is_empty() { "Untitled".into() } else { name }).chars().take(300).collect(),
                artist: artist.chars().take(300).collect(),
                file_name: src.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                seconds: frames as f64 / SR,
                stems: "none".into(),
                sample: false,
                bpm: a.bpm,
                key: a.key.clone(),
                added: now_ms(),
                opened: None,
                trashed: None,
                practised: 0.0,
            };
            self.db.add_song(&row, &Doc { analysis: a, ..Doc::default() })
        };
        let mut run = run;
        if let Err(e) = run() {
            let _ = remove_soon(&dir);
            return Err(e);
        }
        if self.settings()?.separate_on_import
            && let Err(e) = self.queue_separation(id)
        {
            tracing::info!(%e, "not separated on import");
        }
        Ok(())
    }

    fn separate(&self, id: &str, cancel: &AtomicBool, progress: &mut dyn FnMut(f32)) -> Result<()> {
        let dir = self.song_dir(id)?;
        let song = Pcm::open(&dir.join("song.wav"))?;
        let mut s = Separator::load(&self.model, default_threads())?;
        progress(0.02);
        s.run(&song, &dir, cancel, |p| progress(0.02 + p * 0.93))?;
        drop(s);
        // The song may have been put in the bin meanwhile; its stems still count.
        self.db.set_stems(id, "separated")?;
        self.refresh_player(id)?;
        self.measure(id, cancel, &mut |p| progress(0.95 + p * 0.05))
    }

    pub fn measure(&self, id: &str, cancel: &AtomicBool, progress: &mut dyn FnMut(f32)) -> Result<()> {
        let dir = self.song_dir(id)?;
        let mix = Pcm::open(&dir.join("song.wav"))?;
        let stems = if self.db.song(id)?.stems == "none" {
            None
        } else {
            Some((0..4).map(|i| Pcm::open(&stem_path(&dir, i))).collect::<Result<Vec<_>>>()?)
        };
        let a = analyse(&mix, stems.as_deref(), cancel, progress)?;
        // Read again here: the player may have edited while this ran.
        let mut doc = self.db.doc(id)?;
        doc.measured(a);
        self.db.set_doc(id, &doc)?;
        self.forget_notes(id)?;
        self.refresh_player(id)
    }

    /// Note maps are kept as files and belong to one set of stems.
    pub fn forget_notes(&self, id: &str) -> Result<()> {
        for e in std::fs::read_dir(self.song_dir(id)?)?.flatten() {
            if e.path().extension().is_some_and(|x| x == "notes") {
                let _ = std::fs::remove_file(e.path());
            }
        }
        Ok(())
    }

    fn add_sample(&self, id: &str, cancel: &AtomicBool, progress: &mut dyn FnMut(f32)) -> Result<()> {
        let dir = self.song_dir(id)?;
        std::fs::create_dir_all(&dir)?;
        let p = sample::play(&sample::lamp_left_on());
        progress(0.5);
        let mut frames = 0;
        for (path, x) in [(dir.join("song.wav"), &p.mix())].into_iter().chain((0..4).map(|i| (stem_path(&dir, i), &p.stems[i]))) {
            let mut w = Writer::create(&path, 16)?;
            w.write(x)?;
            frames = w.finish()?;
        }
        let parts = (0..4).map(|i| Pcm::open(&stem_path(&dir, i))).collect::<Result<Vec<_>>>()?;
        let a = analyse(&Pcm::open(&dir.join("song.wav"))?, Some(&parts), cancel, |p| progress(0.6 + p * 0.4))?;
        let at = |name: &str| p.sections.iter().position(|s| s.0 == name).map(|i| (p.sections[i].1, p.sections.get(i + 1).map_or(frames as f64 / SR, |s| s.1)));
        let bar = 60.0 / 96.0 * 4.0;
        // Snapped to the measured beats, as the player's own loops will be.
        let snap = |t: f64| a.beats.iter().copied().min_by(|x, y| (x - t).abs().total_cmp(&(y - t).abs())).unwrap_or(t);
        let mut doc = Doc { ..Doc::default() };
        let mut cable = |name: &str, start: f64, end: f64, color, trainer| {
            doc.loops.push(SavedLoop { id: new_id(), name: name.into(), start: snap(start), end: snap(end), color, trainer });
        };
        if let Some((s, e)) = at("Chorus 1") {
            cable("Chorus 1", s, e, 0, None);
            cable("The quick change", s + bar, s + 3.0 * bar, 1, Some(crate::core::engine::Trainer { from: 0.6, to: 1.0, step: 0.05, every: 2 }));
        }
        if let Some((s, e)) = at("Solo") {
            cable("Solo", s, e, 2, None);
        }
        doc.sections = p.sections.iter().map(|s| Section { id: new_id(), name: s.0.into(), start: snap(s.1) }).collect();
        doc.notes = vec![
            Note { id: new_id(), at: None, text: "This is a sample song that Shedloop wrote and played itself. Its four parts are the originals, not a separation.".into() },
            Note { id: new_id(), at: at("Solo").map(|s| s.0), text: "Mute \"Other\" to play this solo yourself.".into() },
        ];
        doc.analysis = a;
        let row = SongRow {
            id: id.into(),
            title: "Lamp Left On (sample)".into(),
            artist: "The Shedloop House Band".into(),
            file_name: String::new(),
            seconds: frames as f64 / SR,
            stems: "original".into(),
            sample: true,
            bpm: 0.0,
            key: String::new(),
            added: now_ms(),
            opened: None,
            trashed: None,
            practised: 0.0,
        };
        self.db.add_song(&row, &doc)
    }

    /// Frees the space stems use. The song itself stays.
    pub fn remove_stems(&self, id: &str) -> Result<()> {
        let s = self.db.song(id)?;
        if s.sample {
            return Err(AppError::invalid("The sample song keeps its stems."));
        }
        self.db.set_stems(id, "none")?;
        self.refresh_player(id)?;
        let dir = self.song_dir(id)?;
        for i in 0..4 {
            remove_soon(&stem_path(&dir, i))?;
        }
        self.forget_notes(id)
    }

    /// Deletes a binned song and its files for good.
    pub fn delete_song(&self, id: &str) -> Result<()> {
        if self.db.song(id)?.trashed.is_none() {
            return Err(AppError::invalid("Only songs in the bin can be deleted."));
        }
        self.cancel_song(id);
        self.close_song(id);
        remove_soon(&self.song_dir(id)?)?;
        self.db.delete_song(id)
    }

    /// Clears folders left by a crash during an import.
    pub fn tidy(&self) -> Result<()> {
        let known: Vec<String> = self.db.songs()?.into_iter().map(|s| s.id).collect();
        for e in std::fs::read_dir(self.root.join("songs"))?.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if crate::db::check_id(&name).is_ok() && !known.contains(&name) {
                let _ = std::fs::remove_dir_all(e.path());
                continue;
            }
            for f in std::fs::read_dir(e.path()).into_iter().flatten().flatten() {
                if f.path().extension().is_some_and(|x| x == "part") {
                    let _ = std::fs::remove_file(f.path());
                }
            }
        }
        Ok(())
    }

    pub fn load_song(&self, id: &str) -> Result<()> {
        self.stop_coach();
        let song = self.build(id)?;
        let row = self.db.song(id)?;
        let mix = self.db.mix(id)?;
        *lock(&self.open) = Some(super::Open { id: id.into(), looped: None, mix: mix.clone() });
        self.order(Order::Load(Some(song), 0));
        self.order(Order::Mix(Box::new(mix)));
        lock(&self.practice).switch(Some((id.into(), row.title)), None, &self.db)?;
        self.db.touch(id)
    }
}
