// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Turns a song and the player's settings into sound, one block at a time.
//! Knows nothing about sound cards, so tests and exports use the same code.
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use super::click::{Click, Kind};
use super::timeline::{Loop, Timeline};
use crate::core::SR;
use crate::core::audio::pcm::Pcm;
use crate::core::stretch::{Planar, Stretch};

const BLOCK: usize = 256;
/// Blend where a loop returns to its start: 5 ms, short enough to keep the beat sharp.
const SEAM: i64 = 220;
/// Fade when the player jumps, stops, or the speed control enters or leaves 100%.
const FADE: usize = 441;
pub const MIN_LOOP: i64 = 2205;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beat {
    pub frame: i64,
    pub down: bool,
}

pub struct Song {
    /// One recording, or voice, drums, bass and other.
    pub parts: Vec<Pcm>,
    pub frames: i64,
    pub beats: Vec<Beat>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub level: f32,
    pub pan: f32,
    pub mute: bool,
    pub solo: bool,
}

impl Default for Channel {
    fn default() -> Self {
        Self { level: 1.0, pan: 0.0, mute: false, solo: false }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Mix {
    /// 0.25 to 2.
    pub speed: f64,
    pub semitones: i32,
    pub cents: i32,
    pub drums_keep_pitch: bool,
    pub channels: [Channel; 4],
    pub master: f32,
    pub click: bool,
    pub click_level: f32,
    /// Clicks per beat, 1 to 4.
    pub click_split: u32,
    pub count_in: bool,
    pub count_in_bars: u32,
}

impl Default for Mix {
    fn default() -> Self {
        Self {
            speed: 1.0,
            semitones: 0,
            cents: 0,
            drums_keep_pitch: false,
            channels: [Channel::default(); 4],
            master: 0.8,
            click: false,
            click_level: 0.6,
            click_split: 1,
            count_in: false,
            count_in_bars: 1,
        }
    }
}

impl Mix {
    pub fn pitch(&self) -> f32 {
        self.semitones as f32 + self.cents as f32 / 100.0
    }

    /// Brings every value into the range the controls allow.
    pub fn cleaned(mut self) -> Self {
        let real = |v: f64, or: f64| if v.is_finite() { v } else { or };
        self.speed = real(self.speed, 1.0).clamp(0.25, 2.0);
        self.semitones = self.semitones.clamp(-12, 12);
        self.cents = self.cents.clamp(-100, 100);
        self.master = real(f64::from(self.master), 0.8).clamp(0.0, 1.5) as f32;
        self.click_level = real(f64::from(self.click_level), 0.6).clamp(0.0, 1.0) as f32;
        self.click_split = self.click_split.clamp(1, 4);
        self.count_in_bars = self.count_in_bars.clamp(1, 4);
        for c in &mut self.channels {
            c.level = real(f64::from(c.level), 1.0).clamp(0.0, 1.5) as f32;
            c.pan = real(f64::from(c.pan), 0.0).clamp(-1.0, 1.0) as f32;
        }
        self
    }

    fn gains(&self, part: usize, parts: usize) -> [f32; 2] {
        if parts == 1 {
            return [1.0, 1.0];
        }
        let c = self.channels[part];
        let heard = !c.mute && (c.solo || !self.channels.iter().any(|c| c.solo));
        let g = if heard { c.level } else { 0.0 };
        [g * (1.0 - c.pan).min(1.0), g * (1.0 + c.pan).min(1.0)]
    }
}

/// Raises the speed a little every few passes of a loop.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trainer {
    pub from: f64,
    pub to: f64,
    pub step: f64,
    /// Passes at each speed.
    pub every: u32,
}

impl Trainer {
    pub fn cleaned(self) -> Option<Self> {
        if ![self.from, self.to, self.step].iter().all(|v| v.is_finite()) {
            return None;
        }
        Some(Self {
            from: self.from.clamp(0.25, 2.0),
            to: self.to.clamp(0.25, 2.0),
            step: self.step.abs().clamp(0.005, 0.5),
            every: self.every.clamp(1, 32),
        })
    }

