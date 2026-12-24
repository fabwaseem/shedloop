// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Everything that makes or measures sound. No Tauri types in here.
pub mod analysis;
pub mod audio;
pub mod coach;
pub mod engine;
pub mod export;
pub mod midi;
pub mod sample;
pub mod separate;
pub mod stretch;
pub mod tuner;

/// Songs are kept and played at this rate.
pub const RATE: u32 = 44_100;
pub const SR: f64 = RATE as f64;
