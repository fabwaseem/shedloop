// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use std::sync::Arc;

use realfft::num_complex::Complex32;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};

use crate::core::audio::pcm::Pcm;

pub const SIZE: usize = 4096;
pub const HOP: usize = 1024;
pub const BINS: usize = SIZE / 2 + 1;
pub type Bin = Complex32;

pub struct Stft {
    fwd: Arc<dyn RealToComplex<f32>>,
    inv: Arc<dyn ComplexToReal<f32>>,
    window: Vec<f32>,
}

impl Stft {
    pub fn new() -> Self {
        let mut p = RealFftPlanner::new();
        let window = (0..SIZE).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / SIZE as f32).cos()).collect();
        Self { fwd: p.plan_fft_forward(SIZE), inv: p.plan_fft_inverse(SIZE), window }
    }

    /// Spectra as [frame][channel][bin], flat.
    pub fn forward(&self, song: &Pcm, start: i64, frames: usize) -> Vec<Bin> {
        let mut out = vec![Bin::default(); frames * 2 * BINS];
        let mut x = vec![0f32; ((frames - 1) * HOP + SIZE) * 2];
        song.read(start, &mut x);
        let threads = 4.min(frames);
        let per = frames.div_ceil(threads);
        std::thread::scope(|s| {
            for (k, part) in out.chunks_mut(per * 2 * BINS).enumerate() {
                let x = &x;
                s.spawn(move || {
                    let mut buf = vec![0f32; SIZE];
                    let mut scratch = self.fwd.make_scratch_vec();
                    for (j, spec) in part.chunks_mut(BINS).enumerate() {
                        let (t, c) = (k * per + j / 2, j % 2);
                        for (i, (b, w)) in buf.iter_mut().zip(&self.window).enumerate() {
                            *b = x[(t * HOP + i) * 2 + c] * w;
                        }
                        // Sizes come from the plan itself, so this cannot fail.
                        let _ = self.fwd.process_with_scratch(&mut buf, spec, &mut scratch);
                    }
                });
            }
        });
        out
    }

    /// Adds the sound of these frames to `out`, starting at its first sample.
    pub fn inverse(&self, spec: &[Bin], out: &mut [f32]) {
        // Four squared Hann windows overlap to 1.5; the FFT itself scales by SIZE.
        const K: f32 = 1.0 / (1.5 * SIZE as f32);
        let mut bins = vec![Bin::default(); BINS];
        let mut buf = vec![0f32; SIZE];
        let mut scratch = self.inv.make_scratch_vec();
        for (j, s) in spec.chunks(BINS).enumerate() {
            let (t, c) = (j / 2, j % 2);
            bins.copy_from_slice(s);
            bins[0].im = 0.0;
            bins[BINS - 1].im = 0.0;
            let _ = self.inv.process_with_scratch(&mut bins, &mut buf, &mut scratch);
            for (i, (b, w)) in buf.iter().zip(&self.window).enumerate() {
                out[(t * HOP + i) * 2 + c] += b * w * K;
            }
        }
    }
}
