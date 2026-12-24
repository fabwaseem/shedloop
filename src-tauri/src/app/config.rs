// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Preferences, and where the library lives.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::core::midi::Trigger;
use crate::error::Result;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// "system", "light" or "dark".
    pub theme: String,
    pub output: Option<String>,
    pub microphone: Option<String>,
    /// Milliseconds of sound kept ready. More is safer, less reacts faster.
    pub ready_ms: u32,
    /// How late recordings arrive, set by the player.
    pub late_ms: f64,
    /// Concert pitch for the tuner.
    pub a4: f64,
    pub midi_device: Option<String>,
    /// Action name to pedal message.
    pub midi_map: BTreeMap<String, Trigger>,
    /// Action name to key, for pedals that act as keyboards.
    pub pedal_keys: BTreeMap<String, String>,
    pub separate_on_import: bool,
    pub onboarded: bool,
    /// The window's own memory: panel sizes, last song, chosen view.
    pub view: serde_json::Value,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            output: None,
            microphone: None,
            ready_ms: 45,
            late_ms: 0.0,
            a4: 440.0,
            midi_device: None,
            midi_map: BTreeMap::new(),
            pedal_keys: BTreeMap::new(),
            separate_on_import: true,
            onboarded: false,
            view: serde_json::Value::Null,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Location {
    path: PathBuf,
}

/// The data folder, honouring a move the user made. `config` is a fixed folder.
pub fn data_root(config: &Path, default: &Path) -> PathBuf {
    if let Some(p) = std::env::var_os("SHEDLOOP_DATA_DIR") {
        return p.into();
    }
    std::fs::read(config.join("location.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Location>(&b).ok())
        .map_or_else(|| default.to_path_buf(), |l| l.path)
}

pub fn set_data_root(config: &Path, path: &Path) -> Result<()> {
    std::fs::create_dir_all(config)?;
    std::fs::write(config.join("location.json"), serde_json::to_vec(&Location { path: path.to_path_buf() })?)?;
    Ok(())
}
