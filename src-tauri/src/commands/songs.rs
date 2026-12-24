// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use serde::Serialize;
use tauri::ipc::{Channel, Response};

use super::State;
use crate::app::jobs::{Kind, Work};
use crate::app::{AppEvent, lock};
use crate::core::analysis::notes::{self, Note};
use crate::core::audio::pcm::Pcm;
use crate::core::audio::peaks::peaks;
use crate::core::engine::Mix;
use crate::core::separate::{STEMS, stem_path};
use crate::db::doc::Doc;
use crate::db::store::{Plan, Practice, SongRow, TakeRow};
use crate::db::{check_id, new_id};
use crate::error::{AppError, Result};

#[tauri::command(async)]
pub fn connect(app: State, channel: Channel<AppEvent>) {
    app.events.connect(channel);
    app.tell_jobs();
}

#[tauri::command(async)]
pub fn list_songs(app: State) -> Result<Vec<SongRow>> {
    app.db.songs()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullSong {
    song: SongRow,
    doc: Doc,
    mix: Mix,
    takes: Vec<TakeRow>,
}

#[tauri::command(async)]
pub fn get_song(app: State, id: &str) -> Result<FullSong> {
    Ok(FullSong { song: app.db.song(id)?, doc: app.db.doc(id)?, mix: app.db.mix(id)?, takes: app.db.takes(id)? })
}

#[tauri::command(async)]
pub fn rename_song(app: State, id: &str, title: &str, artist: &str) -> Result<()> {
    app.db.rename_song(id, title, artist)
}

#[tauri::command(async)]
pub fn trash_song(app: State, id: &str, on: bool) -> Result<()> {
    if on {
        app.cancel_song(id);
        app.close_song(id);
    }
    app.db.trash(id, on)
}

#[tauri::command(async)]
pub fn delete_song(app: State, id: &str) -> Result<()> {
    app.delete_song(id)
}

/// Returns the document as saved: sorted, and with values brought into range.
#[tauri::command(async)]
pub fn save_doc(app: State, id: &str, mut doc: Doc) -> Result<Doc> {
    doc.check(app.db.song(id)?.seconds)?;
    let before = app.db.doc(id)?.grid();
    app.db.set_doc(id, &doc)?;
    if doc.grid() != before {
        app.refresh_player(id)?;
    }
    Ok(doc)
}

fn part_path(app: &State, id: &str, part: &str) -> Result<std::path::PathBuf> {
    let dir = app.song_dir(id)?;
    if part == "mix" {
        return Ok(dir.join("song.wav"));
    }
    let i = STEMS.iter().position(|s| *s == part).ok_or_else(|| AppError::invalid("That part does not exist."))?;
    Ok(stem_path(&dir, i))
}

#[tauri::command(async)]
pub fn get_peaks(app: State, id: &str, part: &str) -> Result<Response> {
    Ok(Response::new(peaks(&Pcm::open(&part_path(&app, id, part)?)?)))
}

/// Semitones over time, one byte each. Kept in a file once made.
#[tauri::command(async)]
pub fn get_note_map(app: State, id: &str, part: &str) -> Result<Response> {
    let path = part_path(&app, id, part)?;
    let kept = path.with_extension("notes");
    if let Ok(b) = std::fs::read(&kept) {
        return Ok(Response::new(b));
    }
    let tuning = app.db.doc(id)?.analysis.tuning_cents / 100.0;
    let map = notes::map(&Pcm::open(&path)?.mono(), tuning);
    std::fs::write(&kept, &map)?;
    Ok(Response::new(map))
}

/// The voice or bass as single notes.
#[tauri::command(async)]
pub fn get_line(app: State, id: &str, part: &str) -> Result<Vec<Note>> {
    if !matches!(part, "vocals" | "bass") {
        return Err(AppError::invalid("Only the voice and bass can be read as single notes."));
    }
    let tuning = app.db.doc(id)?.analysis.tuning_cents / 100.0;
    Ok(notes::line(&Pcm::open(&part_path(&app, id, part)?)?.mono(), part == "bass", tuning))
}

/// Measures beats, key and chords again, replacing corrections if asked to.
#[tauri::command(async)]
pub fn measure(app: State, id: &str, replace: bool) -> Result<()> {
    let song = app.db.song(id)?;
    if replace {
        let mut d = app.db.doc(id)?;
        (d.beats_edited, d.key_edited, d.chords_edited) = (false, false, false);
        app.db.set_doc(id, &d)?;
    }
    app.add_job(id, &song.title, Kind::Analyse, Work::Analyse)?;
    Ok(())
}

#[tauri::command(async)]
pub fn separate(app: State, id: &str) -> Result<()> {
    app.queue_separation(id)
}

#[tauri::command(async)]
pub fn remove_stems(app: State, id: &str) -> Result<()> {
    app.remove_stems(id)
}

#[tauri::command(async)]
pub fn cancel_job(app: State, id: u64) {
    app.cancel_job(id);
}

#[tauri::command(async)]
pub fn add_sample(app: State) -> Result<String> {
    if let Some(s) = app.db.songs()?.into_iter().find(|s| s.sample) {
        app.db.trash(&s.id, false)?;
        return Ok(s.id);
    }
    if let Some(j) = app.job_views().into_iter().find(|j| j.title == "Sample song") {
        return Ok(j.song_id);
    }
    let id = new_id();
    app.add_job(&id, "Sample song", Kind::Import, Work::Sample)?;
    Ok(id)
}

#[tauri::command(async)]
pub fn list_plans(app: State) -> Result<Vec<Plan>> {
    app.db.plans()
}

#[tauri::command(async)]
pub fn save_plans(app: State, plans: Vec<Plan>) -> Result<()> {
    for p in &plans {
        check_id(&p.id)?;
    }
    app.db.set_plans(&plans)
}

#[tauri::command(async)]
pub fn get_history(app: State, since: i64) -> Result<Vec<Practice>> {
    lock(&app.practice).save(&app.db)?;
    app.db.history(since)
}

#[tauri::command(async)]
pub fn clear_history(app: State) -> Result<()> {
    app.db.clear_history()
}
