// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Key and chords from how strongly each of the twelve notes sounds.
use super::ChordSpan;
use super::beats::Beats;
use super::spectrum::scan;
use crate::core::SR;

const SIZE: usize = 8192;
const HOP: usize = 2205;
const FPS: f64 = SR / HOP as f64;
pub const NAMES: [&str; 12] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

pub struct Chroma {
    /// Per frame: all notes, and notes in the bass.
    frames: Vec<([f32; 12], [f32; 12])>,
    /// Semitones the recording sits above concert pitch, -0.5 to 0.5.
    pub tuning: f64,
}

/// (note number, strength) of each clear tone in a spectrum.
fn tones(m: &[f32], size: usize, low: f64, high: f64) -> Vec<(f64, f32)> {
    let hz = SR / size as f64;
    let (a, b) = ((low / hz) as usize, ((high / hz) as usize).min(m.len() - 2));
    let top = m[a..b].iter().fold(0f32, |x, y| x.max(*y));
    let floor = (top * 0.012).max(2e-5);
    (a.max(2)..b)
        .filter(|&i| m[i] > floor && m[i] > m[i - 1] && m[i] >= m[i + 1])
        .map(|i| {
            let (x, y, z) = (m[i - 1].max(1e-9).ln(), m[i].ln(), m[i + 1].max(1e-9).ln());
            let k = x - 2.0 * y + z;
            let d = if k < -1e-6 { (0.5 * (x - z) / k).clamp(-0.5, 0.5) } else { 0.0 };
            (69.0 + 12.0 * ((i as f64 + f64::from(d)) * hz / 440.0).log2(), m[i])
        })
        .collect()
}

impl Chroma {
    pub fn measure(x: &[f32], bass: Option<&[f32]>) -> Self {
        let found = scan(x, SIZE, HOP, |m| tones(m, SIZE, 60.0, 2100.0));
        let low = scan(bass.unwrap_or(x), SIZE * 2, HOP, |m| tones(m, SIZE * 2, 38.0, 210.0));
        // Which way, on average, do tones lean from the nearest semitone?
        let (mut re, mut im) = (0f64, 0f64);
        for (n, a) in found.iter().flatten().filter(|(n, _)| *n > 50.0) {
            let p = std::f64::consts::TAU * n;
            re += p.cos() * f64::from(*a);
            im += p.sin() * f64::from(*a);
        }
        let tuning = if re == 0.0 && im == 0.0 { 0.0 } else { im.atan2(re) / std::f64::consts::TAU };
        let fold = |v: &[(f64, f32)], harmonics: usize| {
            let mut c = [0f32; 12];
            for (n, a) in v {
                let a = a.sqrt();
                // A tone may be an overtone of a lower note; give part of it to that note.
                for (h, down) in [0.0, 12.0, 19.02, 24.0, 27.86].iter().enumerate().take(harmonics) {
                    let p = n - tuning - down;
                    let near = p.round();
                    let off = (p - near).abs() as f32;
                    if off < 0.45 {
                        c[(near as i64).rem_euclid(12) as usize] += a * 0.55f32.powi(h as i32) * (1.0 - off * 1.6).max(0.0);
                    }
                }
            }
            c
        };
        Self { frames: found.iter().zip(&low).map(|(f, l)| (fold(f, 5), fold(l, 1))).collect(), tuning }
    }

    pub(super) fn between(&self, a: f64, b: f64) -> ([f32; 12], [f32; 12]) {
        let n = self.frames.len();
        let i = ((a * FPS).round().max(0.0) as usize).min(n.saturating_sub(1));
        let j = ((b * FPS).round() as usize).clamp(i + 1, n.max(i + 1)).min(n);
        let (mut all, mut low) = ([0f32; 12], [0f32; 12]);
        for f in &self.frames[i..j] {
            for k in 0..12 {
                all[k] += f.0[k];
                low[k] += f.1[k];
            }
        }
        let c = (j - i).max(1) as f32;
        (all.map(|v| v / c), low.map(|v| v / c))
    }

    /// How different the harmony is after `b` compared with before it.
    pub fn change(&self, a: f64, b: f64, c: f64) -> f32 {
        let ((x, xl), (y, yl)) = (self.between(a, b), self.between(b, c));
        2.0 - like(&x, &y) - like(&xl, &yl)
    }
}

pub(super) fn like(a: &[f32; 12], b: &[f32; 12]) -> f32 {
    let (ma, mb) = (a.iter().sum::<f32>() / 12.0, b.iter().sum::<f32>() / 12.0);
    let (mut ab, mut aa, mut bb) = (0f32, 0f32, 0f32);
    for (x, y) in a.iter().zip(b) {
        ab += (x - ma) * (y - mb);
        aa += (x - ma).powi(2);
        bb += (y - mb).powi(2);
    }
    if aa * bb > 0.0 { ab / (aa * bb).sqrt() } else { 0.0 }
}

/// 0 to 11 are major from C, 12 to 23 minor.
pub type Key = Option<usize>;

pub fn key_name(k: Key) -> String {
    k.map_or(String::new(), |k| format!("{} {}", NAMES[k % 12], if k < 12 { "major" } else { "minor" }))
}

