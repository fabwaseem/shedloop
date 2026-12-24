// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Everything that goes through a file dialog. Paths never come from the page.
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::State;
use crate::app::housekeeping::file_name;
use crate::app::jobs::{Kind, Work, to_loop};
use crate::app::{App, AppEvent};
use crate::core::audio::decode::EXTENSIONS;
use crate::core::engine::Mix;
use crate::core::export::{Format, Job};
use crate::db::new_id;
use crate::error::{AppError, Result};

/// Debug builds can answer dialogs from a folder, so tests need no mouse.
fn scripted() -> Option<PathBuf> {
    if cfg!(debug_assertions) { std::env::var_os("SHEDLOOP_DIALOG_DIR").map(PathBuf::from) } else { None }
}

fn pick_files(w: &WebviewWindow) -> Vec<PathBuf> {
    if let Some(d) = scripted() {
        return std::fs::read_to_string(d.join("open.txt")).unwrap_or_default().lines().map(|s| PathBuf::from(s.trim())).collect();
    }
    w.dialog()
        .file()
        .set_parent(w)
        .set_title("Add songs")
        .add_filter("Audio and video", EXTENSIONS)
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect()
}

fn save_as(w: &WebviewWindow, name: &str, kind: &str, ext: &str) -> Option<PathBuf> {
    if let Some(d) = scripted() {
        return Some(d.join(name));
    }
    w.dialog().file().set_parent(w).set_file_name(name).add_filter(kind, &[ext]).blocking_save_file()?.into_path().ok()
}

fn pick_folder(w: &WebviewWindow, title: &str) -> Option<PathBuf> {
    if let Some(d) = scripted() {
        return Some(d.join("moved")).filter(|p| std::fs::create_dir_all(p).is_ok());
    }
    w.dialog().file().set_parent(w).set_title(title).blocking_pick_folder()?.into_path().ok()
}

pub fn import_path(app: &Arc<App>, path: &Path) -> Result<String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(AppError::new("unsupported_file", format!("\"{name}\" is not a sound file Shedloop knows."), "Add MP3, M4A, FLAC, WAV, OGG, Opus, WMA or a video file."));
    }
    if !path.is_file() {
        return Err(AppError::new("file_missing", format!("\"{name}\" could not be found."), "It may have been moved or deleted."));
    }
    let id = new_id();
    app.add_job(&id, &name, Kind::Import, Work::Import(path.into()))?;
    Ok(id)
}

/// Queues the chosen files and returns the ids their songs will have.
#[tauri::command]
pub async fn import_files(app: State<'_>, window: WebviewWindow) -> Result<Vec<String>> {
    let mut ids = Vec::new();
    for p in pick_files(&window) {
        // One bad file must not hold up the others.
        match import_path(app.inner(), &p) {
            Ok(id) => ids.push(id),
            Err(error) => app.events.send(AppEvent::Problem { error }),
        }
    }
    Ok(ids)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    id: String,
    mix: Mix,
    range: Option<(f64, f64)>,
    repeats: u32,
    format: Format,
    /// Added to the file name, such as "no voice 80%".
    label: String,
}

/// Asks where to save, then exports in the background.
#[tauri::command]
pub async fn export_song(app: State<'_>, window: WebviewWindow, options: ExportOptions) -> Result<bool> {
    let row = app.db.song(&options.id)?;
    if options.range.is_some_and(|(a, b)| !a.is_finite() || !b.is_finite() || a < 0.0 || b - a < 0.05) {
        return Err(AppError::invalid("That part of the song is not valid."));
    }
    let ext = options.format.extension();
    let name = file_name(&format!("{} {}", row.title, options.label));
    let Some(path) = save_as(&window, &format!("{name}.{ext}"), &ext.to_uppercase(), ext) else { return Ok(false) };
    let job = Job { song: app.build(&options.id)?, mix: options.mix, range: options.range.map(to_loop), repeats: options.repeats, format: options.format };
    app.add_job(&options.id, &row.title, Kind::Export, Work::Export(Box::new(job), path))?;
    Ok(true)
}

#[tauri::command]
pub async fn export_take(app: State<'_>, window: WebviewWindow, id: String) -> Result<Option<String>> {
    let t = app.db.take(&id)?;
    let from = app.song_dir(&t.song_id)?.join("takes").join(format!("{}.wav", t.id));
    let name = file_name(&format!("{} {}", app.db.song(&t.song_id)?.title, t.name));
    let Some(path) = save_as(&window, &format!("{name}.wav"), "WAV", "wav") else { return Ok(None) };
    std::fs::copy(from, &path)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn export_all(app: State<'_>, window: WebviewWindow, with_audio: bool) -> Result<Option<String>> {
    let name = format!("Shedloop export {}.zip", chrono::Local::now().format("%Y-%m-%d"));
    let Some(path) = save_as(&window, &name, "Zip archive", "zip") else { return Ok(None) };
    let (app, p) = (app.inner().clone(), path.clone());
    tauri::async_runtime::spawn_blocking(move || app.export_all(&p, with_audio)).await.map_err(|_| AppError::cancelled())??;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Copies the library to a new folder. The app then restarts from there.
#[tauri::command]
pub async fn move_library(app: State<'_>, window: WebviewWindow) -> Result<Option<String>> {
    let Some(parent) = pick_folder(&window, "Choose where to keep your songs") else { return Ok(None) };
    let a = app.inner().clone();
    let new = tauri::async_runtime::spawn_blocking(move || a.copy_library(&parent)).await.map_err(|_| AppError::cancelled())??;
    // A program started with its own data folder leaves this PC's usual one alone.
    let config = match std::env::var_os("SHEDLOOP_DATA_DIR") {
        Some(own) => PathBuf::from(own),
        None => window.path().app_config_dir().map_err(|_| AppError::not_found("settings folder"))?,
    };
    crate::app::config::set_data_root(&config, &new)?;
    Ok(Some(new.to_string_lossy().into_owned()))
}
