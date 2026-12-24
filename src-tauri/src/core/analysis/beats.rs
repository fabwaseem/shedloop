// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Beat tracking: how strongly something starts at each moment, the tempo that
//! explains it best, then the most even path through the strongest starts
//! (dynamic programming, after Ellis 2007).
use super::harmony::Chroma;
use super::spectrum::scan;
use crate::core::SR;

const HOP: usize = 441;
/// Onset frames per second.
pub(super) const FPS: f64 = SR / HOP as f64;
const SIZE: usize = 2048;

pub struct Onsets {
    all: Vec<f32>,
    low: Vec<f32>,
}

pub(super) fn flux(x: &[f32]) -> (Vec<f32>, Vec<f32>) {
    const BANDS: usize = 36;
    let edge = |i: usize| -> usize {
        let hz = 30.0 * (11_000.0f64 / 30.0).powf(i as f64 / BANDS as f64);
        ((hz * SIZE as f64 / SR).round() as usize).max(i + 1)
    };
    let edges: Vec<usize> = (0..=BANDS).map(edge).collect();
    let bands = scan(x, SIZE, HOP, |m| {
        let mut v = [0f32; BANDS];
        for (i, v) in v.iter_mut().enumerate() {
            let (a, b) = (edges[i], edges[i + 1].max(edges[i] + 1).min(m.len()));
            *v = (1.0 + 400.0 * m[a..b].iter().sum::<f32>() / (b - a) as f32).ln();
        }
        v
    });
    let (mut all, mut low) = (vec![0.0; bands.len()], vec![0.0; bands.len()]);
    for t in 2..bands.len() {
        for i in 0..BANDS {
            // Two frames back, so a slightly soft attack still counts once.
            let d = (bands[t][i] - bands[t - 2][i].max(bands[t - 1][i] - 0.05)).max(0.0);
            all[t] += d;
            if i < 7 {
                low[t] += d;
            }
        }
    }
    (all, low)
}

/// Removes the slow average and sets a common scale.
pub(super) fn level(x: &mut [f32]) {
    let r = (FPS * 0.5) as usize;
    let mut sums = vec![0f64; x.len() + 1];
    for (i, v) in x.iter().enumerate() {
        sums[i + 1] = sums[i] + f64::from(*v);
    }
    let n = x.len();
    for (i, v) in x.iter_mut().enumerate() {
        let (a, b) = (i.saturating_sub(r), (i + r).min(n));
        *v = (*v - ((sums[b] - sums[a]) / (b - a).max(1) as f64) as f32).max(0.0);
    }
    let rms = (x.iter().map(|v| v * v).sum::<f32>() / n.max(1) as f32).sqrt();
    if rms > 1e-6 {
        x.iter_mut().for_each(|v| *v /= rms);
    }
}

pub fn onsets(mix: &[f32], drums: Option<&[f32]>) -> Onsets {
    let (mut all, mut low) = flux(mix);
    level(&mut all);
    level(&mut low);
    if let Some(d) = drums
        && d.iter().any(|v| v.abs() > 0.02)
    {
        let (mut a, mut l) = flux(d);
        level(&mut a);
        level(&mut l);
        for (x, y) in all.iter_mut().zip(&a) {
            *x = *x * 0.5 + y;
        }
        for (x, y) in low.iter_mut().zip(&l) {
            *x = *x * 0.3 + y;
        }
        level(&mut all);
        level(&mut low);
    }
    Onsets { all, low }
}

pub struct Beats {
    pub bpm: f64,
    pub beats: Vec<f64>,
    pub per_bar: usize,
    pub first_down: usize,
    pub confidence: f32,
    pub bar_confidence: f32,
}

