// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
pub mod app;
mod commands;
pub mod core;
pub mod db;
pub mod error;
pub mod platform;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::path::BaseDirectory;
use tauri::{DragDropEvent, Manager, WindowEvent};

use app::{App, AppEvent};

fn start_logging(dir: &std::path::Path) -> Option<tracing_appender::non_blocking::WorkerGuard> {
    use tracing_subscriber::EnvFilter;
    let file = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("shedloop")
        .filename_suffix("log")
        .max_log_files(7)
        .build(dir)
        .ok()?;
    let (writer, guard) = tracing_appender::non_blocking(file);
    let filter = EnvFilter::try_from_env("SHEDLOOP_LOG").unwrap_or_else(|_| EnvFilter::new("warn,shedloop_lib=info"));
    tracing_subscriber::fmt().with_env_filter(filter).with_ansi(false).with_writer(writer).try_init().ok()?;
    Some(guard)
}

/// Shows a plain message when the window cannot even open.
fn fatal(message: &str) -> ! {
    tracing::error!(message, "fatal");
    show_error(message);
    std::process::exit(1)
}

#[cfg(windows)]
fn show_error(message: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};
    use windows::core::{HSTRING, w};
    // SAFETY: both strings live for the call.
    unsafe { MessageBoxW(None, &HSTRING::from(message), w!("Shedloop"), MB_OK | MB_ICONERROR) };
}
#[cfg(not(windows))]
fn show_error(message: &str) {
    rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error).set_title("Shedloop").set_description(message).show();
}

/// The bundled model, or the one in the source tree while developing.
fn model_path(t: &tauri::App) -> PathBuf {
    let name = format!("model/{}", core::separate::MODEL_FILE);
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets").join(name);
    }
    t.path().resolve(&name, BaseDirectory::Resource).unwrap_or_else(|_| PathBuf::from(name))
}

pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|t| {
            let handle = t.handle().clone();
            let config = t.path().app_config_dir()?;
            let root = app::config::data_root(&config, &t.path().app_local_data_dir()?);
            if let Err(e) = std::fs::create_dir_all(root.join("logs")) {
                fatal(&format!(
                    "Shedloop cannot use its data folder:\n{}\n\n{e}\n\nReconnect the drive, or delete location.json in {} to start in the default folder.",
                    root.display(),
                    config.display()
                ));
            }
            if let Some(guard) = start_logging(&root.join("logs")) {
                t.manage(guard);
            }
            let app = match App::new(root, model_path(t)) {
                Ok(a) => a,
                Err(e) => fatal(&format!("{}\n\n{}", e.message, e.hint)),
            };
            if commands::settings::updates_enabled(&handle) {
                handle.plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            if let Err(e) = app.tidy() {
                tracing::error!(error = %e, "tidy");
            }
            app.resume_queue();
            app.start_workers()?;
            t.manage(app);
            // The page shows the window when it is drawn. If it never gets there, show it anyway.
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.show();
                }
            });
            Ok(())
        })
        .on_window_event(|w, e| {
            // The first events can arrive before setup is done.
            let Some(app) = w.try_state::<Arc<App>>() else { return };
            match e {
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                    for p in paths {
                        if let Err(error) = commands::files::import_path(app.inner(), p) {
                            app.events.send(AppEvent::Problem { error });
                        }
                    }
                }
                WindowEvent::Destroyed => {
                    if let Err(e) = app::lock(&app.practice).save(&app.db) {
                        tracing::error!(error = %e, "history");
                    }
                    app.stop_tuner();
                    app.cancel_all();
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::songs::connect,
            commands::songs::list_songs,
            commands::songs::get_song,
            commands::songs::rename_song,
            commands::songs::trash_song,
            commands::songs::delete_song,
            commands::songs::save_doc,
            commands::songs::get_peaks,
            commands::songs::get_note_map,
            commands::songs::get_line,
            commands::songs::measure,
            commands::songs::separate,
            commands::songs::remove_stems,
            commands::songs::cancel_job,
            commands::songs::add_sample,
            commands::songs::list_plans,
            commands::songs::save_plans,
            commands::songs::get_history,
            commands::songs::clear_history,
            commands::player::load_song,
            commands::player::play,
            commands::player::pause,
            commands::player::seek,
            commands::player::set_mix,
            commands::player::set_loop,
            commands::player::set_trainer,
            commands::player::set_tone,
            commands::player::start_tuner,
            commands::player::stop_tuner,
            commands::player::start_recording,
            commands::player::stop_recording,
            commands::player::play_take,
            commands::player::end_take,
            commands::player::get_take_peaks,
            commands::player::update_take,
            commands::player::delete_take,
            commands::coach::get_coach,
            commands::coach::get_learning,
            commands::coach::set_coach_goal,
            commands::coach::start_coach,
            commands::coach::stop_coach,
            commands::coach::mark_coach,
            commands::coach::next_coach,
            commands::coach::coach_speed,
            commands::coach::clear_coach,
            commands::files::import_files,
            commands::files::export_song,
            commands::files::export_take,
            commands::files::export_all,
            commands::files::move_library,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::settings::list_devices,
            commands::settings::get_info,
            commands::settings::check_update,
            commands::settings::restart,
            commands::settings::open_place,
            commands::settings::get_licences,
            commands::settings::place_max_button,
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        fatal(&format!("Shedloop could not start.\n\n{e}"));
    }
}
