// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! From loudness estimates to four spectra.
//!
//! One expectation-maximisation step of the multichannel Wiener filter
//! described by Nugraha, Liutkus and Vincent (2016). For each frequency it
//! learns where every instrument sits in the stereo picture, as a 2x2
//! covariance, then solves for each instrument in every frame.
use super::stft::{BINS, Bin};

const EPS: f32 = 1e-10;

/// `mix` is [frame][channel][bin]; each of `mags` is [channel][frame][bin < f].
pub fn split(mix: &[Bin], mags: &[&[f32]], frames: usize, f: usize) -> Vec<Vec<Bin>> {
    let mut out: Vec<Vec<Bin>> = (0..4).map(|_| vec![Bin::default(); mix.len()]).collect();
    // First guess: share each cell out by loudness.
    for t in 0..frames {
        for c in 0..2 {
            let cell = |j: usize, b: usize| mags[j][(c * frames + t) * f + b];
            let row = (t * 2 + c) * BINS;
            // Above 16.5 kHz the network says nothing. Use its answer for the band just below.
            let mut high = [EPS; 4];
            for (j, h) in high.iter_mut().enumerate() {
                for b in f - 512..f {
                    let v = cell(j, b);
                    *h += v * v;
                }
            }
            let high_sum: f32 = high.iter().sum();
            for b in 0..BINS {
                let p: [f32; 4] = if b < f { std::array::from_fn(|j| cell(j, b).powi(2) + EPS) } else { high };
                let sum = if b < f { p.iter().sum() } else { high_sum };
                for j in 0..4 {
                    out[j][row + b] = mix[row + b] * (p[j] / sum);
                }
            }
        }
    }
    refine(mix, &mut out, frames);
    out
}

/// A Hermitian 2x2 matrix.
#[derive(Clone, Copy, Default)]
struct Cov {
    a: f32,
    d: f32,
    b: Bin,
}

fn refine(mix: &[Bin], stems: &mut [Vec<Bin>], frames: usize) {
    let peak = mix.iter().fold(1e-6f32, |m, x| m.max(x.norm_sqr()));
    // Works on one band at a time, so memory use stays small.
    let mut power = vec![[0f32; 4]; frames];
    for b in 0..BINS {
        let mut cov = [Cov::default(); 4];
        for (j, s) in stems.iter().enumerate() {
            let mut total = 0f32;
            for (t, p) in power.iter_mut().enumerate() {
                let (l, r) = (s[t * 2 * BINS + b], s[(t * 2 + 1) * BINS + b]);
                let (ll, rr) = (l.norm_sqr(), r.norm_sqr());
                p[j] = (ll + rr) * 0.5;
                total += p[j];
                cov[j].a += ll;
                cov[j].d += rr;
                cov[j].b += l * r.conj();
            }
            let k = 1.0 / (total + EPS * peak);
            cov[j].a *= k;
            cov[j].d *= k;
            cov[j].b *= k;
        }
        for (t, p) in power.iter().enumerate() {
            let (li, ri) = (t * 2 * BINS + b, (t * 2 + 1) * BINS + b);
            let (xl, xr) = (mix[li], mix[ri]);
            let mut m = Cov::default();
            for (c, v) in cov.iter().zip(p) {
                m.a += c.a * v;
                m.d += c.d * v;
                m.b += c.b * *v;
            }
            // A little of the plain mask keeps the inverse stable for mono songs.
            let reg = (m.a + m.d) * 1e-4 + EPS * peak;
            let (a, d) = (m.a + reg, m.d + reg);
            let det = a * d - m.b.norm_sqr();
            if det <= 0.0 || !det.is_finite() {
                continue;
            }
            // y = inverse(m) * x, then each stem is v * R * y.
            let yl = (xl * d - m.b * xr) / det;
            let yr = (xr * a - m.b.conj() * xl) / det;
            let mut got = [[Bin::default(); 2]; 4];
            let (mut sl, mut sr) = (Bin::default(), Bin::default());
            for ((g, c), v) in got.iter_mut().zip(&cov).zip(p) {
                g[0] = (yl * c.a + c.b * yr) * *v;
                g[1] = (c.b.conj() * yl + yr * c.d) * *v;
                sl += g[0];
                sr += g[1];
            }
            // What the regularisation kept back is shared out, so the stems add up exactly.
            let sum: f32 = p.iter().sum::<f32>() + EPS * peak;
            for (j, g) in got.iter().enumerate() {
                let share = p[j] / sum;
                stems[j][li] = g[0] + (xl - sl) * share;
                stems[j][ri] = g[1] + (xr - sr) * share;
            }
        }
    }
}
