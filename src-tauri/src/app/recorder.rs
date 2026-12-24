// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Records the player over the song, and the tuner. Both hold the microphone
//! only while they are open.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::{App, AppEvent, lock};
use crate::core::audio::mic::{self, Input, Mic};
use crate::core::audio::pcm::{Pcm, Writer};
use crate::core::audio::resample::Resampler;
use crate::core::engine::Take;
use crate::core::engine::player::Order;
use crate::core::tuner::{Needle, pitch};
use crate::core::{RATE, SR};
use crate::db::store::{TakeRow, TakeSetup};
use crate::db::{new_id, now_ms};
use crate::error::{AppError, Result};

const LONGEST: f64 = 20.0 * 60.0;

#[derive(Default)]
struct Heard {
    x: Vec<f32>,
    /// When sample 0 was captured.
    first: Option<Instant>,
    /// When the song was first heard.
    began: Option<Instant>,
}

pub struct Recording {
    song_id: String,
    setup: TakeSetup,
    heard: Arc<Mutex<Heard>>,
    mic: Mic,
}

impl Recording {
    pub fn began(&self, at: Instant) {
        lock(&self.heard).began.get_or_insert(at);
    }
}

impl App {
    /// Opens the microphone, then starts the song.
    pub fn start_recording(self: &Arc<Self>, from: f64) -> Result<()> {
        self.stop_tuner();
        self.stop_coach();
        let open = lock(&self.open).clone().ok_or_else(|| AppError::invalid("Open a song first."))?;
        if lock(&self.recording).is_some() {
            return Err(AppError::invalid("A recording is already running."));
        }
        let s = self.settings()?;
        let heard = Arc::new(Mutex::new(Heard::default()));
        let (h, events) = (heard.clone(), self.events.clone());
        let mut told = Instant::now();
        let mut peak = 0f32;
        let rate = Arc::new(Mutex::new(0u32));
        let r = rate.clone();
        let m = mic::open(
            s.microphone,
            Box::new(move |i| match i {
                Input::Sound(x, at) => {
                    let rate = f64::from((*lock(&r)).max(8000));
                    peak = x.iter().fold(peak, |p, v| p.max(v.abs()));
                    let mut h = lock(&h);
                    if h.first.is_none() {
                        h.first = Some(at.checked_sub(Duration::from_secs_f64(x.len() as f64 / rate)).unwrap_or(at));
                    }
                    if (h.x.len() as f64) < LONGEST * rate {
                        h.x.extend_from_slice(&x);
                    }
                    if told.elapsed() > Duration::from_millis(60) {
                        let seconds = h.began.map_or(0.0, |b| b.elapsed().as_secs_f64());
                        events.send(AppEvent::Recording { seconds, level: peak });
                        (told, peak) = (Instant::now(), 0.0);
                    }
                }
                Input::Lost => events.send(AppEvent::RecordingEnded),
            }),
        )?;
        *lock(&rate) = m.rate;
        let start = open.looped.map_or(from, |l| if (l.0..l.1).contains(&from) { from } else { l.0 });
        *lock(&self.recording) = Some(Recording {
            song_id: open.id,
            setup: TakeSetup { start, looped: open.looped, mix: open.mix, late_ms: s.late_ms },
            heard,
            mic: m,
        });
        self.order(Order::Pause);
        self.order(Order::Take(None));
        self.order(Order::Seek(start));
        self.order(Order::Play);
        Ok(())
    }

