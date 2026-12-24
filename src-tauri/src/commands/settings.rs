// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use serde::{Deserialize, Serialize};
use tauri_plugin_opener::OpenerExt;

use super::State;
use crate::app::config::Settings;
use crate::app::housekeeping::dir_size;
use crate::core::engine::device::{self, Device};
use crate::core::midi;
use crate::error::{AppError, Result};

#[tauri::command(async)]
pub fn get_settings(app: State) -> Result<Settings> {
    app.settings()
}

#[tauri::command(async)]
pub fn save_settings(app: State, settings: Settings) -> Result<()> {
    let ok = matches!(settings.theme.as_str(), "system" | "light" | "dark")
        && (20..=200).contains(&settings.ready_ms)
        && (-500.0..=1000.0).contains(&settings.late_ms)
        && (400.0..=480.0).contains(&settings.a4)
        && settings.view.to_string().len() < 100_000;
    if !ok {
        return Err(AppError::invalid("That setting is not valid."));
    }
    app.db.set_setting("app", &settings)?;
    app.apply_settings(&settings);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Devices {
    outputs: Vec<Device>,
    microphones: Vec<Device>,
    midi: Vec<String>,
}

/// Lists devices without opening any of them.
#[tauri::command(async)]
pub fn list_devices() -> Devices {
    Devices { outputs: device::list(false), microphones: device::list(true), midi: midi::list().unwrap_or_default() }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    version: String,
    data_dir: String,
    data_bytes: u64,
    free_bytes: Option<u64>,
    updates_enabled: bool,
    /// Sound and microphone are simulated.
    silent: bool,
}

pub fn updates_enabled(app: &tauri::AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

#[tauri::command(async)]
pub fn get_info(app: State, handle: tauri::AppHandle) -> Result<Info> {
    Ok(Info {
        version: handle.package_info().version.to_string(),
        data_dir: app.root.to_string_lossy().into_owned(),
        data_bytes: dir_size(&app.root).unwrap_or(0),
        free_bytes: crate::platform::free_space(&app.root),
        updates_enabled: updates_enabled(&handle),
        silent: !crate::platform::devices_allowed(),
    })
}

/// Returns the new version if one was installed. Restart to use it.
#[tauri::command]
pub async fn check_update(handle: tauri::AppHandle) -> Result<Option<String>> {
    use tauri_plugin_updater::UpdaterExt;
    if !updates_enabled(&handle) {
        return Ok(None);
    }
    let fail = |e: tauri_plugin_updater::Error| {
        tracing::warn!(error = %e, "update");
        AppError::new("update", "Shedloop could not check for updates.", "Check your connection and try again later.")
    };
    let Some(u) = handle.updater().map_err(fail)?.check().await.map_err(fail)? else { return Ok(None) };
    let version = u.version.clone();
    u.download_and_install(|_, _| {}, || {}).await.map_err(fail)?;
    Ok(Some(version))
}

#[tauri::command(async)]
pub fn restart(handle: tauri::AppHandle) {
    handle.restart();
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    MicPrivacy,
    DataFolder,
    Maker,
    Source,
}

/// Only opens places from this fixed list.
#[tauri::command(async)]
pub fn open_place(app: State, handle: tauri::AppHandle, place: Place) -> Result<()> {
    let o = handle.opener();
    match place {
        Place::Maker => o.open_url("https://fabwaseem.com/", None::<&str>),
        Place::Source => o.open_url("https://github.com/fabwaseem/shedloop", None::<&str>),
        Place::MicPrivacy => match crate::platform::MIC_PRIVACY {
            Some(page) => o.open_url(page, None::<&str>),
            None => return Ok(()),
        },
        Place::DataFolder => o.open_path(app.root.to_string_lossy(), None::<&str>),
    }
    .map_err(|e| {
        tracing::warn!(error = %e, "open");
        AppError::new("open", "The system could not open that.", "Try again, or open it yourself.")
    })
}

const LICENCES: &str =
    concat!(include_str!("../../../THIRD-PARTY-NOTICES.txt"), "\n\nThe licence of Shedloop itself\n\n", include_str!("../../../LICENSE"));

#[tauri::command(async)]
pub fn get_licences() -> &'static str {
    LICENCES
}

#[derive(Deserialize)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Tells Windows where our maximise button is, so snap layouts work on it.
#[tauri::command]
pub fn place_max_button(window: tauri::WebviewWindow, rect: Rect) {
    #[cfg(windows)]
    {
        let Ok(hwnd) = window.hwnd() else { return };
        let s = window.scale_factor().unwrap_or(1.0);
        let px = |v: f64| (v * s).round() as i32;
        let w = window.clone();
        crate::platform::windows_window::place_max_button(hwnd.0 as isize, px(rect.x), px(rect.y), px(rect.width), px(rect.height), move |on| {
            use tauri::Emitter;
            let _ = w.emit("max-hover", on);
        });
    }
    #[cfg(not(windows))]
    let _ = (window, rect.x, rect.y, rect.width, rect.height);
}
