// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use serde::Deserialize;

use super::State;
use crate::app::jobs::to_loop;
use crate::app::lock;
use crate::core::engine::player::Order;
use crate::core::engine::{Mix, Trainer};
use crate::core::audio::pcm::Pcm;
use crate::core::audio::peaks::peaks;
use crate::db::store::TakeRow;
use crate::error::{AppError, Result};

#[tauri::command(async)]
pub fn load_song(app: State, id: &str) -> Result<()> {
    app.load_song(id)
}

#[tauri::command(async)]
pub fn play(app: State) {
    app.stop_coach();
    app.order(Order::Play);
}

#[tauri::command(async)]
pub fn pause(app: State) {
    app.stop_coach();
    app.order(Order::Pause);
}

#[tauri::command(async)]
pub fn seek(app: State, seconds: f64) -> Result<()> {
    if !seconds.is_finite() {
        return Err(AppError::invalid("That position is not valid."));
    }
    app.stop_coach();
    app.order(Order::Seek(seconds));
    Ok(())
}

/// Heard at once. Written to the library only when `save` is set, so turning a
/// knob does not write to disk for every step.
#[tauri::command(async)]
pub fn set_mix(app: State, id: &str, mix: Mix, save: bool) -> Result<()> {
    let mix = mix.cleaned();
    if let Some(o) = lock(&app.open).as_mut().filter(|o| o.id == id) {
        o.mix = mix.clone();
        app.order(Order::Mix(Box::new(lock(&app.coach).as_ref().map_or_else(|| mix.clone(), |c| c.shape(&mix)))));
    }
    if save { app.db.set_mix(id, &mix) } else { Ok(()) }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveLoop {
    id: Option<String>,
    name: String,
    start: f64,
    end: f64,
}

#[tauri::command(async)]
pub fn set_loop(app: State, looped: Option<ActiveLoop>) -> Result<()> {
    if looped.as_ref().is_some_and(|l| !l.start.is_finite() || !l.end.is_finite() || l.start < 0.0 || l.end - l.start < 0.05) {
        return Err(AppError::invalid("A loop has to be at least 0.05 seconds long."));
    }
    let range = looped.as_ref().map(|l| (l.start, l.end));
    let Some(id) = lock(&app.open).as_mut().map(|o| {
        o.looped = range;
        o.id.clone()
    }) else {
        return Ok(());
    };
    app.stop_coach();
    app.order(Order::Loop(range.map(to_loop)));
    let title = app.db.song(&id)?.title;
    let named = looped.and_then(|l| l.id.map(|i| (i, l.name)));
    lock(&app.practice).switch(Some((id, title)), named, &app.db)
}

#[tauri::command(async)]
pub fn set_trainer(app: State, trainer: Option<Trainer>) {
    app.stop_coach();
    app.order(Order::Trainer(trainer));
}

#[tauri::command(async)]
pub fn set_tone(app: State, hz: Option<f32>) {
    app.order(Order::Tone(hz));
}

#[tauri::command(async)]
pub fn start_tuner(app: State) -> Result<()> {
    app.start_tuner()
}

#[tauri::command(async)]
pub fn stop_tuner(app: State) {
    app.stop_tuner();
}

#[tauri::command(async)]
pub fn start_recording(app: State, from: f64) -> Result<()> {
    if !from.is_finite() {
        return Err(AppError::invalid("That position is not valid."));
    }
    app.start_recording(from)
}

#[tauri::command(async)]
pub fn stop_recording(app: State) -> Result<Option<TakeRow>> {
    app.stop_recording()
}

#[tauri::command(async)]
pub fn play_take(app: State, id: &str, alone: bool) -> Result<()> {
    app.play_take(id, alone)
}

#[tauri::command(async)]
pub fn end_take(app: State) {
    app.end_take();
}

#[tauri::command(async)]
pub fn get_take_peaks(app: State, id: &str) -> Result<tauri::ipc::Response> {
    let t = app.db.take(id)?;
    let p = app.song_dir(&t.song_id)?.join("takes").join(format!("{}.wav", t.id));
    Ok(tauri::ipc::Response::new(peaks(&Pcm::open(&p)?)))
}

/// `late_ms` moves the take against the song.
#[tauri::command(async)]
pub fn update_take(app: State, id: &str, name: &str, late_ms: f64) -> Result<()> {
    let mut t = app.db.take(id)?;
    if name.trim().is_empty() || !(-500.0..=1000.0).contains(&late_ms) {
        return Err(AppError::invalid("A take needs a name, and a shift between -500 and 1000 ms."));
    }
    t.name = name.trim().into();
    t.setup.late_ms = late_ms;
    app.db.save_take(&t)
}

#[tauri::command(async)]
pub fn delete_take(app: State, id: &str) -> Result<()> {
    let t = app.db.take(id)?;
    app.order(Order::Take(None));
    crate::app::remove_soon(&app.song_dir(&t.song_id)?.join("takes").join(format!("{}.wav", t.id)))?;
    app.db.delete_take(id)
}