/// Beat length in frames, and how clearly it stands out.
fn tempo(o: &[f32]) -> (f64, f32) {
    let smooth: Vec<f32> = (0..o.len()).map(|i| (o[i.saturating_sub(1)] + 2.0 * o[i] + o[(i + 1).min(o.len() - 1)]) / 4.0).collect();
    let most = (FPS * 6.5) as usize;
    let zero: f32 = smooth.iter().map(|v| v * v).sum::<f32>().max(1e-9);
    let ac: Vec<f32> = (0..most)
        .map(|l| if l < o.len() { smooth.iter().zip(&smooth[l..]).map(|(a, b)| a * b).sum::<f32>() / zero } else { 0.0 })
        .collect();
    let mean = ac[20..].iter().sum::<f32>() / (most - 20) as f32;
    let at = |l: f64| -> f64 {
        let i = l as usize;
        if i + 1 >= most {
            return 0.0;
        }
        let f = (l - i as f64) as f32;
        f64::from(ac[i] * (1.0 - f) + ac[i + 1] * f - mean)
    };
    let score = |l: f64| -> f64 {
        let bpm = 60.0 * FPS / l;
        let prior = (-0.5 * ((bpm / 112.0).log2() / 0.85).powi(2)).exp();
        // A beat repeats at 2, 3 and 4 times its length.
        (at(l) + 0.6 * at(2.0 * l) + 0.3 * at(3.0 * l) + 0.6 * at(4.0 * l)) * prior
    };
    let grid: Vec<f64> = (0..900).map(|i| FPS * 60.0 / (40.0 * (6.0f64).powf(f64::from(i) / 899.0))).collect();
    let best = grid.iter().copied().max_by(|a, b| score(*a).total_cmp(&score(*b))).unwrap_or(FPS / 2.0);
    // Measured over eight beats for a finer answer.
    let span = (1..=8).rev().find(|m| best * f64::from(*m) + 4.0 < most as f64).unwrap_or(1);
    let mid = best * f64::from(span);
    let reach = (best * 0.12).max(2.0);
    let fine = (0..200).map(|i| mid - reach + 2.0 * reach * f64::from(i) / 199.0).max_by(|a, b| at(*a).total_cmp(&at(*b))).unwrap_or(mid) / f64::from(span);
    let peak = (at(best) + at(4.0 * best)).max(0.0) / 2.0;
    (if (fine / best - 1.0).abs() < 0.05 { fine } else { best }, ((peak - 0.05) / 0.45).clamp(0.0, 1.0) as f32)
}

pub fn track(o: &Onsets, chroma: &Chroma, seconds: f64) -> Beats {
    let (period, clear) = tempo(&o.all);
    let b = track_at(o, chroma, seconds, period, clear);
    // Steady hi-hats between the beats look like a song at twice the speed. If every
    // other beat is much weaker than its neighbours, those were not beats.
    if b.bpm > 105.0 {
        let hit = |t: &f64| {
            let i = (t * FPS).round() as usize;
            o.all.get(i.saturating_sub(3)..(i + 4).min(o.all.len())).map_or(0.0, |w| w.iter().copied().fold(0f32, f32::max))
        };
        let (mut a, mut c) = (0f32, 0f32);
        for (i, t) in b.beats.iter().enumerate() {
            *(if i % 2 == 0 { &mut a } else { &mut c }) += hit(t);
        }
        if a.min(c) < a.max(c) * 0.62 {
            return track_at(o, chroma, seconds, period * 2.0, clear);
        }
    }
    b
}

fn track_at(o: &Onsets, chroma: &Chroma, seconds: f64, period: f64, clear: f32) -> Beats {
    let n = o.all.len();
    if n < (FPS * 4.0) as usize || o.all.iter().all(|v| *v == 0.0) {
        return Beats { bpm: 0.0, beats: Vec::new(), per_bar: 4, first_down: 0, confidence: 0.0, bar_confidence: 0.0 };
    }
    // The best way to reach each frame.
    let (near, far) = ((period * 0.6) as usize, (period * 1.6) as usize);
    let cost: Vec<f32> = (near..=far).map(|l| (90.0 * (l as f64 / period).ln().powi(2)) as f32).collect();
    let mut score = vec![0f32; n];
    let mut from = vec![usize::MAX; n];
    for t in 0..n {
        let mut best = (0.0f32, usize::MAX);
        for (l, c) in (near..=far).zip(&cost) {
            let Some(p) = t.checked_sub(l) else { break };
            let s = score[p] - c;
            if s > best.0 {
                best = (s, p);
            }
        }
        score[t] = o.all[t] + best.0;
        from[t] = best.1;
    }
    let mut t = (n.saturating_sub(far)..n).max_by(|a, b| score[*a].total_cmp(&score[*b])).unwrap_or(n - 1);
    let mut path = vec![t];
    while from[t] != usize::MAX {
        t = from[t];
        path.push(t);
    }
    path.reverse();
    let mut at: Vec<f64> = path
        .iter()
        .map(|&t| {
            // The peak between frames, and the lag of a flux peak behind the true start.
            let (a, b, c) = (o.all[t.saturating_sub(1)], o.all[t], o.all[(t + 1).min(n - 1)]);
            let k = a - 2.0 * b + c;
            let d = if k < -1e-3 { (0.5 * (a - c) / k).clamp(-0.5, 0.5) } else { 0.0 };
            (t as f64 + f64::from(d)) / FPS + 0.011
        })
        .collect();
    even_out(&mut at);
    // Carry the grid to both ends of the song.
    let step = |v: &[f64]| if v.len() > 1 { v[1] - v[0] } else { period / FPS };
    let first = step(&at);
    while at[0] - first > -0.02 {
        at.insert(0, (at[0] - first).max(0.0));
    }
    let last = if at.len() > 1 { at[at.len() - 1] - at[at.len() - 2] } else { first };
    while at[at.len() - 1] + last < seconds {
        at.push(at[at.len() - 1] + last);
    }
    at.dedup_by(|b, a| *b - *a < 0.1);
    let mut gaps: Vec<f64> = at.windows(2).map(|w| w[1] - w[0]).collect();
    gaps.sort_by(f64::total_cmp);
    let mid = &gaps[gaps.len() / 4..(gaps.len() * 3 / 4).max(gaps.len() / 4 + 1)];
    let gap = mid.iter().sum::<f64>() / mid.len() as f64;
    // How often a beat really lands on a start.
    let hit = path.iter().filter(|&&t| o.all[t.saturating_sub(2)..(t + 3).min(n)].iter().any(|v| *v > 1.2)).count() as f32 / path.len() as f32;
    let (per_bar, first_down, bar_confidence) = bars(&at, o, chroma);
    Beats { bpm: 60.0 / gap, beats: at, per_bar, first_down, confidence: (clear * 0.6 + hit * 0.4).min(1.0), bar_confidence }
}