    pub fn next(&self, speed: f64) -> f64 {
        let s = if self.to >= self.from { (speed + self.step).min(self.to) } else { (speed - self.step).max(self.to) };
        (s * 1000.0).round() / 1000.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Phase {
    #[default]
    Stopped,
    CountIn,
    Playing,
}

struct Bus {
    stretch: Stretch,
    input: Planar,
    out: Planar,
}

impl Bus {
    fn new(block: usize, interval: usize, deep: Option<(usize, usize)>) -> Self {
        Self { stretch: Stretch::new(block, interval, deep), input: Default::default(), out: Default::default() }
    }
}

struct CountIn {
    at: usize,
    length: usize,
    clicks: Vec<(usize, Kind)>,
}

pub struct Take {
    pub pcm: Arc<Pcm>,
    pub level: f32,
    /// Frames the recording arrived late by.
    pub late: i64,
    /// Without the song behind it.
    pub alone: bool,
}

pub struct Renderer {
    song: Option<Arc<Song>>,
    mix: Mix,
    looped: Option<Loop>,
    /// Stops here by itself, in song frames.
    pub until: Option<f64>,
    trainer: Option<Trainer>,
    pass: u32,
    phase: Phase,
    position: f64,
    speed: f64,
    line: Timeline,
    /// Output samples since the timeline began.
    k: i64,
    direct: bool,
    /// Voice, bass and other together, so their shared sound stays intact.
    tonal: Bus,
    /// Drums apart, in shorter windows that keep hits sharp.
    drums: Bus,
    fade_in: usize,
    fade_len: usize,
    tail: Vec<f32>,
    gains: Vec<[f32; 2]>,
    scratch: Vec<f32>,
    click: Click,
    count: Option<CountIn>,
    pub take: Option<Take>,
    take_at: i64,
    tone: Option<f32>,
    tone_level: f32,
    tone_phase: f32,
    tone_hz: f32,
    pub peaks: [f32; 4],
    pub passes: u32,
}

impl Default for Renderer {
    fn default() -> Self {
        Self::new()
    }
}

impl Renderer {
    pub fn new() -> Self {
        Self {
            song: None,
            mix: Mix::default(),
            looped: None,
            until: None,
            trainer: None,
            pass: 0,
            phase: Phase::Stopped,
            position: 0.0,
            speed: 1.0,
            line: Timeline::new(0, 1.0, 0),
            k: 0,
            direct: true,
            tonal: Bus::new(5292, 882, Some((5292, 1323))),
            drums: Bus::new(1323, 331, None),
            fade_in: 0,
            fade_len: FADE,
            tail: Vec::new(),
            gains: Vec::new(),
            scratch: Vec::new(),
            click: Click::new(),
            count: None,
            take: None,
            take_at: 0,
            tone: None,
            tone_level: 0.0,
            tone_phase: 0.0,
            tone_hz: 440.0,
            peaks: [0.0; 4],
            passes: 0,
        }
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    /// Song frame being heard.
    pub fn position(&self) -> f64 {
        self.position
    }

    pub fn speed(&self) -> f64 {
        self.speed
    }

    pub fn looped(&self) -> Option<Loop> {
        self.looped
    }

    pub fn load(&mut self, song: Option<Arc<Song>>, position: i64) {
        self.stop();
        self.gains = song.as_ref().map_or(Vec::new(), |s| (0..s.parts.len()).map(|i| self.mix.gains(i, s.parts.len())).collect());
        self.song = song;
        self.position = position as f64;
        self.looped = None;
        self.until = None;
        self.trainer = None;
        self.take = None;
        self.passes = 0;
    }

    /// Swaps in new stems or beats for the same song without stopping.
    pub fn replace(&mut self, song: Arc<Song>) {
        let parts = song.parts.len();
        let changed = self.song.as_ref().is_none_or(|s| s.parts.len() != parts);
        if changed {
            self.jump(self.position, |r| {
                r.gains = (0..parts).map(|i| r.mix.gains(i, parts)).collect();
                r.song = Some(song);
            });
        } else {
            self.song = Some(song);
        }
    }

    pub fn set_mix(&mut self, mix: Mix) {
        let mix = mix.cleaned();
        if mix.speed != self.mix.speed {
            // Turning the knob by hand takes over from the trainer.
            self.speed = mix.speed;
            self.trainer = None;
        }
        let retune = mix.pitch() != self.mix.pitch() || mix.drums_keep_pitch != self.mix.drums_keep_pitch;
        if retune && self.phase == Phase::Playing {
            // The stretchers look a different way ahead at each pitch, so they start afresh.
            self.jump(self.position, |r| r.mix = mix);
        } else {
            self.mix = mix;
        }
        if self.phase != Phase::Playing
            && let Some(song) = &self.song
        {
            // Nothing sounds, so there is nothing to fade from.
            let n = song.parts.len();
            self.gains = (0..n).map(|i| self.mix.gains(i, n)).collect();
        }
    }

    fn tune(&mut self) {
        let (p, d) = self.pitches();
        self.tonal.stretch.set(p, self.speed);
        self.drums.stretch.set(d, self.speed);
    }

    fn pitches(&self) -> (f32, f32) {
        let p = self.mix.pitch();
        (p, if self.mix.drums_keep_pitch { 0.0 } else { p })
    }

    /// The path or the stretchers no longer suit the settings.
    fn outdated(&self) -> bool {
        let (p, d) = self.pitches();
        self.direct != self.wants_direct()
            || !self.direct && (self.tonal.stretch.must_restart(p, self.speed) || self.drums.stretch.must_restart(d, self.speed))
    }

    /// Output samples the stretchers work ahead of what is heard.
    fn lead(&self) -> i64 {
        self.tonal.stretch.output_latency.max(self.drums.stretch.output_latency) as i64
    }

    pub fn set_trainer(&mut self, t: Option<Trainer>) {
        self.trainer = t.and_then(Trainer::cleaned);
        self.pass = 0;
        self.speed = self.trainer.map_or(self.mix.speed, |t| t.from);
    }

    pub fn trainer(&self) -> Option<Trainer> {
        self.trainer
    }

    pub fn set_loop(&mut self, l: Option<Loop>) {
        let l = l.filter(|l| l.end - l.start >= MIN_LOOP);
        if l == self.looped {
            return;
        }
        let same_start = l.zip(self.looped).is_some_and(|(a, b)| a.start == b.start);
        self.looped = l;
        if !same_start {
            self.passes = 0;
            self.pass = 0;
        }
        let Some(l) = l else {
            // Spans may already be laid out past the old end.
            if self.phase == Phase::Playing {
                self.jump(self.position, |_| ());
            }
            return;
        };
        let p = self.position;
        if p < l.start as f64 - SR * 4.0 || p >= l.end as f64 {
            self.seek(l.start as f64);
        } else if self.phase == Phase::Playing {
            self.jump(p, |_| ());
        }
    }

    pub fn seek(&mut self, song: f64) {
        let end = self.song.as_ref().map_or(0, |s| s.frames);
        self.count = None;
        if self.phase == Phase::CountIn {
            self.phase = Phase::Playing;
            self.position = song.clamp(0.0, end as f64);
            self.begin(FADE);
            return;
        }
        self.jump(song.clamp(0.0, end as f64), |_| ());
    }

    pub fn play(&mut self) {
        let Some(song) = &self.song else { return };
        if self.phase != Phase::Stopped {
            return;
        }
        if self.position >= song.frames as f64 - 1.0 {
            self.position = 0.0;
        }
        if let Some(l) = self.looped
            && self.position >= l.end as f64
        {
            self.position = l.start as f64;
        }
        self.take_at = -self.take.as_ref().map_or(0, |t| t.late);
        if self.mix.count_in {
            let c = self.count_in(&song.beats.clone());
            self.count = Some(c);
            self.phase = Phase::CountIn;
        } else {
            self.phase = Phase::Playing;
            self.begin(64);
        }
    }

    pub fn stop(&mut self) {
        if self.phase == Phase::Playing {
            self.tail = self.fading();
        }
        self.phase = Phase::Stopped;
        self.count = None;
        self.click.silence();
    }

    /// Beat length near a place, in song frames.
    fn beat_length(beats: &[Beat], at: f64) -> f64 {
        if beats.len() < 2 {
            return SR * 0.5;
        }
        let i = beats.partition_point(|b| (b.frame as f64) < at).clamp(1, beats.len() - 1);
        (beats[i].frame - beats[i - 1].frame) as f64
    }

    fn count_in(&self, beats: &[Beat]) -> CountIn {
        let step = Self::beat_length(beats, self.position) / self.speed;
        let i = beats.partition_point(|b| (b.frame as f64) < self.position - 1.0);
        // The song may start between beats; the count still leads onto the beat grid.
        let to_beat = beats.get(i).map_or(0.0, |b| (b.frame as f64 - self.position) / self.speed) % step;
        let bar = beats
            .iter()
            .enumerate()
            .filter(|(_, b)| b.down)
            .map(|(i, _)| i)
            .collect::<Vec<_>>()
            .windows(2)
            .map(|w| w[1] - w[0])
            .find(|n| (2..=12).contains(n))
            .unwrap_or(4);
        let count = bar * self.mix.count_in_bars as usize;
        let total = count as f64 * step - to_beat;
        let clicks = (0..count)
            .map(|n| ((n as f64 * step) as usize, if n % bar == 0 { Kind::Accent } else { Kind::Beat }))
            .collect();
        CountIn { at: 0, length: total.max(0.0) as usize, clicks }
    }

    fn wants_direct(&self) -> bool {
        self.speed == 1.0 && self.mix.pitch() == 0.0
    }

    /// The next few milliseconds as they would have sounded, fading out.
    fn fading(&mut self) -> Vec<f32> {
        let mut out = vec![0.0; FADE * 2];
        let take = self.take.take();
        for c in out.chunks_mut(BLOCK * 2) {
            self.music(c, false);
        }
        self.take = take;
        for (i, f) in out.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let a = 1.0 - (i as f32 + 0.5) / FADE as f32;
            f[0] *= a;
            f[1] *= a;
        }
        out
    }

    fn jump(&mut self, to: f64, change: impl FnOnce(&mut Self)) {
        if self.phase == Phase::Playing {
            self.tail = self.fading();
        }
        change(self);
        self.position = to;
        if self.phase == Phase::Playing {
            self.begin(FADE);
        }
    }

    /// Starts a fresh timeline so that the next output sample is `position`.
    fn begin(&mut self, fade: usize) {
        self.direct = self.wants_direct();
        self.k = 0;
        self.fade_in = fade;
        self.fade_len = fade.max(1);
        let from = self.position.round() as i64;
        if self.direct {
            self.line = Timeline::new(from, 1.0, 0);
            return;
        }
        self.tune();
        self.line = Timeline::new(from, self.speed, self.lead());
        let Some(song) = self.song.clone() else { return };
        let apart = song.parts.len() == 4;
        for (bus, drums) in [(&mut self.tonal, false), (&mut self.drums, true)] {
            if drums && !apart {
                continue;
            }
            let s = &mut bus.stretch;
            let late = s.output_latency as i64;
            // The first `run` below continues exactly where this history ends.
            let start = self.line.at(0).round() as i64 + s.input_latency as i64;
            s.reset();
            bus.input.iter_mut().for_each(|c| c.resize(s.history, 0.0));
            self.line.decide(start + SEAM + 1, self.looped);
            read(&song, &self.line, &self.gains, &self.gains, drums, start - s.history as i64, &mut bus.input, &mut self.scratch, None);
            bus.stretch.seek(&bus.input, self.speed);
            // Run until the first sample we want is the next one out.
            let mut done = -late;
            while done < 0 {
                let n = (-done).min(BLOCK as i64);
                run(bus, &song, &mut self.line, self.looped, &self.gains, &self.gains, drums, done, n as usize, &mut self.scratch, None);
                done += n;
            }
        }
    }

    /// Fills `out` (interleaved stereo) with the next sound.
    pub fn render(&mut self, out: &mut [f32]) {
        for c in out.chunks_mut(BLOCK * 2) {
            c.fill(0.0);
            match self.phase {
                Phase::Playing => self.playing(c),
                Phase::CountIn => self.counting(c),
                Phase::Stopped => {}
            }
            if !self.tail.is_empty() {
                let n = self.tail.len().min(c.len());
                for (o, t) in c.iter_mut().zip(self.tail.drain(..n)) {
                    *o += t;
                }
            }
            self.click.mix(c, self.mix.click_level);
            self.reference(c);
            let m = self.mix.master;
            for x in c.iter_mut() {
                *x = limit(*x * m);
            }
        }
    }

    fn counting(&mut self, out: &mut [f32]) {
        let Some(c) = &mut self.count else { return };
        let n = out.len() / 2;
        let left = c.length.saturating_sub(c.at);
        for (at, kind) in &c.clicks {
            if (c.at..c.at + n).contains(at) {
                self.click.trigger(*at - c.at, *kind);
            }
        }
        c.at += n;
        if left < n {
            self.count = None;
            self.phase = Phase::Playing;
            self.begin(64);
            self.playing(&mut out[left * 2..]);
        }
    }

    fn playing(&mut self, out: &mut [f32]) {
        if self.outdated() {
            self.jump(self.position, |_| ());
        }
        self.music(out, true);
        if let Some(t) = &self.take {
            if t.alone {
                out.fill(0.0);
            }
            t.pcm.mix_into(self.take_at, [t.level; 2], [0.0; 2], out);
            self.take_at += out.len() as i64 / 2;
        }
        if self.fade_in > 0 {
            for f in out.as_chunks_mut::<2>().0 {
                if self.fade_in == 0 {
                    break;
                }
                let a = 1.0 - self.fade_in as f32 / self.fade_len as f32;
                f[0] *= a;
                f[1] *= a;
                self.fade_in -= 1;
            }
        }
        let over = self.song.as_ref().is_none_or(|s| self.position >= s.frames as f64);
        if over {
            self.phase = Phase::Stopped;
            self.position = self.song.as_ref().map_or(0.0, |s| s.frames as f64);
        } else if self.until.is_some_and(|u| self.position >= u) {
            self.stop();
        }
    }

    fn music(&mut self, out: &mut [f32], clicks: bool) {
        let Some(song) = self.song.clone() else { return };
        let n = out.len() / 2;
        let k1 = self.k + n as i64;
        let to: Vec<[f32; 2]> = (0..song.parts.len()).map(|i| self.mix.gains(i, song.parts.len())).collect();
        let lead = if self.direct { 0 } else { self.lead() };
        // While the untouched path fades out, the new speed must not reach it.
        self.line.extend(k1 + lead, if self.direct { 1.0 } else { self.speed });
        if self.direct {
            let (a, b) = (self.line.at(self.k).round() as i64, self.line.at(k1).round() as i64);
            self.line.decide(b + SEAM + 1, self.looped);
            for drums in [false, true] {
                if drums && song.parts.len() == 1 {
                    continue;
                }
                let bus = if drums { &mut self.drums } else { &mut self.tonal };
                bus.input.iter_mut().for_each(|c| c.resize((b - a) as usize, 0.0));
                read(&song, &self.line, &self.gains, &to, drums, a, &mut bus.input, &mut self.scratch, Some(&mut self.peaks));
                add(&bus.input, out);
            }
        } else {
            for drums in [false, true] {
                if drums && song.parts.len() == 1 {
                    continue;
                }
                let bus = if drums { &mut self.drums } else { &mut self.tonal };
                run(bus, &song, &mut self.line, self.looped, &self.gains, &to, drums, self.k, n, &mut self.scratch, Some(&mut self.peaks));
                add(&bus.out, out);
            }
        }
        self.gains = to;
        let (u0, u1) = (self.line.at(self.k), self.line.at(k1));
        self.line.decide(u1.ceil() as i64 + 1, self.looped);
        if clicks && self.mix.click {
            self.beats_between(&song.beats, u0, u1);
        }
        let passed = self.line.passes(u0, u1);
        self.position = self.line.song_at(u1);
        self.k = k1;
        self.line.forget(self.k, u1 as i64 - 40_000);
        if passed > 0 {
            self.passes += passed;
            self.pass += passed;
            if let Some(t) = self.trainer
                && self.pass >= t.every
            {
                self.pass = 0;
                self.speed = t.next(self.speed);
            }
        }
    }

    fn beats_between(&mut self, beats: &[Beat], u0: f64, u1: f64) {
        let rate = self.line.rate_at(self.k);
        let split = i64::from(self.mix.click_split);
        for (u, song, len, _) in self.line.pieces(u0.ceil() as i64, u1.ceil() as i64) {
            let first = beats.partition_point(|b| b.frame < song).saturating_sub(1);
            for (i, b) in beats.iter().enumerate().skip(first).take_while(|(_, b)| b.frame < song + len) {
                let gap = beats.get(i + 1).map_or(0, |n| n.frame - b.frame);
                for j in 0..if gap > 0 { split } else { 1 } {
                    let f = b.frame + gap * j / split;
                    if (song..song + len).contains(&f) {
                        let at = ((u + f - song) as f64 - u0) / rate;
                        let kind = if j > 0 { Kind::Split } else if b.down { Kind::Accent } else { Kind::Beat };
                        self.click.trigger(at.max(0.0) as usize, kind);
                    }
                }
            }
        }
    }

    /// A steady reference note for tuning by ear, or None to stop it.
    pub fn set_tone(&mut self, hz: Option<f32>) {
        self.tone = hz.filter(|h| (20.0..5000.0).contains(h));
        if let Some(h) = self.tone {
            self.tone_hz = h;
        }
    }

    fn reference(&mut self, out: &mut [f32]) {
        let goal = if self.tone.is_some() { 0.18 } else { 0.0 };
        if goal == 0.0 && self.tone_level < 1e-5 {
            return;
        }
        let step = self.tone_hz / SR as f32;
        for f in out.as_chunks_mut::<2>().0 {
            self.tone_level += (goal - self.tone_level) * 0.002;
            self.tone_phase = (self.tone_phase + step).fract();
            let p = self.tone_phase * std::f32::consts::TAU;
            let v = (p.sin() + 0.35 * (2.0 * p).sin() + 0.15 * (3.0 * p).sin()) * self.tone_level;
            f[0] += v;
            f[1] += v;
        }
    }
}

fn add(from: &Planar, out: &mut [f32]) {
    for (i, f) in out.as_chunks_mut::<2>().0.iter_mut().enumerate() {
        f[0] += from[0][i];
        f[1] += from[1][i];
    }
}

/// Transparent below 95% of full scale, then eases into the ceiling.
fn limit(x: f32) -> f32 {
    const K: f32 = 0.95;
    if x.abs() <= K { x } else { x.signum() * (K + (1.0 - K) * ((x.abs() - K) / (1.0 - K)).tanh()) }
}

/// Stretches the next `n` output samples of one bus.
#[expect(clippy::too_many_arguments)]
fn run(
    bus: &mut Bus,
    song: &Song,
    line: &mut Timeline,
    looped: Option<Loop>,
    g0: &[[f32; 2]],
    g1: &[[f32; 2]],
    drums: bool,
    k: i64,
    n: usize,
    scratch: &mut Vec<f32>,
    peaks: Option<&mut [f32; 4]>,
) {
    let (il, ol) = (bus.stretch.input_latency as i64, bus.stretch.output_latency as i64);
    let a = line.at(k + ol).round() as i64 + il;
    let b = line.at(k + n as i64 + ol).round() as i64 + il;
    // Far enough ahead that a seam is known before its blend begins.
    line.decide(b + SEAM + 1, looped);
    bus.input.iter_mut().for_each(|c| c.resize((b - a) as usize, 0.0));
    bus.out.iter_mut().for_each(|c| c.resize(n, 0.0));
    read(song, line, g0, g1, drums, a, &mut bus.input, scratch, peaks);
    let (input, out) = (&bus.input, &mut bus.out);
    bus.stretch.process(input, out);
}

/// Mixes the parts of one bus, following loop passes and blending each seam.
#[expect(clippy::too_many_arguments)]
fn read(
    song: &Song,
    line: &Timeline,
    g0: &[[f32; 2]],
    g1: &[[f32; 2]],
    drums: bool,
    from: i64,
    out: &mut Planar,
    scratch: &mut Vec<f32>,
    mut peaks: Option<&mut [f32; 4]>,
) {
    let n = out[0].len();
    out.iter_mut().for_each(|c| c.fill(0.0));
    if n == 0 {
        return;
    }
    let alone = song.parts.len() == 1;
    scratch.resize(n * 4, 0.0);
    let (buf, before) = scratch.split_at_mut(n * 2);
    for (i, part) in song.parts.iter().enumerate() {
        if !alone && (i == 1) != drums {
            continue;
        }
        buf.fill(0.0);
        for (u, at, len, next) in line.pieces(from, from + n as i64) {
            let o = (u - from) as usize * 2..(u - from + len) as usize * 2;
            part.read(at, &mut buf[o.clone()]);
            let Some(next) = next else { continue };
            // Fade into the sound that leads up to the loop's start.
            let seam = (next.u - SEAM).max(u);
            if seam < u + len {
                let m = (u + len - seam) as usize;
                part.read(next.song - (next.u - seam), &mut before[..m * 2]);
                let first = (seam - from) as usize;
                for j in 0..m {
                    let a = 1.0 - (next.u - seam - j as i64) as f32 / SEAM as f32;
                    for c in 0..2 {
                        let x = &mut buf[(first + j) * 2 + c];
                        *x += (before[j * 2 + c] - *x) * a;
                    }
                }
            }
        }
        let (a, b) = (g0.get(i).copied().unwrap_or([0.0; 2]), g1.get(i).copied().unwrap_or([0.0; 2]));
        let mut peak = 0f32;
        for (j, f) in buf.as_chunks::<2>().0.iter().enumerate() {
            let t = j as f32 / n as f32;
            let (l, r) = (f[0] * (a[0] + (b[0] - a[0]) * t), f[1] * (a[1] + (b[1] - a[1]) * t));
            out[0][j] += l;
            out[1][j] += r;
            peak = peak.max(l.abs()).max(r.abs());
        }
        if let Some(p) = &mut peaks {
            p[i] = p[i].max(peak);
        }
    }
}
