// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Beats, tempo, key, chords and notes, measured from the sound.
pub mod beats;
pub mod coach;
pub mod harmony;
pub mod notes;
mod spectrum;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use crate::core::audio::pcm::Pcm;
use crate::error::{AppError, Result};

/// 0 to 1. The screen shows it as sure, fairly sure or a guess.
pub type Confidence = f32;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChordSpan {
    pub start: f64,
    pub end: f64,
    /// "Am7", or "N" for none.
    pub name: String,
    pub confidence: Confidence,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Analysis {
    pub bpm: f64,
    /// Seconds.
    pub beats: Vec<f64>,
    pub beats_per_bar: u32,
    /// Index of the first beat that begins a bar.
    pub first_down: u32,
    pub beat_confidence: Confidence,
    pub bar_confidence: Confidence,
    /// "G major".
    pub key: String,
    pub key_confidence: Confidence,
    /// How far the recording sits from A = 440 Hz.
    pub tuning_cents: f64,
    pub chords: Vec<ChordSpan>,
}

/// Separated parts make every estimate better, so they are used when present.
pub fn analyse(mix: &Pcm, stems: Option<&[Pcm]>, cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> Result<Analysis> {
    let stop = || if cancel.load(Ordering::SeqCst) { Err(AppError::cancelled()) } else { Ok(()) };
    let song = mix.mono();
    stop()?;
    progress(0.1);
    let (drums, bass, chordal) = match stems {
        Some([_, d, b, o]) => {
            let (b, o) = (b.mono(), o.mono());
            let c: Vec<f32> = b.iter().zip(&o).map(|(b, o)| b * 0.7 + o).collect();
            (Some(d.mono()), Some(b), Some(c))
        }
        _ => (None, None, None),
    };
    stop()?;
    let rhythm = beats::onsets(&song, drums.as_deref());
    progress(0.4);
    stop()?;
    let harmonic = harmony::Chroma::measure(chordal.as_deref().unwrap_or(&song), bass.as_deref());
    progress(0.75);
    stop()?;
    let b = beats::track(&rhythm, &harmonic, song.len() as f64 / crate::core::SR);
    let (key, key_confidence) = harmony::key(&harmonic);
    let chords = harmony::chords(&harmonic, &b, key);
    progress(1.0);
    Ok(Analysis {
        bpm: (b.bpm * 100.0).round() / 100.0,
        beats: b.beats.iter().map(|t| (t * 10_000.0).round() / 10_000.0).collect(),
        beats_per_bar: b.per_bar as u32,
        first_down: b.first_down as u32,
        beat_confidence: b.confidence,
        bar_confidence: b.bar_confidence,
        key: harmony::key_name(key),
        key_confidence,
        tuning_cents: (harmonic.tuning * 1000.0).round() / 10.0,
        chords,
    })
}

#[cfg(test)]
mod tests;
