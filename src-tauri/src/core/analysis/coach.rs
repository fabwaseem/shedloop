// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! What the practice coach knows about a part: where it is hard and why, which
//! passages repeat, and how close a player's own sound came to it.
use serde::{Deserialize, Serialize};

use super::beats::{self, FPS};
use super::harmony::{Chroma, like};
use crate::core::SR;

/// Slices of a bar that are compared with each other.
const SLOTS: usize = 8;
const GRID: usize = 16;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Passage {
    pub start: f64,
    pub end: f64,
    /// 0 to 1, for this song's own speed.
    pub load: f32,
    /// What makes it harder than the rest: "fast", "changes", "offbeat" or "leaps".
    pub why: Option<String>,
    /// The part hardly plays here.
    pub rest: bool,
    /// Index of the earlier passage that this one repeats.
    pub same_as: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Voice,
    Drums,
    Bass,
    Other,
    /// The whole song, when it has not been separated.
    Mix,
}

/// A stem, measured once and then compared with any number of attempts.
pub struct Reference {
    pub part: Part,
    onsets: Vec<f64>,
    low: Vec<f64>,
    chroma: Chroma,
    /// Loudness, 100 values a second.
    level: Vec<f32>,
    loud: f32,
}

fn levels(x: &[f32]) -> Vec<f32> {
    x.chunks((SR / FPS) as usize).map(|c| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt()).collect()
}

/// The level that the louder half of the sounding moments reach.
fn loudness(level: &[f32]) -> f32 {
    let mut v: Vec<f32> = level.iter().copied().filter(|v| *v > 1e-3).collect();
    v.sort_by(f32::total_cmp);
    v.get(v.len() * 7 / 10).copied().unwrap_or(0.0)
}

fn mean(level: &[f32], a: f64, b: f64) -> f32 {
    let i = ((a * FPS) as usize).min(level.len());
    let j = ((b * FPS) as usize).clamp(i, level.len());
    let w = &level[i..j];
    if w.is_empty() { 0.0 } else { (w.iter().map(|v| v * v).sum::<f32>() / w.len() as f32).sqrt() }
}

/// Moments at which something starts, in seconds.
fn starts(flux: &mut [f32], level: &[f32], floor: f32) -> Vec<f64> {
    beats::level(flux);
    let mut out: Vec<(f64, f32)> = Vec::new();
    for i in 2..flux.len().saturating_sub(2) {
        let v = flux[i];
        if v < 1.0 || v < flux[i - 1] || v < flux[i + 1] || v < flux[i - 2] || v < flux[i + 2] {
            continue;
        }
        let near = level.get(i..(i + 6).min(level.len())).unwrap_or(&[]).iter().copied().fold(0f32, f32::max);
        if near < floor {
            continue;
        }
        let t = i as f64 / FPS + 0.011;
        match out.last_mut() {
            Some(l) if t - l.0 < 0.055 => {
                if v > l.1 {
                    *l = (t, v);
                }
            }
            _ => out.push((t, v)),
        }
    }
    out.into_iter().map(|o| o.0).collect()
}

impl Reference {
    pub fn measure(x: &[f32], part: Part) -> Self {
        let (mut all, mut low) = beats::flux(x);
        let level = levels(x);
        let loud = loudness(&level);
        Self {
            part,
            onsets: starts(&mut all, &level, loud * 0.1),
            low: starts(&mut low, &level, loud * 0.1),
            chroma: Chroma::measure(x, None),
            level,
            loud,
        }
    }

    fn drums(&self) -> bool {
        self.part == Part::Drums
    }

    /// How strongly each of the twelve notes sounds.
    fn tones(&self, a: f64, b: f64) -> [f32; 12] {
        let (all, low) = self.chroma.between(a, b);
        // Bass notes sit below what the finer analysis can tell apart.
        if self.part == Part::Bass { low } else { all }
    }

    fn sounds(&self, a: f64, b: f64) -> bool {
        self.loud > 0.0 && mean(&self.level, a, b) > self.loud * 0.12
    }
}

fn within(v: &[f64], a: f64, b: f64) -> &[f64] {
    &v[v.partition_point(|t| *t < a)..v.partition_point(|t| *t < b)]
}

struct Bar {
    start: f64,
    end: f64,
    parts: [f32; 4],
    tones: Vec<[f32; 12]>,
    hits: Vec<f32>,
    rest: bool,
}

