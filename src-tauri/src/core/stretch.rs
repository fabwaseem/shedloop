// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Independent speed and pitch, built on Signalsmith Stretch.
use std::ffi::c_int;

#[repr(C)]
struct Raw {
    _private: [u8; 0],
}

unsafe extern "C" {
    fn sl_new(channels: c_int, block: c_int, interval: c_int) -> *mut Raw;
    fn sl_free(s: *mut Raw);
    fn sl_reset(s: *mut Raw);
    fn sl_input_latency(s: *const Raw) -> c_int;
    fn sl_output_latency(s: *const Raw) -> c_int;
    fn sl_seek(s: *mut Raw, input: *const *const f32, n: c_int, rate: f64);
    fn sl_process(s: *mut Raw, input: *const *const f32, n: c_int, out: *const *mut f32, m: c_int);
}

/// Left and right, kept apart because the stretcher wants them that way.
pub type Planar = [Vec<f32>; 2];

/// Changes speed and pitch, each on its own.
///
/// The library can move pitch by itself, but puts single notes up to 22 cents
/// off. So it only stretches time here, by speed divided by pitch, and an
/// interpolator then reads the result faster or slower. That is exact.
///
/// A single stretch to a third of the speed or less thins out held notes. Below
/// that, a first stage always halves the speed and the second does the rest.
pub struct Stretch {
    main: Engine,
    /// Halves the speed ahead of `deep`; both only run when `slow`.
    halver: Option<(Engine, Engine)>,
    slow: bool,
    /// How much faster the stretched sound is read: 1 leaves the pitch alone.
    ratio: f64,
    sinc: Vec<f32>,
    half: usize,
    /// Input that waits until at least one stretched sample is due.
    waiting: Planar,
    mid: Planar,
    /// Where the next output sample sits in `mid`.
    at: f64,
    /// In song samples.
    pub input_latency: usize,
    /// In output samples. Changes with the pitch.
    pub output_latency: usize,
    /// Song samples of history to hand to `seek`.
    pub history: usize,
}

struct Engine {
    raw: *mut Raw,
    input_latency: usize,
    output_latency: usize,
    history: usize,
}

// SAFETY: the object holds no thread-bound state and is only used through &mut.
unsafe impl Send for Engine {}

impl Engine {
    fn new(block: usize, interval: usize) -> Self {
        // SAFETY: returns a valid object that this struct owns until drop.
        unsafe {
            let raw = sl_new(2, block as c_int, interval as c_int);
            Self {
                raw,
                input_latency: sl_input_latency(raw) as usize,
                output_latency: sl_output_latency(raw) as usize,
                history: block + interval,
            }
        }
    }

    fn reset(&mut self) {
        // SAFETY: `raw` is valid for the life of self.
        unsafe { sl_reset(self.raw) }
    }

    fn seek(&mut self, input: [&[f32]; 2], rate: f64) {
        let n = input[0].len().min(input[1].len());
        let p = [input[0].as_ptr(), input[1].as_ptr()];
        // SAFETY: both channels hold `n` samples and outlive the call.
        unsafe { sl_seek(self.raw, p.as_ptr(), n as c_int, rate) }
    }

    fn process(&mut self, input: [&[f32]; 2], output: &mut Planar) {
        let n = input[0].len().min(input[1].len());
        let m = output[0].len().min(output[1].len());
        let i = [input[0].as_ptr(), input[1].as_ptr()];
        let o = [output[0].as_mut_ptr(), output[1].as_mut_ptr()];
        // SAFETY: the channels hold `n` and `m` samples and outlive the call.
        unsafe { sl_process(self.raw, i.as_ptr(), n as c_int, o.as_ptr(), m as c_int) }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        // SAFETY: created by sl_new and freed once.
        unsafe { sl_free(self.raw) }
    }
}

/// Steps between two samples in the interpolation table.
const FINE: usize = 512;

impl Stretch {
    pub fn new(block: usize, interval: usize, deep: Option<(usize, usize)>) -> Self {
        let mut s = Self {
            main: Engine::new(block, interval),
            halver: deep.map(|(b, i)| (Engine::new(block, interval), Engine::new(b, i))),
            slow: false,
            ratio: 1.0,
            sinc: Vec::new(),
            half: 0,
            waiting: Planar::default(),
            mid: Planar::default(),
            at: 0.0,
            input_latency: 0,
            output_latency: 0,
            history: 0,
        };
        s.measure();
        s
    }

    fn is_slow(&self, ratio: f64, speed: f64) -> bool {
        self.halver.is_some() && speed / ratio < 0.33
    }

    /// Whether these settings need a fresh start through `set`, `reset` and `seek`.
    pub fn must_restart(&self, semitones: f32, speed: f64) -> bool {
        let ratio = (f64::from(semitones) / 12.0).exp2();
        ratio != self.ratio || self.is_slow(ratio, speed) != self.slow
    }

    fn measure(&mut self) {
        let late = match (&self.halver, self.slow) {
            (Some((a, b)), true) => {
                self.input_latency = a.input_latency + (a.output_latency + b.input_latency) / 2;
                self.history = a.history + (a.output_latency + b.history).div_ceil(2);
                b.output_latency
            }
            _ => {
                self.input_latency = self.main.input_latency;
                self.history = self.main.history;
                self.main.output_latency
            }
        };
        self.output_latency = ((late + self.half) as f64 / self.ratio).round() as usize;
    }