/// Players are steadier than single measurements: fit a line through each
/// beat's neighbours, ignoring the ones that stray.
fn even_out(at: &mut [f64]) {
    let raw = at.to_vec();
    for (i, out) in at.iter_mut().enumerate() {
        let (a, b) = (i.saturating_sub(5), (i + 6).min(raw.len()));
        if b - a < 5 {
            continue;
        }
        let mut slopes: Vec<f64> = (a..b).flat_map(|j| (j + 1..b).map(move |k| (j, k))).map(|(j, k)| (raw[k] - raw[j]) / (k - j) as f64).collect();
        slopes.sort_by(f64::total_cmp);
        let s = slopes[slopes.len() / 2];
        let mut here: Vec<f64> = (a..b).map(|j| raw[j] + s * (i as f64 - j as f64)).collect();
        here.sort_by(f64::total_cmp);
        *out = here[here.len() / 2];
    }
}

/// Bars start where the bass drum lands and the harmony changes.
fn bars(at: &[f64], o: &Onsets, chroma: &Chroma) -> (usize, usize, f32) {
    let n = at.len();
    if n < 8 {
        return (4, 0, 0.0);
    }
    let scaled = |mut v: Vec<f32>| {
        let m = v.iter().sum::<f32>() / v.len() as f32;
        let sd = (v.iter().map(|x| (x - m).powi(2)).sum::<f32>() / v.len() as f32).sqrt().max(1e-6);
        v.iter_mut().for_each(|x| *x = ((*x - m) / sd).clamp(-2.0, 3.0));
        v
    };
    let kick = scaled(
        at.iter()
            .map(|t| {
                let f = (t * FPS) as usize;
                o.low[f.saturating_sub(3).min(o.low.len())..(f + 4).min(o.low.len())].iter().fold(0f32, |a, b| a.max(*b))
            })
            .collect(),
    );
    let turn = scaled(
        (0..n)
            .map(|i| if i == 0 || i + 1 >= n { 0.0 } else { chroma.change(at[i.saturating_sub(2)], at[i], at[(i + 2).min(n - 1)]) })
            .collect(),
    );
    let weight: Vec<f32> = kick.iter().zip(&turn).map(|(k, t)| k * 0.6 + t * 1.4).collect();
    let mut all: Vec<(f32, usize, usize)> = Vec::new();
    for per in [3usize, 4] {
        for down in 0..per {
            let (mut on, mut c) = (0f32, 0);
            for w in weight.iter().skip(down).step_by(per) {
                on += w;
                c += 1;
            }
            // Four beats to a bar is far more common, so three has to earn it.
            all.push((on / c.max(1) as f32 * if per == 3 { 0.8 } else { 1.0 }, per, down));
        }
    }
    all.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (best, per, down) = all[0];
    let rival = all.iter().filter(|a| a.1 == per).nth(1).map_or(0.0, |a| a.0);
    (per, down, ((best - rival.max(0.0)) / 1.2).clamp(0.0, 1.0))
}