fn bar(r: &Reference, start: f64, end: f64) -> Bar {
    let len = end - start;
    let slot = |i: usize| start + len * i as f64 / SLOTS as f64;
    let tones: Vec<[f32; 12]> = (0..SLOTS).map(|i| if r.drums() { [0.0; 12] } else { r.tones(slot(i), slot(i + 1)) }).collect();
    let mut hits = vec![0f32; GRID * 2];
    let on = within(&r.onsets, start - 0.03, end - 0.03);
    for (list, shift) in [(on, 0), (within(&r.low, start - 0.03, end - 0.03), GRID)] {
        for t in list {
            hits[shift + (((t - start) / len * GRID as f64).round().max(0.0) as usize) % GRID] = 1.0;
        }
    }
    let sounding = (0..SLOTS).filter(|i| r.sounds(slot(*i), slot(i + 1))).count();
    let fast = on.len() as f32 / len as f32;
    let changes = tones.windows(2).map(|w| if r.drums() { 0.0 } else { ((1.0 - like(&w[0], &w[1])) / 0.8).clamp(0.0, 1.0) }).sum::<f32>() / (SLOTS - 1) as f32;
    let off = on
        .iter()
        .filter(|t| {
            let p = ((**t - start) / len * 8.0).rem_euclid(1.0);
            p.min(1.0 - p) > 0.17
        })
        .count() as f32
        / on.len().max(1) as f32;
    // The strongest tone of each slice, and how far it jumps.
    let top: Vec<i32> = tones.iter().map(|c| (0..12).max_by(|a, b| c[*a].total_cmp(&c[*b])).unwrap_or(0) as i32).collect();
    let leaps = top.windows(2).filter(|w| ((w[0] - w[1]).rem_euclid(12)).min((w[1] - w[0]).rem_euclid(12)) >= 5).count() as f32 / (SLOTS - 1) as f32;
    let parts = [(fast / 9.0).min(1.0), changes, off, if r.drums() { 0.0 } else { leaps }];
    Bar { start, end, parts, tones, hits, rest: sounding < 2 && on.len() < 2 }
}

fn alike(a: &Bar, b: &Bar, drums: bool) -> f32 {
    let (mut same, mut any) = (0f32, 0f32);
    // Neighbouring cells count half, as a strum is not a grid point.
    for (x, y) in [(&a.hits, &b.hits), (&b.hits, &a.hits)] {
        for i in 0..x.len() {
            if x[i] > 0.0 {
                let row = i / GRID * GRID;
                let side = y[row + (i + 1) % GRID].max(y[row + (i + GRID - 1) % GRID]);
                same += y[i].max(side * 0.7);
                any += 1.0;
            }
        }
    }
    let rhythm = if any > 0.0 { same / any } else { 1.0 };
    if drums {
        return rhythm;
    }
    let tones = a.tones.iter().zip(&b.tones).map(|(x, y)| like(x, y)).sum::<f32>() / SLOTS as f32;
    tones * 0.75 + rhythm * 0.25
}

