// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Thin entry points for the window. Every argument is checked here or below.
pub mod coach;
pub mod files;
pub mod player;
pub mod settings;
pub mod songs;

use std::sync::Arc;

pub type State<'a> = tauri::State<'a, Arc<crate::app::App>>;