    /// Call `reset` and `seek` afterwards.
    pub fn set(&mut self, semitones: f32, speed: f64) {
        let ratio = (f64::from(semitones) / 12.0).exp2();
        self.slow = self.is_slow(ratio, speed);
        if ratio == self.ratio {
            self.measure();
            return;
        }
        self.ratio = ratio;
        if ratio == 1.0 {
            self.half = 0;
            self.sinc.clear();
        } else {
            // Reading faster folds high tones back down, so they are removed first.
            let cut = 0.95 / ratio.max(1.0);
            self.half = (20.0 * ratio.max(1.0)).ceil() as usize;
            let half = self.half as f64;
            self.sinc = (0..=self.half * FINE + 1)
                .map(|i| {
                    let x = i as f64 / FINE as f64;
                    let w = (x / half).min(1.0);
                    let t = std::f64::consts::PI * w;
                    let window = 0.42 + 0.5 * t.cos() + 0.08 * (2.0 * t).cos();
                    let a = std::f64::consts::PI * x * cut;
                    ((if a < 1e-9 { 1.0 } else { a.sin() / a }) * window * cut) as f32
                })
                .collect();
        }
        self.measure();
    }

    pub fn reset(&mut self) {
        self.main.reset();
        if let Some((a, b)) = &mut self.halver {
            a.reset();
            b.reset();
        }
        self.waiting.iter_mut().for_each(Vec::clear);
        for c in &mut self.mid {
            c.clear();
            c.resize(self.half, 0.0);
        }
        self.at = 0.0;
    }

    /// Takes `history` samples: the sound just before the next `process`.
    pub fn seek(&mut self, input: &Planar, speed: f64) {
        let rate = speed / self.ratio;
        if let (Some((a, b)), true) = (&mut self.halver, self.slow) {
            let cut = a.history.min(input[0].len());
            a.seek([&input[0][..cut], &input[1][..cut]], 0.5);
            let n = (input[0].len() - cut) * 2;
            let mut half: Planar = [vec![0.0; n], vec![0.0; n]];
            a.process([&input[0][cut..], &input[1][cut..]], &mut half);
            let skip = a.output_latency.min(n);
            b.seek([&half[0][skip..], &half[1][skip..]], rate * 2.0);
        } else {
            self.main.seek([&input[0], &input[1]], rate);
        }
    }

    pub fn process(&mut self, input: &Planar, output: &mut Planar) {
        if self.half == 0 {
            self.stretch(input, output);
            return;
        }
        let m = output[0].len();
        if m == 0 {
            for (w, i) in self.waiting.iter_mut().zip(input) {
                w.extend_from_slice(i);
            }
            return;
        }
        // Stretched samples up to `half` past the last place that is read. `mid`
        // starts `half` samples before the place where `at` is zero.
        let need = (self.at + (m - 1) as f64 * self.ratio) as usize + 2 * self.half + 2;
        let have = self.mid[0].len();
        for (w, i) in self.waiting.iter_mut().zip(input) {
            w.extend_from_slice(i);
        }
        if need > have {
            let mut fresh: Planar = [vec![0.0; need - have], vec![0.0; need - have]];
            let waiting = std::mem::take(&mut self.waiting);
            self.stretch(&waiting, &mut fresh);
            self.waiting = waiting;
            self.waiting.iter_mut().for_each(Vec::clear);
            for (m, f) in self.mid.iter_mut().zip(&fresh) {
                m.extend_from_slice(f);
            }
        }
        for j in 0..m {
            let p = self.at + j as f64 * self.ratio;
            let i = p as usize;
            let frac = (p - i as f64) as f32;
            // Samples i+1-half ..= i+half around the place, shifted by `half`.
            let first = i + 1;
            let (mut l, mut r) = (0f32, 0f32);
            let (a, b) = (&self.mid[0][first..first + 2 * self.half], &self.mid[1][first..first + 2 * self.half]);
            for (k, (x, y)) in a.iter().zip(b).enumerate() {
                let d = (k as f32 + 1.0 - self.half as f32 - frac).abs() * FINE as f32;
                let t = d as usize;
                let f = d - t as f32;
                let w = self.sinc[t] + (self.sinc[t + 1] - self.sinc[t]) * f;
                l += x * w;
                r += y * w;
            }
            output[0][j] = l;
            output[1][j] = r;
        }
        self.at += m as f64 * self.ratio;
        let done = self.at as usize;
        for c in &mut self.mid {
            c.drain(..done.min(c.len()));
        }
        self.at -= done as f64;
    }

    fn stretch(&mut self, input: &Planar, output: &mut Planar) {
        if let (Some((a, b)), true) = (&mut self.halver, self.slow) {
            let n = input[0].len() * 2;
            let mut half: Planar = [vec![0.0; n], vec![0.0; n]];
            a.process([&input[0], &input[1]], &mut half);
            b.process([&half[0], &half[1]], output);
        } else {
            self.main.process([&input[0], &input[1]], output);
        }
    }
}
