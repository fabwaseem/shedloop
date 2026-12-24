// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The note guide: every semitone over time, and the sung or bass line as notes.
use serde::Serialize;

use super::spectrum::scan;
use crate::core::SR;
use crate::core::tuner::{pitch, to_midi};

/// Columns per second in the note map.
pub const COLUMNS: f64 = 20.0;
const HOP: usize = 2205;
pub const LOWEST: usize = 28; // E1
pub const ROWS: usize = 68; // up to B6

/// One byte per semitone, lowest first, column after column.
pub fn map(x: &[f32], tuning: f64) -> Vec<u8> {
    // Low notes need long windows to tell neighbours apart; high ones short windows to stay sharp in time.
    let bands = |size: usize, from: usize, to: usize| {
        let hz = SR / size as f64;
        scan(x, size, HOP, move |m| {
            (from..to)
                .map(|r| {
                    let f = 440.0 * (((LOWEST + r) as f64 + tuning - 69.0) / 12.0).exp2();
                    let (a, b) = ((f * 0.9727 / hz).round() as usize, (f * 1.028 / hz).round() as usize);
                    m[a.min(m.len() - 1)..=b.min(m.len() - 1)].iter().fold(0f32, |x, y| x.max(*y))
                })
                .collect::<Vec<f32>>()
        })
    };
    let (low, mid, high) = (bands(16_384, 0, 24), bands(8192, 24, 44), bands(4096, 44, ROWS));
    let mut out = Vec::with_capacity(low.len() * ROWS);
    for ((l, m), h) in low.iter().zip(&mid).zip(&high) {
        let col: Vec<f32> = l.iter().chain(m).chain(h).copied().collect();
        for (r, v) in col.iter().enumerate() {
            // Weaken what the octave and the twelfth below already explain.
            let under = |d: usize, k: f32| r.checked_sub(d).map_or(0.0, |i| col[i] * k);
            let v = (v - under(12, 0.22) - under(19, 0.16) - under(24, 0.1)).max(0.0);
            // 60 dB of range.
            let db = 20.0 * v.max(1e-6).log10();
            out.push(((db + 66.0) / 54.0 * 255.0).clamp(0.0, 255.0) as u8);
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub start: f64,
    pub end: f64,
    pub midi: i32,
    pub clarity: f32,
}

/// The notes of a part that plays one at a time, such as voice or bass.
pub fn line(x: &[f32], bass: bool, tuning: f64) -> Vec<Note> {
    // A quarter of the rate is plenty for these pitches.
    let small: Vec<f32> = x.chunks(4).map(|c| c.iter().sum::<f32>() / c.len() as f32).collect();
    let rate = SR / 4.0;
    let hop = 110;
    let fps = rate / hop as f64;
    let (low, high) = if bass { (36.0, 330.0) } else { (75.0, 1050.0) };
    let size = (rate / low) as usize * 2 + 260;
    let frames = small.len() / hop;
    let mut found: Vec<Option<(f64, f32)>> = vec![None; frames];
    let per = frames.div_ceil(4).max(1);
    std::thread::scope(|s| {
        for (part, out) in found.chunks_mut(per).enumerate() {
            let small = &small;
            s.spawn(move || {
                let mut work = Vec::new();
                for (i, o) in out.iter_mut().enumerate() {
                    let at = ((part * per + i) * hop).saturating_sub(size / 2);
                    let Some(w) = small.get(at..at + size) else { continue };
                    if w.iter().map(|v| v * v).sum::<f32>() / (size as f32) < 6e-5 {
                        continue;
                    }
                    *o = pitch(w, rate, low, high, &mut work).filter(|h| h.clarity > 0.72).map(|h| (to_midi(h.hz, 440.0) - tuning, h.clarity as f32));
                }
            });
        }
    });
    // Runs that stay near one pitch are notes. Vibrato stays inside; slides do not count.
    let mut out: Vec<Note> = Vec::new();
    let mut run: Vec<(f64, f32)> = Vec::new();
    let mut began = 0usize;
    let middle = |r: &[(f64, f32)]| {
        let mut v: Vec<f64> = r.iter().map(|x| x.0).collect();
        v.sort_by(f64::total_cmp);
        v[v.len() / 2]
    };
    let mut miss = 0;
    for i in 0..=frames {
        let now = found.get(i).copied().flatten();
        let ends = match now {
            None => {
                miss += 1;
                miss > 3 || i == frames
            }
            Some((m, _)) => !run.is_empty() && (m - middle(&run[run.len().saturating_sub(12)..])).abs() > 0.75,
        };
        if ends {
            if run.len() as f64 / fps > 0.07 {
                let clarity = run.iter().map(|r| r.1).sum::<f32>() / run.len() as f32;
                let n = Note { start: began as f64 / fps, end: (i - miss.min(i)) as f64 / fps, midi: middle(&run).round() as i32, clarity };
                match out.last_mut() {
                    Some(l) if l.midi == n.midi && n.start - l.end < 0.045 => l.end = n.end,
                    _ => out.push(n),
                }
            }
            run.clear();
        }
        if let Some(v) = now {
            if run.is_empty() {
                began = i;
            }
            miss = 0;
            run.push(v);
        }
    }
    out
}
