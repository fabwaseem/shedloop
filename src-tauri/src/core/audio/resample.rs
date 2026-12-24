// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Stereo windowed-sinc resampler for interleaved sound.
use std::f64::consts::PI;

const PHASES: usize = 512;
const ZERO_CROSSINGS: f64 = 24.0;

pub struct Resampler {
    step: f64,
    half: usize,
    table: Vec<f32>, // (PHASES + 1) rows of 2 * half taps
    buf: Vec<f32>,   // interleaved
    pos: f64,        // next output position, in frames from the start of buf
}

impl Resampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        let step = f64::from(in_rate) / f64::from(out_rate);
        let cutoff = (1.0 / step).min(1.0) * 0.96;
        let half = (ZERO_CROSSINGS / cutoff).ceil() as usize;
        let mut table = Vec::with_capacity((PHASES + 1) * 2 * half);
        for p in 0..=PHASES {
            let frac = p as f64 / PHASES as f64;
            let row: Vec<f64> = (0..2 * half)
                .map(|i| {
                    let x = i as f64 - (half as f64 - 1.0) - frac;
                    let t = x * cutoff;
                    let sinc = if t.abs() < 1e-9 { 1.0 } else { (PI * t).sin() / (PI * t) };
                    let w = (x / half as f64).clamp(-1.0, 1.0);
                    sinc * (0.42 + 0.5 * (PI * w).cos() + 0.08 * (2.0 * PI * w).cos())
                })
                .collect();
            let sum: f64 = row.iter().sum();
            table.extend(row.iter().map(|v| (v / sum) as f32));
        }
        Self { step, half, table, buf: vec![0.0; half * 2], pos: half as f64 }
    }

    /// Frames of delay between a sample going in and coming out, at the output rate.
    pub fn latency(&self) -> f64 {
        self.half as f64 / self.step
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        self.buf.extend_from_slice(input);
        let taps = 2 * self.half;
        while self.pos as usize + self.half < self.buf.len() / 2 {
            let i = self.pos as usize;
            let ph = (self.pos - i as f64) * PHASES as f64;
            let p = ph as usize;
            let f = (ph - p as f64) as f32;
            let a = &self.table[p * taps..(p + 1) * taps];
            let b = &self.table[(p + 1).min(PHASES) * taps..][..taps];
            let x = &self.buf[(i + 1 - self.half) * 2..][..taps * 2];
            let (mut l, mut r) = (0f32, 0f32);
            for ((s, a), b) in x.as_chunks::<2>().0.iter().zip(a).zip(b) {
                let c = a + (b - a) * f;
                l += s[0] * c;
                r += s[1] * c;
            }
            out.push(l);
            out.push(r);
            self.pos += self.step;
        }
        let drop = (self.pos as usize).saturating_sub(self.half);
        if drop > 4096 {
            self.buf.drain(..drop * 2);
            self.pos -= drop as f64;
        }
    }

    /// Emits what is still owed for the sound already pushed.
    pub fn flush(&mut self, out: &mut Vec<f32>) {
        let owed = ((self.buf.len() as f64 / 2.0 - self.pos) / self.step).round().max(0.0) as usize;
        let start = out.len();
        self.push(&vec![0.0; (self.half + 1) * 2], out);
        out.resize(start + owed * 2, 0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tone_keeps_its_length_level_and_purity() {
        for rate in [8000u32, 22050, 32000, 48000, 96000] {
            let tone = |r: u32, n: usize| -> Vec<f32> {
                (0..n).flat_map(|i| [(2.0 * PI * 1000.0 * i as f64 / f64::from(r)).sin() as f32 * 0.5, 0.25]).collect()
            };
            let mut r = Resampler::new(rate, 44100);
            let mut out = Vec::new();
            // Uneven pieces, as a decoder delivers them.
            for c in tone(rate, rate as usize).chunks(2 * 1153) {
                r.push(c, &mut out);
            }
            r.flush(&mut out);
            assert!((out.len() as i64 / 2 - 44100).abs() <= 1, "{rate}: {}", out.len() / 2);
            let want = tone(44100, 44100);
            let (mut e, mut s) = (0f64, 0f64);
            for i in 2000..42000 {
                e += f64::from(out[i * 2] - want[i * 2]).powi(2);
                s += f64::from(want[i * 2]).powi(2);
                assert!((out[i * 2 + 1] - 0.25).abs() < 1e-3);
            }
            let snr = 10.0 * (s / e).log10();
            assert!(snr > 80.0, "{rate} Hz: {snr:.1} dB");
        }
    }
}