    /// Stops and saves. None when nothing of the song was heard yet.
    pub fn stop_recording(&self) -> Result<Option<TakeRow>> {
        let Some(r) = lock(&self.recording).take() else { return Ok(None) };
        self.order(Order::Pause);
        let rate = r.mic.rate;
        // Closes the microphone before the slower work.
        drop(r.mic);
        let h = std::mem::take(&mut *lock(&r.heard));
        let (Some(first), Some(began)) = (h.first, h.began) else { return Ok(None) };
        // Line the first sample up with the first moment of the song.
        let lead = if began >= first { (began - first).as_secs_f64() } else { -(first - began).as_secs_f64() };
        let skip = (lead * f64::from(rate)).round() as i64;
        let mut x = vec![0f32; (-skip).max(0) as usize];
        x.extend_from_slice(h.x.get(skip.max(0) as usize..).unwrap_or(&[]));
        if x.len() < rate as usize / 2 {
            return Ok(None);
        }
        let stereo: Vec<f32> = x.iter().flat_map(|v| [*v, *v]).collect();
        let mut out = Vec::new();
        if rate == RATE {
            out = stereo;
        } else {
            let mut s = Resampler::new(rate, RATE);
            s.push(&stereo, &mut out);
            s.flush(&mut out);
        }
        let n = self.db.takes(&r.song_id)?.len();
        let t = TakeRow {
            id: new_id(),
            song_id: r.song_id,
            name: format!("Take {}", n + 1),
            seconds: out.len() as f64 / 2.0 / SR,
            created: now_ms(),
            setup: r.setup,
        };
        let dir = self.song_dir(&t.song_id)?.join("takes");
        std::fs::create_dir_all(&dir)?;
        let mut w = Writer::create(&dir.join(format!("{}.wav", t.id)), 16)?;
        w.write(&out)?;
        w.finish()?;
        self.db.save_take(&t)?;
        Ok(Some(t))
    }

    /// Plays a take over the song exactly as it was set up while recording.
    pub fn play_take(&self, id: &str, alone: bool) -> Result<()> {
        let t = self.db.take(id)?;
        if !self.is_open(&t.song_id) {
            return Err(AppError::invalid("Open the song first."));
        }
        self.stop_coach();
        let pcm = Pcm::open(&self.song_dir(&t.song_id)?.join("takes").join(format!("{}.wav", t.id)))?;
        self.order(Order::Pause);
        self.order(Order::Mix(Box::new(t.setup.mix.clone())));
        self.order(Order::Loop(t.setup.looped.map(super::jobs::to_loop)));
        self.order(Order::Seek(t.setup.start));
        self.order(Order::Take(Some(Take { pcm: Arc::new(pcm), level: 1.0, late: (t.setup.late_ms / 1000.0 * SR) as i64, alone })));
        self.order(Order::Play);
        Ok(())
    }

    /// Back to the player's own settings.
    pub fn end_take(&self) {
        self.order(Order::Pause);
        self.order(Order::Take(None));
        if let Some(o) = lock(&self.open).as_ref() {
            self.order(Order::Mix(Box::new(o.mix.clone())));
            self.order(Order::Loop(o.looped.map(super::jobs::to_loop)));
        }
    }

    pub fn start_tuner(self: &Arc<Self>) -> Result<()> {
        if lock(&self.recording).is_some() {
            return Err(AppError::invalid("Stop the recording before you open the tuner."));
        }
        self.stop_coach();
        self.stop_tuner();
        let s = self.settings()?;
        let events = self.events.clone();
        let mut recent: Vec<f32> = Vec::new();
        let mut fresh = 0usize;
        let mut work = Vec::new();
        let mut needle = Needle::default();
        let rate = Arc::new(Mutex::new(0u32));
        let r = rate.clone();
        let m = mic::open(
            s.microphone,
            Box::new(move |i| match i {
                Input::Sound(x, _) => {
                    let rate = f64::from((*lock(&r)).max(8000));
                    let size = (rate * 0.092) as usize;
                    recent.extend_from_slice(&x);
                    fresh += x.len();
                    if recent.len() < size || (fresh as f64) < rate * 0.045 {
                        return;
                    }
                    fresh = 0;
                    recent.drain(..recent.len() - size);
                    let level = recent.iter().fold(0f32, |p, v| p.max(v.abs()));
                    let heard = pitch(&recent, rate, 27.0, 1500.0, &mut work);
                    let shown = needle.add(heard, s.a4);
                    events.send(AppEvent::Tuner { midi: shown.map(|s| s.0), hz: shown.map_or(0.0, |s| s.1), level });
                }
                Input::Lost => events.send(AppEvent::Problem {
                    error: AppError::new("microphone_lost", "The microphone was disconnected.", "Plug it in again, then reopen the tuner."),
                }),
            }),
        )?;
        *lock(&rate) = m.rate;
        *lock(&self.tuner) = Some(m);
        Ok(())
    }

    pub fn stop_tuner(&self) {
        *lock(&self.tuner) = None;
    }
}
