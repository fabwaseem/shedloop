// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The sample song: written and played by this file, so nobody else owns any
//! part of it, and its chords and beats are known exactly. Tests use the same
//! band at other tempos and in other keys.
use std::f32::consts::{PI, TAU};

use crate::core::{RATE, SR};

const R: f32 = RATE as f32;

/// Small and repeatable, so the song is the same on every computer.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 23) as f32 - 1.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Quality {
    Major,
    Minor,
    Seventh,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Chord {
    /// 0 is C.
    pub root: i32,
    pub quality: Quality,
}

const fn maj(root: i32) -> Chord {
    Chord { root, quality: Quality::Major }
}
const fn min(root: i32) -> Chord {
    Chord { root, quality: Quality::Minor }
}

#[derive(Clone, Copy, PartialEq)]
enum Feel {
    Sparse,
    Verse,
    Chorus,
    Solo,
    End,
}

pub struct Part {
    pub name: &'static str,
    feel: Feel,
    chords: Vec<Chord>,
}

pub struct Tune {
    pub bpm: f64,
    pub beats_per_bar: usize,
    /// Semitones added to everything.
    pub transpose: i32,
    pub parts: Vec<Part>,
}

pub struct Played {
    /// Voice, drums, bass, other: interleaved stereo.
    pub stems: [Vec<f32>; 4],
    /// Seconds, and whether a bar begins there.
    pub beats: Vec<(f64, bool)>,
    pub chords: Vec<(f64, f64, Chord)>,
    pub sections: Vec<(&'static str, f64)>,
}

impl Played {
    pub fn mix(&self) -> Vec<f32> {
        (0..self.stems[0].len()).map(|i| self.stems.iter().map(|s| s[i]).sum()).collect()
    }
}

/// "Lamp Left On", the song that ships with the app.
pub fn lamp_left_on() -> Tune {
    let (g, em, c, d, am) = (maj(7), min(4), maj(0), maj(2), min(9));
    let d7 = Chord { root: 2, quality: Quality::Seventh };
    let verse = vec![g, em, c, d, g, em, am, d7];
    let chorus = vec![c, d, g, em, c, d, g, g];
    let part = |name, feel, chords: &[Chord]| Part { name, feel, chords: chords.to_vec() };
    Tune {
        bpm: 96.0,
        beats_per_bar: 4,
        transpose: 0,
        parts: vec![
            part("Intro", Feel::Sparse, &[g, c, g, d]),
            part("Verse 1", Feel::Verse, &verse),
            part("Chorus 1", Feel::Chorus, &chorus),
            part("Verse 2", Feel::Verse, &verse),
            part("Chorus 2", Feel::Chorus, &chorus),
            part("Solo", Feel::Solo, &[em, c, g, d, em, c, am, d7]),
            part("Chorus 3", Feel::Chorus, &chorus),
            part("End", Feel::End, &[c, g]),
        ],
    }
}

/// A short song for tests.
pub fn test_tune(bpm: f64, beats_per_bar: usize, transpose: i32) -> Tune {
    let (g, em, c, d) = (maj(7), min(4), maj(0), maj(2));
    let part = |name, feel, chords: &[Chord]| Part { name, feel, chords: chords.to_vec() };
    Tune {
        bpm,
        beats_per_bar,
        transpose,
        parts: vec![part("A", Feel::Verse, &[g, em, c, d]), part("B", Feel::Chorus, &[c, d, g, em, c, d, g, g])],
    }
}

fn hz(midi: f32) -> f32 {
    440.0 * ((midi - 69.0) / 12.0).exp2()
}

/// Adds a mono sound to a stereo stem.
fn put(stem: &mut [f32], at: f64, sound: &[f32], pan: f32) {
    let (l, r) = ((1.0 - pan).min(1.0), (1.0 + pan).min(1.0));
    let first = (at.max(0.0) * SR) as usize * 2;
    let first = first.min(stem.len());
    for (f, s) in stem[first..].as_chunks_mut::<2>().0.iter_mut().zip(sound) {
        f[0] += s * l;
        f[1] += s * r;
    }
}

/// A plucked string: noise in a tuned, slowly darkening delay line.
fn string(rng: &mut Rng, midi: f32, secs: f32, bright: f32, level: f32) -> Vec<f32> {
    // The line itself adds one sample, its smoothing half of one.
    let period = R / hz(midi) - 1.5;
    let len = period as usize;
    let frac = period - len as f32;
    let mut line: Vec<f32> = (0..=len).map(|_| rng.next()).collect();
    // A softer pick for darker strings, and a notch where the pick touches.
    let mut lp = 0.0;
    for v in &mut line {
        lp += (*v - lp) * bright;
        *v = lp;
    }
    let pick = (len / 7).max(1);
    let plucked: Vec<f32> = (0..=len).map(|i| line[i] - 0.8 * line[(i + pick) % (len + 1)]).collect();
    line = plucked;
    let decay = 0.001f32.powf(1.0 / (hz(midi) * (secs * 1.6).max(0.4)));
    let n = (secs * R) as usize;
    let release = (R * 0.06) as usize;
    let mut out = Vec::with_capacity(n + release);
    let (mut i, mut prev, mut ap) = (0, 0.0, 0.0);
    let k = (1.0 - frac) / (1.0 + frac);
    for t in 0..n + release {
        let x = line[i];
        let y = (x * 0.5 + prev * 0.5) * decay;
        prev = x;
        let tuned = k * y + ap;
        ap = y - k * tuned;
        line[i] = tuned;
        i = (i + 1) % (len + 1);
        let e = if t < n { 1.0 } else { 1.0 - (t - n) as f32 / release as f32 };
        out.push(x * level * e);
    }
    out
}

/// Two-pole resonator, used for the body of drums and for vowels.
struct Peak {
    a1: f32,
    a2: f32,
    g: f32,
    y1: f32,
    y2: f32,
}

impl Peak {
    fn new(f: f32, bw: f32) -> Self {
        let r = (-PI * bw / R).exp();
        Self { a1: 2.0 * r * (TAU * f / R).cos(), a2: -r * r, g: (1.0 - r * r) * 0.5, y1: 0.0, y2: 0.0 }
    }
    fn tune(&mut self, f: f32, bw: f32) {
        let r = (-PI * bw / R).exp();
        self.a1 = 2.0 * r * (TAU * f / R).cos();
        self.a2 = -r * r;
        self.g = (1.0 - r * r) * 0.5;
    }
    fn go(&mut self, x: f32) -> f32 {
        let y = self.g * x + self.a1 * self.y1 + self.a2 * self.y2;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

fn kick(level: f32) -> Vec<f32> {
    let mut p = 0.0;
    (0..(R * 0.38) as usize)
        .map(|i| {
            let t = i as f32 / R;
            p += (47.0 + 95.0 * (-t * 32.0).exp() + 260.0 * (-t * 260.0).exp()) / R;
            ((p * TAU).sin() * 1.6 * (-t * 9.5).exp()).tanh() * level * (t * 3000.0).min(1.0)
        })
        .collect()
}

fn snare(rng: &mut Rng, level: f32) -> Vec<f32> {
    let (mut a, mut b, mut wire, mut low) = (Peak::new(188.0, 9.0), Peak::new(331.0, 16.0), Peak::new(4200.0, 5200.0), 0.0);
    (0..(R * 0.28) as usize)
        .map(|i| {
            let t = i as f32 / R;
            let hit = if i < 90 { rng.next() } else { 0.0 };
            let n = rng.next();
            low += (n - low) * 0.25;
            let shell = (a.go(hit) * 26.0 + b.go(hit) * 15.0) * (-t * 14.0).exp();
            let wires = (wire.go(n) * 2.2 + (n - low) * 0.28) * (-t * 17.0).exp();
            (shell + wires * 0.75).tanh() * level * 0.8
        })
        .collect()
}

fn hat(rng: &mut Rng, open: bool, level: f32) -> Vec<f32> {
    let decay = if open { 9.0 } else { 62.0 };
    let (mut lp, mut lp2) = (0.0, 0.0);
    (0..(R * if open { 0.42 } else { 0.09 }) as usize)
        .map(|i| {
            let t = i as f32 / R;
            let metal: f32 = [3187.0f32, 4523.0, 5411.0, 6733.0, 8221.0].iter().map(|f| if (t * f).fract() < 0.5 { 0.2 } else { -0.2 }).sum();
            let x = rng.next() * 0.7 + metal * 0.5;
            lp += (x - lp) * 0.62;
            lp2 += (x - lp - lp2) * 0.8;
            (x - lp) * (-t * decay).exp() * level + lp2 * 0.05 * (-t * decay).exp() * level
        })
        .collect()
}

fn crash(rng: &mut Rng, level: f32) -> Vec<f32> {
    let mut lp = 0.0;
    (0..(R * 1.9) as usize)
        .map(|i| {
            let t = i as f32 / R;
            let metal: f32 = [2411.0f32, 3119.0, 3907.0, 5303.0, 6121.0, 7919.0].iter().map(|f| (t * f * TAU).sin() * 0.14).sum();
            let x = rng.next() + metal;
            lp += (x - lp) * 0.38;
            (x - lp) * (-t * 2.7).exp() * level * (t * 900.0).min(1.0)
        })
        .collect()
}

fn bass(midi: f32, secs: f32, level: f32) -> Vec<f32> {
    let f = hz(midi);
    let mut lp = 0.0;
    (0..((secs + 0.05) * R) as usize)
        .map(|i| {
            let t = i as f32 / R;
            let p = TAU * f * t;
            let v = p.sin() + 0.55 * (2.0 * p).sin() * (-t * 2.4).exp() + 0.34 * (3.0 * p).sin() * (-t * 4.5).exp() + 0.2 * (4.0 * p + 0.6).sin() * (-t * 7.0).exp()
                + 0.12 * (5.0 * p).sin() * (-t * 10.0).exp();
            let e = (t * 220.0).min(1.0) * (-t * 0.9).exp() * ((secs + 0.05 - t) * 22.0).clamp(0.0, 1.0);
            let x = (v * 1.15 * e).tanh();
            lp += (x - lp) * 0.35;
            lp * level
        })
        .collect()
}

/// A wordless voice: a glottal buzz through moving vowel resonances.
fn sing(rng: &mut Rng, notes: &[(f64, f64, f32)], total: usize) -> Vec<f32> {
    const VOWELS: [[f32; 4]; 4] = [[720.0, 1180.0, 2600.0, 3300.0], [430.0, 860.0, 2500.0, 3250.0], [560.0, 1780.0, 2620.0, 3400.0], [640.0, 1040.0, 2700.0, 3350.0]];
    let mut out = vec![0f32; total];
    let mut f = [Peak::new(700.0, 90.0), Peak::new(1100.0, 110.0), Peak::new(2600.0, 150.0), Peak::new(3300.0, 210.0)];
    let (mut phase, mut pitch, mut breath, mut tilt) = (0f32, 0f32, 0f32, 0f32);
    let mut shape = VOWELS[0];
    for (i, &(at, len, midi)) in notes.iter().enumerate() {
        let vowel = VOWELS[(i * 7 + i / 3) % 4];
        let first = (at * SR) as usize;
        let n = (len * SR) as usize;
        let joined = i > 0 && at - (notes[i - 1].0 + notes[i - 1].1) < 0.03;
        if !joined {
            pitch = midi - 1.2;
        }
        for j in 0..n.min(total.saturating_sub(first)) {
            let t = j as f32 / R;
            pitch += (midi - pitch) * 0.0011;
            let vib = 0.22 * ((t - 0.22) * 2.4).clamp(0.0, 1.0) * (TAU * 5.4 * t).sin() + 0.03 * (TAU * 1.7 * t).sin();
            let hz = hz(pitch + vib);
            phase += hz / R;
            if phase >= 1.0 {
                phase -= 1.0;
            }
            // Rosenberg pulse, differentiated by the lip radiation term below.
            let g = if phase < 0.42 { 0.5 - 0.5 * (PI * phase / 0.42).cos() } else if phase < 0.6 { (PI * 0.5 * (phase - 0.42) / 0.18).cos() } else { 0.0 };
            let d = g - tilt;
            tilt = g;
            breath += (rng.next() - breath) * 0.5;
            let src = d * 9.0 + breath * 0.014;
            for (s, v) in shape.iter_mut().zip(vowel) {
                *s += (v - *s) * 0.0007;
            }
            let mut y = 0.0;
            for (k, (p, w)) in f.iter_mut().zip([1.0, 0.72, 0.42, 0.26]).enumerate() {
                if j % 32 == 0 {
                    p.tune(shape[k].max(hz * 1.02), [85.0, 105.0, 150.0, 210.0][k]);
                }
                y += p.go(src) * w;
            }
            let e = if joined { 1.0 } else { (t / 0.045).min(1.0) } * ((n - j) as f32 / R / 0.07).min(1.0);
            out[first + j] += y * e * (0.82 + 0.18 * (t * 2.2).min(1.0));
        }
    }
    out
}

/// A small room.
fn room(x: &mut [f32], wet: f32) {
    let combs = [(1116usize, 1139usize), (1188, 1211), (1277, 1300), (1356, 1379), (1422, 1445), (1491, 1514)];
    let n = x.len() / 2;
    let mut add = vec![0f32; x.len()];
    for (cl, cr) in combs {
        for (c, len) in [(0, cl), (1, cr)] {
            let (mut line, mut i, mut damp) = (vec![0f32; len], 0, 0f32);
            for t in 0..n {
                let y = line[i];
                damp += (y - damp) * 0.6;
                line[i] = (x[t * 2] + x[t * 2 + 1]) * 0.04 + damp * 0.76;
                i = (i + 1) % len;
                add[t * 2 + c] += y;
            }
        }
    }
    for c in 0..2 {
        for len in [556usize, 441, 341] {
            let (mut line, mut i) = (vec![0f32; len + c * 23], 0);
            for t in 0..n {
                let d = line[i];
                let v = add[t * 2 + c] + d * 0.5;
                line[i] = v;
                add[t * 2 + c] = d - v * 0.5;
                i = (i + 1) % (len + c * 23);
            }
        }
    }
    for (a, b) in x.iter_mut().zip(&add) {
        *a += b * wet;
    }
}

/// Guitar amp: gentle drive, then a speaker that rolls off the top.
fn amp(x: &mut [f32], drive: f32) {
    let mut lp = [[0f32; 2]; 2];
    let mut hp = [0f32; 2];
    for f in x.as_chunks_mut::<2>().0 {
        for c in 0..2 {
            hp[c] += (f[c] - hp[c]) * 0.012;
            let v = ((f[c] - hp[c]) * drive + 0.08).tanh() - 0.0798;
            lp[c][0] += (v - lp[c][0]) * 0.46;
            lp[c][1] += (lp[c][0] - lp[c][1]) * 0.6;
            f[c] = lp[c][1] / drive.sqrt();
        }
    }
}

pub fn play(tune: &Tune) -> Played {
    let mut rng = Rng(0x5EED_1007);
    let beat = 60.0 / tune.bpm;
    let bpb = tune.beats_per_bar;
    let bar = beat * bpb as f64;
    let bars: usize = tune.parts.iter().map(|p| p.chords.len()).sum();
    let start = 0.35;
    let total = ((start + bar * bars as f64 + 2.2) * SR) as usize;
    let blank = || vec![0f32; total * 2];
    let (mut drums, mut low, mut left_right, mut lead) = (blank(), blank(), blank(), blank());
    let mut melody: Vec<(f64, f64, f32)> = Vec::new();
    let (mut beats, mut chords, mut sections) = (Vec::new(), Vec::new(), Vec::new());
    let tr = tune.transpose;
    let mut b = 0usize;
    for part in &tune.parts {
        sections.push((part.name, start + b as f64 * bar));
        let count = part.chords.len();
        for (i, chord) in part.chords.iter().enumerate() {
            let t0 = start + b as f64 * bar;
            let root = (chord.root + tr).rem_euclid(12);
            chords.push((t0, t0 + bar, Chord { root, quality: chord.quality }));
            let ending = part.feel == Feel::End && i + 1 == count;
            for q in 0..bpb {
                beats.push((t0 + q as f64 * beat, q == 0));
            }
            // Drums.
            let full = matches!(part.feel, Feel::Verse | Feel::Chorus | Feel::Solo);
            if i == 0 && matches!(part.feel, Feel::Chorus | Feel::Solo | Feel::End) || ending {
                put(&mut drums, t0, &crash(&mut rng, 0.2), -0.25);
            }
            for e in 0..if ending { 1 } else { bpb * 2 } {
                let late = f64::from(rng.next()) * 0.003;
                let t = t0 + e as f64 * beat / 2.0 + late;
                let q = e / 2;
                let on = e % 2 == 0;
                let back = if bpb == 3 { q == 2 && on } else { q % 2 == 1 && on };
                if full || ending || (part.feel == Feel::Sparse && i >= 2) || part.feel == Feel::End {
                    if (on && q == 0) || (bpb == 4 && e == 5) || (bpb == 4 && part.feel == Feel::Chorus && e == 4) {
                        put(&mut drums, t, &kick(0.62), 0.0);
                    }
                    if back {
                        put(&mut drums, t, &snare(&mut rng, 0.42), 0.05);
                    }
                }
                let open = part.feel == Feel::Chorus && e == bpb * 2 - 1;
                let accent = if on { 0.17 } else { 0.1 };
                let hit = accent * (1.0 + 0.12 * rng.next());
                put(&mut drums, t, &hat(&mut rng, open, hit), 0.35);
                // A fill into the next part.
                if full && i + 1 == count && e >= bpb * 2 - 2 {
                    put(&mut drums, t + beat / 4.0, &snare(&mut rng, 0.2 + 0.06 * (e % 2) as f32), 0.05);
                }
            }
            // Bass.
            let broot = 28 + (root + 8).rem_euclid(12); // E1 to D#2
            let fifth = if broot + 7 > 43 { broot - 5 } else { broot + 7 };
            if ending {
                put(&mut low, t0, &bass(broot as f32, 2.4, 0.3), 0.0);
            } else if part.feel == Feel::Sparse && i < 2 {
                put(&mut low, t0, &bass(broot as f32, bar as f32 * 0.92, 0.27), 0.0);
            } else {
                for e in 0..bpb * 2 {
                    let play = match part.feel {
                        Feel::Chorus => true,
                        _ => matches!(e, 0 | 3 | 4 | 6) && e < bpb * 2,
                    };
                    if !play {
                        continue;
                    }
                    let note = if e == bpb * 2 - 1 || (e == bpb * 2 - 2 && part.feel != Feel::Chorus) { fifth } else { broot };
                    let long = if part.feel == Feel::Chorus { 0.44 } else { 0.62 };
                    let t = t0 + e as f64 * beat / 2.0 + f64::from(rng.next()) * 0.003;
                    put(&mut low, t, &bass(note as f32, (beat * long) as f32, 0.28 + 0.02 * rng.next()), 0.0);
                }
            }
            // Two guitars, one each side.
            let third = if chord.quality == Quality::Minor { 3 } else { 4 };
            let mut tones = [0, 7, 12, 12 + third, 19];
            if chord.quality == Quality::Seventh {
                tones[2] = 10;
            }
            let base = 40 + (root + 8).rem_euclid(12);
            let strum = |out: &mut [f32], rng: &mut Rng, t: f64, secs: f32, down: bool, level: f32, pan: f32| {
                let mut order: Vec<i32> = tones.iter().map(|n| base + n).collect();
                if !down {
                    order.reverse();
                    order.truncate(3);
                }
                for (k, n) in order.iter().enumerate() {
                    let v = level * (1.0 + 0.1 * rng.next());
                    let s = string(rng, *n as f32, secs, 0.5, v);
                    put(out, t + k as f64 * 0.011, &s, pan);
                }
            };
            if ending {
                strum(&mut left_right, &mut rng, t0, 2.4, true, 0.12, -0.55);
                strum(&mut left_right, &mut rng, t0 + 0.02, 2.4, true, 0.12, 0.55);
            } else {
                // Left: picked eighths in verses, strums elsewhere. Right: sustained.
                match part.feel {
                    Feel::Verse | Feel::Sparse => {
                        for e in 0..bpb * 2 {
                            let n = base + tones[[0, 2, 3, 4, 2, 3, 4, 3][e % 8]];
                            let v = 0.17 * (1.0 + 0.12 * rng.next());
                            let s = string(&mut rng, n as f32, beat as f32 * 0.95, 0.42, v);
                            put(&mut left_right, t0 + e as f64 * beat / 2.0 + f64::from(rng.next()) * 0.003, &s, -0.5);
                        }
                        if part.feel == Feel::Verse {
                            strum(&mut left_right, &mut rng, t0, bar as f32 * 0.9, true, 0.07, 0.6);
                        }
                    }
                    _ => {
                        for e in 0..bpb * 2 {
                            if matches!(e, 0 | 2 | 3 | 5 | 6 | 7) {
                                let t = t0 + e as f64 * beat / 2.0 + f64::from(rng.next()) * 0.004;
                                strum(&mut left_right, &mut rng, t, beat as f32 * 0.55, e % 2 == 0, 0.1, -0.6);
                            }
                        }
                        strum(&mut left_right, &mut rng, t0 + 0.004, bar as f32 * 0.5, true, 0.1, 0.6);
                        strum(&mut left_right, &mut rng, t0 + bar / 2.0, bar as f32 * 0.5, true, 0.09, 0.6);
                    }
                }
            }
            // Melody: chord tones on the strong beats, steps between them.
            let deg = |n: usize| {
                let r = 55 + (root + 5).rem_euclid(12);
                (r + [0, third, 7, 12][n % 4]) as f32
            };
            let s = beat;
            let line: Vec<(f64, f64, f32)> = match part.feel {
                Feel::Verse if i % 4 == 3 => vec![(0.0, 2.6, deg(1))],
                Feel::Verse => vec![(0.5, 0.5, deg(1)), (1.0, 0.94, deg(2)), (2.0, 0.5, deg(1)), (2.5, 1.2, deg(0))],
                Feel::Chorus if i % 4 == 3 => vec![(0.0, 1.4, deg(2)), (1.5, 1.6, deg(1))],
                Feel::Chorus => vec![(0.0, 1.45, deg(2)), (1.5, 0.5, deg(3)), (2.0, 1.0, deg(2)), (3.0, 0.9, deg(1))],
                Feel::End if ending => vec![(0.0, 3.0, deg(1))],
                _ => vec![],
            };
            melody.extend(line.iter().filter(|n| n.0 + n.1 <= bpb as f64 + 0.01 || ending).map(|(a, l, n)| (t0 + a * s, l * s, *n)));
            if part.feel == Feel::Solo {
                for e in 0..bpb * 2 {
                    if (e + i) % 4 != 3 {
                        let n = deg([2, 3, 1, 2, 3, 2, 1, 0][(e + i * 3) % 8]) + 12.0;
                        put(&mut lead, t0 + e as f64 * beat / 2.0, &string(&mut rng, n, beat as f32 * 0.8, 0.8, 0.26), 0.12);
                    }
                }
            }
            b += 1;
        }
    }
    amp(&mut left_right, 1.5);
    amp(&mut lead, 5.0);
    for (a, b) in left_right.iter_mut().zip(&lead) {
        *a = *a * 0.95 + *b * 0.62;
    }
    room(&mut left_right, 0.12);
    room(&mut drums, 0.1);
    let mut voice = blank();
    let sung = sing(&mut rng, &melody, total);
    for (f, s) in voice.as_chunks_mut::<2>().0.iter_mut().zip(&sung) {
        *f = [s * 0.5; 2];
    }
    room(&mut voice, 0.3);
    let mut stems = [voice, drums, low, left_right];
    // Balance by loudness while playing, then set the peak of the whole mix.
    for (s, want) in stems.iter_mut().zip([0.085, 0.085, 0.1, 0.075]) {
        let (sum, n) = s.as_chunks::<441>().0.iter().map(|c| c.iter().map(|x| x * x).sum::<f32>() / 441.0).filter(|e| *e > 1e-6).fold((0f32, 0f32), |a, e| (a.0 + e, a.1 + 1.0));
        let k = want / (sum / n.max(1.0)).sqrt().max(1e-6);
        s.iter_mut().for_each(|x| *x *= k);
    }
    let peak = (0..total * 2).map(|i| stems.iter().map(|s| s[i]).sum::<f32>().abs()).fold(0f32, f32::max);
    let k = 0.89 / peak;
    stems.iter_mut().flatten().for_each(|x| *x *= k);
    Played { stems, beats, chords, sections }
}
