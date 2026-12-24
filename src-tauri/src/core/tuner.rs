// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Finds the pitch of one note, for the tuner and for the melody guide.

/// What was heard: frequency, and 0 to 1 for how clearly pitched it was.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Heard {
    pub hz: f64,
    pub clarity: f64,
}

/// The YIN method (de Cheveigné and Kawahara, 2002), with the period measured
/// over several cycles so high notes are as exact as low ones.
pub fn pitch(x: &[f32], rate: f64, low: f64, high: f64, work: &mut Vec<f32>) -> Option<Heard> {
    let longest = (rate / low).ceil() as usize + 2;
    let shortest = ((rate / high).floor() as usize).max(2);
    if x.len() < longest * 2 {
        return None;
    }
    let w = x.len() - longest;
    let energy = x[..w].iter().map(|v| v * v).sum::<f32>() / w as f32;
    if energy < 1e-7 {
        return None;
    }
    work.clear();
    work.resize(longest + 1, 1.0);
    let mut sum = 0f32;
    for lag in 1..=longest.min(x.len() - w) {
        let mut d = 0f32;
        // Eight sums side by side, which the compiler turns into wide instructions.
        let mut acc = [0f32; 8];
        let (a, b) = (x[..w].as_chunks::<8>(), x[lag..lag + w].as_chunks::<8>());
        for (p, q) in a.0.iter().zip(b.0) {
            for i in 0..8 {
                let e = p[i] - q[i];
                acc[i] += e * e;
            }
        }
        for (p, q) in a.1.iter().zip(b.1) {
            d += (p - q) * (p - q);
        }
        d += acc.iter().sum::<f32>();
        sum += d;
        work[lag] = if sum > 0.0 { d * lag as f32 / sum } else { 1.0 };
    }
    // The first dip that is deep enough, or else the deepest.
    let mut best = None;
    let mut lag = shortest;
    while lag < longest {
        if work[lag] < 0.12 {
            while lag + 1 < longest && work[lag + 1] < work[lag] {
                lag += 1;
            }
            best = Some(lag);
            break;
        }
        lag += 1;
    }
    let best = best.or_else(|| (shortest..longest).min_by(|a, b| work[*a].total_cmp(&work[*b])))?;
    let dip = |i: usize| -> f64 {
        if i < 1 || i + 1 > longest {
            return i as f64;
        }
        let (a, b, c) = (f64::from(work[i - 1]), f64::from(work[i]), f64::from(work[i + 1]));
        let k = a - 2.0 * b + c;
        if k.abs() < 1e-12 { i as f64 } else { i as f64 + (0.5 * (a - c) / k).clamp(-1.0, 1.0) }
    };
    let clarity = 1.0 - f64::from(work[best]).clamp(0.0, 1.0);
    let mut period = dip(best);
    let mut cycles = 2;
    while period * f64::from(cycles) + 3.0 < longest as f64 {
        let at = (period * f64::from(cycles)).round() as usize;
        let reach = ((period * 0.2) as usize).clamp(1, 4);
        let Some(i) = (at - reach..=(at + reach).min(longest - 1)).min_by(|a, b| work[*a].total_cmp(&work[*b])) else { break };
        if work[i] > 0.3 {
            break;
        }
        period = dip(i) / f64::from(cycles);
        cycles += 1;
    }
    Some(Heard { hz: rate / period, clarity })
}

pub fn to_midi(hz: f64, a4: f64) -> f64 {
    69.0 + 12.0 * (hz / a4).log2()
}

/// Smooths readings so the needle settles, but follows a new string at once.
#[derive(Default)]
pub struct Needle {
    recent: Vec<f64>,
    quiet: u32,
}

impl Needle {
    pub fn add(&mut self, heard: Option<Heard>, a4: f64) -> Option<(f64, f64)> {
        match heard.filter(|h| h.clarity > 0.8) {
            Some(h) => {
                let m = to_midi(h.hz, a4);
                if self.recent.last().is_some_and(|l| (l - m).abs() > 0.6) {
                    self.recent.clear();
                }
                self.recent.push(m);
                if self.recent.len() > 5 {
                    self.recent.remove(0);
                }
                self.quiet = 0;
            }
            None => {
                self.quiet += 1;
                if self.quiet > 8 {
                    self.recent.clear();
                }
            }
        }
        let mut v = self.recent.clone();
        v.sort_by(f64::total_cmp);
        let m = *v.get(v.len() / 2)?;
        Some((m, a4 * ((m - 69.0) / 12.0).exp2()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn string(hz: f64, n: usize) -> Vec<f32> {
        (0..n)
            .map(|i| {
                let p = std::f64::consts::TAU * hz * i as f64 / 44_100.0;
                (0.3 * p.sin() + 0.35 * (2.0 * p + 0.4).sin() + 0.2 * (3.0 * p).sin() + 0.1 * (5.0 * p).sin()) as f32
            })
            .collect()
    }

    #[test]
    fn reads_every_open_string_to_a_cent() {
        let mut w = Vec::new();
        // Bass B0 up to a violin's E5 and beyond, some of them out of tune.
        for hz in [30.87, 41.2, 55.0, 73.42, 82.41, 110.6, 146.83, 196.0, 246.94, 329.63, 440.0, 659.26, 987.77, 1318.5] {
            let h = pitch(&string(hz, 4096), 44_100.0, 27.0, 1500.0, &mut w).unwrap();
            let cents = 1200.0 * (h.hz / hz).log2();
            assert!(cents.abs() < 1.0, "{hz}: {cents:.2} cents");
            assert!(h.clarity > 0.9);
        }
    }

    #[test]
    fn noise_and_silence_are_not_notes() {
        let mut w = Vec::new();
        assert!(pitch(&vec![0.0; 4096], 44_100.0, 27.0, 1500.0, &mut w).is_none());
        let mut s = 1u32;
        let noise: Vec<f32> = (0..4096)
            .map(|_| {
                s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (s >> 16) as f32 / 65536.0 - 0.5
            })
            .collect();
        let h = pitch(&noise, 44_100.0, 27.0, 1500.0, &mut w);
        assert!(Needle::default().add(h, 440.0).is_none());
    }

    #[test]
    fn the_needle_follows_a_new_string_at_once() {
        let mut n = Needle::default();
        let h = |hz| Some(Heard { hz, clarity: 0.95 });
        for _ in 0..5 {
            n.add(h(110.0), 440.0);
        }
        let (m, _) = n.add(h(146.83), 440.0).unwrap();
        assert!((m - 50.0).abs() < 0.01, "{m}");
        for _ in 0..9 {
            n.add(None, 440.0);
        }
        assert!(n.add(None, 440.0).is_none());
    }
}