/// Splits the song into passages of up to four bars that stay inside one section.
pub fn passages(r: &Reference, bars: &[(f64, f64)], sections: &[f64]) -> Vec<Passage> {
    let measured: Vec<Bar> = bars.iter().map(|b| bar(r, b.0, b.1)).collect();
    let mut groups: Vec<std::ops::Range<usize>> = Vec::new();
    let mut from = 0;
    while from < bars.len() {
        let next = sections.iter().copied().find(|s| *s > bars[from].0 + 0.1);
        let to = next.map_or(bars.len(), |n| bars.partition_point(|b| b.0 < n - 0.1)).max(from + 1);
        let mut i = from;
        while i < to {
            // A lone bar at the end joins its neighbours.
            let n = if to - i == 5 { 3 } else { (to - i).min(4) };
            groups.push(i..i + n);
            i += n;
        }
        from = to;
    }
    let live: Vec<&Bar> = measured.iter().filter(|b| !b.rest).collect();
    let usual: [f32; 4] = std::array::from_fn(|k| live.iter().map(|b| b.parts[k]).sum::<f32>() / live.len().max(1) as f32);
    let weight = [0.5, 0.25, 0.15, 0.1];
    let names = ["fast", "changes", "offbeat", "leaps"];
    let mut out: Vec<Passage> = Vec::new();
    for (g, range) in groups.iter().enumerate() {
        let b = &measured[range.clone()];
        let n = b.len() as f32;
        let parts: [f32; 4] = std::array::from_fn(|k| b.iter().map(|x| x.parts[k]).sum::<f32>() / n);
        let hardest = b.iter().map(|x| x.parts.iter().zip(weight).map(|(p, w)| p * w).sum::<f32>()).fold(0f32, f32::max);
        let average = parts.iter().zip(weight).map(|(p, w)| p * w).sum::<f32>();
        let rest = b.iter().filter(|x| x.rest).count() * 2 > b.len();
        let why = (0..4)
            .map(|k| (k, (parts[k] - usual[k]) * weight[k]))
            .filter(|(_, d)| *d > 0.02)
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(k, _)| names[k].to_string());
        let same_as = if rest {
            None
        } else {
            groups[..g].iter().enumerate().find(|(i, r2)| {
                let p = &out[*i];
                let c = &measured[(*r2).clone()];
                let close: Vec<f32> = if c.len() == b.len() { b.iter().zip(c).map(|(x, y)| alike(x, y, r.drums())).collect() } else { Vec::new() };
                !p.rest && p.same_as.is_none() && !close.is_empty() && close.iter().sum::<f32>() / n > if r.drums() { 0.92 } else { 0.8 } && close.iter().all(|v| *v > if r.drums() { 0.86 } else { 0.68 })
            })
        }
        .map(|(i, _)| i);
        out.push(Passage { start: b[0].start, end: b[b.len() - 1].end, load: average * 0.6 + hardest * 0.4, why, rest, same_as });
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeardBar {
    pub start: f64,
    pub end: f64,
    /// 0 to 1.
    pub score: f32,
    /// Share of the right notes. None for drums.
    pub notes: Option<f32>,
    /// Mean of how early (below 0) or late the starts were, in milliseconds.
    pub late_ms: Option<f32>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Heard {
    pub bars: Vec<HeardBar>,
    pub score: f32,
    pub clean: bool,
    /// Nothing worth judging reached the microphone.
    pub silent: bool,
    /// The song itself seems to reach the microphone.
    pub bleed: bool,
    /// The constant delay that was taken out.
    pub delay_ms: f64,
}

pub struct Attempt<'a> {
    /// One channel. Sample `lead` belongs to song time `from`.
    pub sound: &'a [f32],
    pub lead: usize,
    pub from: f64,
    pub to: f64,
    pub speed: f64,
    /// How far the song was transposed while playing.
    pub semitones: i32,
    /// The delay found in earlier attempts.
    pub delay: Option<f64>,
}

const NEAR: f64 = 0.075;

/// Compares an attempt with the part, bar by bar.
pub fn judge(r: &Reference, a: &Attempt, bars: &[(f64, f64)]) -> Heard {
    let mine = Reference::measure(a.sound, r.part);
    let real = |song: f64| a.lead as f64 / SR + (song - a.from) / a.speed;
    let want: Vec<f64> = within(&r.onsets, a.from - 0.02, a.to - 0.02).iter().map(|t| real(*t)).collect();
    let empty = |silent| Heard { bars: Vec::new(), score: 0.0, clean: false, silent, bleed: false, delay_ms: 0.0 };
    if mine.loud < 0.003 {
        return empty(true);
    }
    // The delay under which most starts line up.
    let (low, high) = a.delay.map_or((-0.12, 0.35), |d| (d - 0.05, d + 0.05));
    let mut best = (f64::MIN, a.delay.unwrap_or(0.0));
    let mut d = low;
    while d <= high {
        let s: f64 = want
            .iter()
            .map(|w| {
                let i = mine.onsets.partition_point(|m| *m < w + d);
                let gap = [i.checked_sub(1), Some(i)].into_iter().flatten().filter_map(|i| mine.onsets.get(i)).map(|m| (m - w - d).abs()).fold(1.0, f64::min);
                (-(gap / 0.025).powi(2)).exp()
            })
            .sum::<f64>()
            // Among equals, the smaller delay is the likelier one.
            - d.abs() * 0.5;
        if s > best.0 {
            best = (s, d);
        }
        d += 0.005;
    }
    let delay = best.1;
    let mut out = Vec::new();
    let (mut quiet, mut leak) = (0, 0f32);
    for &(s, e) in bars.iter().filter(|b| b.0 > a.from - 0.05 && b.1 < a.to + 0.05) {
        let len = e - s;
        let at = |i: usize| s + len * i as f64 / SLOTS as f64;
        let (mut notes, mut slots) = (0f32, 0f32);
        for i in 0..SLOTS {
            let (x, y) = (real(at(i)) + delay, real(at(i + 1)) + delay);
            if !r.sounds(at(i), at(i + 1)) {
                quiet += 1;
                leak += mean(&mine.level, x.max(0.0), y.max(0.0)) / mine.loud;
                continue;
            }
            if r.drums() {
                continue;
            }
            slots += 1.0;
            if mean(&mine.level, x.max(0.0), y.max(0.0)) < mine.loud * 0.06 {
                continue;
            }
            let theirs = r.tones(at(i), at(i + 1));
            let turned: [f32; 12] = std::array::from_fn(|k| theirs[(k as i32 - a.semitones).rem_euclid(12) as usize]);
            notes += ((like(&turned, &mine.tones(x, y)) - 0.25) / 0.45).clamp(0.0, 1.0);
        }
        // Each start of the part takes the nearest free start of the player.
        let wanted = within(&want, real(s) - 0.02, real(e) - 0.02);
        let got = within(&mine.onsets, real(s) + delay - 0.04, real(e) + delay - 0.04);
        let mut free: Vec<f64> = got.to_vec();
        let mut off = Vec::new();
        for w in wanted {
            let near = free.iter().enumerate().map(|(i, m)| (i, m - w - delay)).min_by(|x, y| x.1.abs().total_cmp(&y.1.abs()));
            if let Some((i, gap)) = near.filter(|n| n.1.abs() < NEAR) {
                free.remove(i);
                off.push(gap);
            }
        }
        let hit = if wanted.is_empty() { None } else { Some(2.0 * off.len() as f32 / (wanted.len() + got.len()).max(1) as f32) };
        let right = (slots > 0.0).then(|| notes / slots);
        let score = match (right, hit) {
            (Some(n), Some(h)) => n * 0.7 + h * 0.3,
            (Some(n), None) => n,
            (None, Some(h)) => h,
            // A bar of rest is right when it stays quiet, and is not counted.
            (None, None) => continue,
        };
        // Good timing does not make up for wrong notes, nor what was hit for what was left out.
        let kept = right.or_else(|| (!wanted.is_empty()).then(|| off.len() as f32 / wanted.len() as f32));
        let score = if kept.is_some_and(|k| k < KEPT) { score.min(PASS - 0.05) } else { score };
        let late = (off.len() > 1).then(|| (off.iter().sum::<f64>() / off.len() as f64 * 1000.0) as f32);
        out.push(HeardBar { start: s, end: e, score: score.clamp(0.0, 1.0), notes: right, late_ms: late });
    }
    if out.is_empty() {
        return empty(false);
    }
    let score = out.iter().map(|b| b.score).sum::<f32>() / out.len() as f32;
    // In a long stretch one bar in sixteen may slip.
    let clean = score >= CLEAN && out.iter().filter(|b| b.score < PASS).count() <= out.len() / 16;
    Heard { score, clean, silent: false, bleed: quiet >= 6 && leak / quiet as f32 > 0.5, delay_ms: delay * 1000.0, bars: out }
}

/// Share of a bar that has to be right, however well the rest goes.
const KEPT: f32 = 0.62;
/// A bar below this has a mistake in it.
pub const PASS: f32 = 0.55;
/// What a whole attempt must reach.
const CLEAN: f32 = 0.72;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::audio::pcm::Pcm;
    use crate::core::engine::{Mix, Renderer, Song};
    use crate::core::sample::{Played, lamp_left_on, play};
    use std::sync::Arc;

    const PARTS: [Part; 4] = [Part::Voice, Part::Drums, Part::Bass, Part::Other];
    fn mono(x: &[f32]) -> Vec<f32> {
        x.as_chunks::<2>().0.iter().map(|f| (f[0] + f[1]) * 0.5).collect()
    }
    fn bars(p: &Played) -> Vec<(f64, f64)> {
        let downs: Vec<f64> = p.beats.iter().filter(|b| b.1).map(|b| b.0).collect();
        downs.windows(2).map(|w| (w[0], w[1])).collect()
    }
    /// Someone else playing: another tone, room noise, late by `late` seconds.
    fn player(x: &[f32], from: f64, to: f64, speed: f64, late: f64, change: impl Fn(f64) -> Option<i32>) -> (Vec<f32>, usize) {
        let whole = |semis: i32| {
            let s = Arc::new(Song { frames: x.len() as i64 / 2, parts: vec![Pcm::from_f32(x)], beats: vec![] });
            let mut r = Renderer::new();
            r.load(Some(s), 0);
            r.set_mix(Mix { speed, semitones: semis, master: 1.0, ..Mix::default() });
            r.seek(from * SR);
            r.play();
            let mut out = vec![0f32; ((to - from) / speed * SR) as usize * 2];
            r.render(&mut out);
            mono(&out)
        };
        let (right, wrong) = (whole(0), whole(2));
        let lead = (0.2 * SR) as usize;
        let shift = lead + (late * SR) as usize;
        let mut out = vec![0f32; right.len() + shift + 9000];
        let (mut seed, mut dull) = (7u32, 0f32);
        for i in 0..right.len() {
            let v = match change(from + i as f64 / SR * speed) {
                Some(0) => right[i],
                Some(_) => wrong[i],
                None => 0.0,
            };
            dull += (v - dull) * 0.35;
            out[i + shift] = dull * 0.4;
        }
        for v in &mut out {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            *v += ((seed >> 16) as f32 / 32768.0 - 1.0) * 0.002;
        }
        (out, lead)
    }

    #[test]
    fn repeats_are_found_and_hard_places_have_a_reason() {
        let p = play(&lamp_left_on());
        let b = bars(&p);
        let sections: Vec<f64> = p.sections.iter().map(|s| s.1).collect();
        for (i, name) in ["voice", "drums", "bass", "other"].iter().enumerate() {
            let r = Reference::measure(&mono(&p.stems[i]), PARTS[i]);
            let v = passages(&r, &b, &sections);
            let fresh = v.iter().filter(|x| !x.rest && x.same_as.is_none()).count();
            println!("{name}: {} passages, {} rest, {fresh} different", v.len(), v.iter().filter(|x| x.rest).count());
            for x in &v {
                println!("  {:6.1} to {:6.1}: load {:.2} {:?} rest {} same {:?}", x.start, x.end, x.load, x.why, x.rest, x.same_as);
            }
            assert!(fresh * 2 <= v.len() + 4, "{name}: a song of verses and choruses repeats itself");
            assert!((v[v.len() - 1].end - b[b.len() - 1].1).abs() < 0.01);
            assert!(v.windows(2).all(|w| (w[0].end - w[1].start).abs() < 0.01), "no gap between passages");
        }
    }

    #[test]
    fn an_attempt_is_judged_bar_by_bar() {
        let p = play(&lamp_left_on());
        let b = bars(&p);
        for (i, name) in ["voice", "drums", "bass", "other"].iter().enumerate() {
            let r = Reference::measure(&mono(&p.stems[i]), PARTS[i]);
            for speed in [0.6, 1.0] {
                let range = &b[12..16];
                let (from, to) = (range[0].0, range[3].1);
                let hear = |late: f64, change: &dyn Fn(f64) -> Option<i32>| {
                    let (sound, lead) = player(&p.stems[i], from, to, speed, late, change);
                    judge(&r, &Attempt { sound: &sound, lead, from, to, speed, semitones: 0, delay: None }, &b)
                };
                let good = hear(0.06, &|_| Some(0));
                let show = |h: &Heard| h.bars.iter().map(|b| format!("{:.2}", b.score)).collect::<Vec<_>>().join(" ");
                let bad = if i == 1 {
                    // A drummer who leaves out bar 3.
                    hear(0.06, &|t| if (range[2].0..range[2].1).contains(&t) { None } else { Some(0) })
                } else {
                    hear(0.06, &|t| Some(if (range[2].0..range[2].1).contains(&t) { 2 } else { 0 }))
                };
                // Only the second half of bar 3 goes wrong.
                let half = (range[2].0 + range[2].1) / 2.0;
                let part = hear(0.06, &|t| if !(half..range[2].1).contains(&t) { Some(0) } else if i == 1 { None } else { Some(2) });
                println!("{name} at {speed}: half of bar 3 wrong {}", show(&part));
                assert!(!part.clean && part.bars[2].score < PASS, "{name} {speed}: half a wrong bar is found");
                assert!([0, 1, 3].iter().all(|k| part.bars[*k].score > PASS), "{name} {speed}: only that bar");
                println!("{name} at {speed}: right {} (delay {:.0} ms), bar 3 wrong {}", show(&good), good.delay_ms, show(&bad));
                assert!(good.clean, "{name} {speed}: played right");
                assert!((good.delay_ms - 60.0).abs() < 20.0, "{name} {speed}: delay {}", good.delay_ms);
                assert!(!bad.clean && bad.bars[2].score < PASS, "{name} {speed}: the wrong bar is found");
                assert!([0, 1, 3].iter().all(|k| bad.bars[*k].score > PASS), "{name} {speed}: the others are fine");
                assert!(hear(0.0, &|_| None).silent, "{name}: silence is not a mistake");
            }
        }
    }
}
