// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The metronome's sound: a short wooden tick, higher on the first beat.
use crate::core::SR;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Accent,
    Beat,
    Split,
}

pub struct Click {
    sounds: [Vec<f32>; 3],
    /// (sound, samples until it starts or minus samples already played)
    active: Vec<(usize, i64)>,
}

impl Default for Click {
    fn default() -> Self {
        Self::new()
    }
}

impl Click {
    pub fn new() -> Self {
        let tick = |hz: f64, level: f64| -> Vec<f32> {
            (0..(SR * 0.05) as usize)
                .map(|i| {
                    let t = i as f64 / SR;
                    let w = std::f64::consts::TAU * hz * t;
                    let body = w.sin() + 0.4 * (w * 2.76).sin() * (-t * 260.0).exp();
                    (body * (-t * 95.0).exp() * level * (t * 4000.0).min(1.0)) as f32
                })
                .collect()
        };
        Self { sounds: [tick(1760.0, 0.8), tick(1175.0, 0.65), tick(880.0, 0.3)], active: Vec::new() }
    }

    pub fn trigger(&mut self, at: usize, kind: Kind) {
        self.active.push((kind as usize, at as i64));
    }

    pub fn silence(&mut self) {
        self.active.clear();
    }

    pub fn mix(&mut self, out: &mut [f32], level: f32) {
        let n = out.len() as i64 / 2;
        for (s, wait) in &mut self.active {
            let sound = &self.sounds[*s];
            for i in (*wait).max(0)..n {
                let Some(v) = sound.get((i - *wait) as usize) else { break };
                out[i as usize * 2] += v * level;
                out[i as usize * 2 + 1] += v * level;
            }
            *wait -= n;
        }
        let sounds = &self.sounds;
        self.active.retain(|(s, w)| -*w < sounds[*s].len() as i64);
    }
}