pub fn key(c: &Chroma) -> (Key, f32) {
    // Note weights from Temperley's study of popular and folk music.
    const MAJOR: [f32; 12] = [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4];
    const MINOR: [f32; 12] = [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33];
    let mut sum = [0f32; 12];
    for (all, low) in &c.frames {
        let t = all.iter().sum::<f32>();
        if t < 1e-3 {
            continue;
        }
        let l = low.iter().sum::<f32>().max(1e-6);
        for k in 0..12 {
            sum[k] += all[k] / t + 0.35 * low[k] / l;
        }
    }
    if sum.iter().all(|v| *v == 0.0) {
        return (None, 0.0);
    }
    let mut all: Vec<(f32, usize)> = (0..24)
        .map(|k| {
            let p = if k < 12 { &MAJOR } else { &MINOR };
            let t: [f32; 12] = std::array::from_fn(|i| p[(i + 12 - k % 12) % 12]);
            (like(&sum, &t), k)
        })
        .collect();
    all.sort_by(|a, b| b.0.total_cmp(&a.0));
    let margin = all[0].0 - all[1].0;
    (Some(all[0].1), (all[0].0.max(0.0) * 0.4 + margin * 5.0).clamp(0.0, 1.0))
}

const KINDS: [(&str, &[usize], f32); 7] =
    [("", &[0, 4, 7], 0.0), ("m", &[0, 3, 7], 0.0), ("7", &[0, 4, 7, 10], 0.035), ("m7", &[0, 3, 7, 10], 0.035), ("maj7", &[0, 4, 7, 11], 0.045), ("sus4", &[0, 5, 7], 0.05), ("dim", &[0, 3, 6], 0.05)];
const STATES: usize = 12 * KINDS.len() + 1;
const NONE: usize = STATES - 1;

fn chord_name(s: usize) -> String {
    if s == NONE { "N".into() } else { format!("{}{}", NAMES[s % 12], KINDS[s / 12].0) }
}

/// How well each chord explains what sounds between two beats.
fn fit(all: &[f32; 12], low: &[f32; 12], key: Key, loud: f32) -> [f32; STATES] {
    let mut out = [0f32; STATES];
    let len = all.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6);
    let deep = low.iter().fold(0f32, |a, b| a.max(*b)).max(1e-6);
    for (s, o) in out.iter_mut().enumerate().take(NONE) {
        let (root, (_, notes, cost)) = (s % 12, KINDS[s / 12]);
        let inside: f32 = notes.iter().enumerate().map(|(i, n)| all[(root + n) % 12] * if i == 0 { 1.05 } else { 1.0 }).sum();
        *o = inside / len / (notes.len() as f32).sqrt() - cost + 0.13 * low[root] / deep + 0.03 * low[(root + 7) % 12] / deep;
        if let Some(k) = key {
            // A nudge towards chords that belong to the key.
            let scale: [usize; 7] = if k < 12 { [0, 2, 4, 5, 7, 9, 11] } else { [0, 2, 3, 5, 7, 8, 10] };
            if notes.iter().all(|n| scale.contains(&((root + n + 12 - k % 12) % 12))) {
                *o += 0.025;
            }
        }
    }
    out[NONE] = if loud < 0.06 { 2.0 } else { 0.62 };
    out
}

pub fn chords(c: &Chroma, b: &Beats, key: Key) -> Vec<ChordSpan> {
    if b.beats.len() < 3 {
        return Vec::new();
    }
    let spans: Vec<(f64, f64)> = b.beats.windows(2).map(|w| (w[0], w[1])).collect();
    let heard: Vec<_> = spans.iter().map(|(s, e)| c.between(s + 0.03, e - 0.02)).collect();
    let mut level: Vec<f32> = heard.iter().map(|h| h.0.iter().sum()).collect();
    level.sort_by(f32::total_cmp);
    let usual = level[level.len() * 3 / 4].max(1e-6);
    let fits: Vec<[f32; STATES]> = heard.iter().map(|(a, l)| fit(a, l, key, a.iter().sum::<f32>() / usual)).collect();
    // The smoothest story: changes cost less where a bar begins.
    let mut score = fits[0];
    let mut from: Vec<[u8; STATES]> = Vec::with_capacity(fits.len());
    for (i, f) in fits.iter().enumerate().skip(1) {
        let place = (i + b.per_bar - b.first_down % b.per_bar) % b.per_bar;
        let cost = if place == 0 { 0.1 } else if b.per_bar == 4 && place == 2 { 0.2 } else { 0.32 };
        let top = (0..STATES).max_by(|x, y| score[*x].total_cmp(&score[*y])).unwrap_or(NONE);
        let mut next = [0f32; STATES];
        let mut back = [0u8; STATES];
        for s in 0..STATES {
            let (stay, move_) = (score[s], score[top] - cost);
            let (v, p) = if stay >= move_ { (stay, s) } else { (move_, top) };
            next[s] = v + f[s];
            back[s] = p as u8;
        }
        from.push(back);
        score = next;
    }
    let mut s = (0..STATES).max_by(|x, y| score[*x].total_cmp(&score[*y])).unwrap_or(NONE);
    let mut path = vec![s];
    for back in from.iter().rev() {
        s = back[s] as usize;
        path.push(s);
    }
    path.reverse();
    let mut out: Vec<ChordSpan> = Vec::new();
    let mut i = 0;
    while i < path.len() {
        let s = path[i];
        let mut j = i;
        let mut sum = [0f32; STATES];
        while j < path.len() && path[j] == s {
            sum.iter_mut().zip(&fits[j]).for_each(|(a, b)| *a += b);
            j += 1;
        }
        // Compared with the best chord on another root, or of the other mode.
        let family = |k: usize| if k == NONE { (99, 0) } else { (k % 12, usize::from(matches!(k / 12, 1 | 3 | 6))) };
        let rival = (0..STATES).filter(|k| family(*k) != family(s)).map(|k| sum[k]).fold(f32::MIN, f32::max);
        let margin = (sum[s] - rival) / (j - i) as f32;
        let sure = ((margin + 0.02) / 0.22).clamp(0.0, 1.0);
        out.push(ChordSpan { start: spans[i].0, end: spans[j - 1].1, name: chord_name(s), confidence: (sure * 100.0).round() / 100.0 });
        i = j;
    }
    out
}
