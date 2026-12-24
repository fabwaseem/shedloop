// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Runs the practice coach: plays a passage, listens, decides, plays the next.
//! One thread for each session. It holds the microphone only while it runs.
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::{App, AppEvent, lock};
use crate::core::analysis::coach::{self as ear, Heard, HeardBar, Part, Passage, Reference, passages};
use crate::core::audio::mic::{self, Input, Mic};
use crate::core::audio::pcm::Pcm;
use crate::core::audio::resample::Resampler;
use crate::core::coach::{Attempt, Kind, Ladder, Step, Stretch, Verdict, first_speed, least_left, next, road};
use crate::core::engine::Mix;
use crate::core::engine::player::{Order, State};
use crate::core::separate::stem_path;
use crate::core::{RATE, SR};
use crate::db::store::Coached;
use crate::db::{new_id, now_ms};
use crate::error::{AppError, Result};

/// The player's own part in the mix.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Guide {
    Off,
    Quiet,
    Full,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wish {
    pub id: String,
    /// "vocals", "drums", "bass", "other" or "mix".
    pub part: String,
    pub guide: Guide,
    pub listen: bool,
    /// A stretch the player chose. The plan decides when None.
    pub range: Option<(f64, f64)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// The part is played for the player to hear first.
    Demo,
    Playing,
    /// Working out how it went.
    Checking,
    /// Waiting for the player's own verdict.
    Asking,
    /// This step is finished; waits for the player to go on.
    Between,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub song_id: String,
    pub part: String,
    pub listen: bool,
    pub phase: Phase,
    pub kind: Kind,
    pub start: f64,
    pub end: f64,
    /// The whole passage, when only a bar of it is played.
    pub passage: (f64, f64),
    pub speed: f64,
    pub goal: f64,
    pub tries: u32,
    pub verdict: Option<Verdict>,
    pub last: Option<Attempt>,
    /// The listener heard nothing, or heard the song itself.
    pub silent: bool,
    pub bleed: bool,
    pub next: Option<Step>,
}

/// What the window shows before anything starts.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub goal: f64,
    pub road: Vec<Stretch>,
    pub attempts: Vec<Attempt>,
    pub next: Option<Step>,
    pub least_seconds: f64,
}

/// One song in progress, for the list of what to practise today.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Learning {
    pub song_id: String,
    pub title: String,
    pub part: String,
    pub goal: f64,
    pub learned: usize,
    /// Learned a while ago and worth a check today.
    pub due: usize,
    pub passages: usize,
    pub last: i64,
}

enum Msg {
    Began(Instant),
    Ended,
    Mark(bool),
    Speed(f64),
    /// Skip the demonstration, or go on to the next step.
    On,
    Stop,
}

pub struct Session {
    tx: Sender<Msg>,
    range_end: Arc<Mutex<f64>>,
    now: Arc<Mutex<(f64, bool)>>,
    part: Option<usize>,
    guide: Guide,
}

impl Session {
    pub fn began(&self, at: Instant) {
        let _ = self.tx.send(Msg::Began(at));
    }
    pub fn heard(&self, s: &State) {
        if !s.playing && s.position >= *lock(&self.range_end) - 0.05 {
            let _ = self.tx.send(Msg::Ended);
        }
    }
    pub fn end(&self) {
        let _ = self.tx.send(Msg::Stop);
    }
    pub fn mark(&self, clean: bool) {
        let _ = self.tx.send(Msg::Mark(clean));
    }
    pub fn speed(&self, to: f64) {
        let _ = self.tx.send(Msg::Speed(to));
    }
    pub fn go_on(&self) {
        let _ = self.tx.send(Msg::On);
    }
    /// The player's mix, with the coach's speed and the player's part as chosen.
    pub fn shape(&self, mix: &Mix) -> Mix {
        let (speed, demo) = *lock(&self.now);
        shape(mix, self.part, self.guide, speed, demo)
    }
}

fn shape(mix: &Mix, part: Option<usize>, guide: Guide, speed: f64, demo: bool) -> Mix {
    let mut m = Mix { speed, count_in: true, count_in_bars: 1, ..mix.clone() };
    let Some(p) = part else { return m };
    for (i, c) in m.channels.iter_mut().enumerate() {
        c.solo = false;
        if i == p {
            c.mute = guide == Guide::Off && !demo;
            c.level = if demo || guide == Guide::Full { c.level.max(1.0) } else { 0.3 };
        } else if demo {
            c.level *= 0.35;
        }
    }
    m
}

#[derive(Default)]
struct Sound {
    x: Vec<f32>,
    first: Option<Instant>,
}

pub fn part_of(name: &str) -> Result<(Part, Option<usize>)> {
    Ok(match name {
        "vocals" => (Part::Voice, Some(0)),
        "drums" => (Part::Drums, Some(1)),
        "bass" => (Part::Bass, Some(2)),
        "other" => (Part::Other, Some(3)),
        "mix" => (Part::Mix, None),
        _ => return Err(AppError::invalid("That part does not exist.")),
    })
}

/// What a set of passages depends on, in a few characters.
fn source(parts: &impl Serialize) -> Result<String> {
    let hash = serde_json::to_vec(parts)?.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3));
    Ok(format!("1-{hash:016x}"))
}

struct Material {
    bars: Vec<(f64, f64)>,
    goal: f64,
    passages: Vec<Passage>,
    source: String,
}

impl App {
    fn reference(&self, id: &str, part: &str, source: &str) -> Result<Arc<Reference>> {
        let key = format!("{id} {part} {source}");
        if let Some((k, r)) = lock(&self.reference).as_ref()
            && *k == key
        {
            return Ok(r.clone());
        }
        let (kind, stem) = part_of(part)?;
        let dir = self.song_dir(id)?;
        let path = match stem {
            Some(i) => stem_path(&dir, i),
            None => dir.join("song.wav"),
        };
        let r = Arc::new(Reference::measure(&Pcm::open(&path)?.mono(), kind));
        *lock(&self.reference) = Some((key, r.clone()));
        Ok(r)
    }

    /// Reads the part once and keeps what was found.
    fn material(&self, id: &str, part: &str) -> Result<Material> {
        let (_, stem) = part_of(part)?;
        let song = self.db.song(id)?;
        if stem.is_some() && song.stems == "none" {
            return Err(AppError::new("no_stems", "This song is still one recording.", "Separate the parts first, then choose the one you play."));
        }
        let d = self.db.doc(id)?;
        let grid = d.grid();
        let mut downs: Vec<f64> = grid.iter().filter(|b| b.down).map(|b| b.frame as f64 / SR).collect();
        if let [.., a, b] = grid[..] {
            // The last bar has no downbeat after it.
            let end = (b.frame * 2 - a.frame) as f64 / SR;
            if downs.last().is_some_and(|l| end - l > 0.5) {
                downs.push(end.min(song.seconds));
            }
        }
        let bars: Vec<(f64, f64)> = downs.windows(2).map(|w| (w[0], w[1])).filter(|b| b.1 - b.0 > 0.2).collect();
        if bars.len() < 2 {
            return Err(AppError::new("no_bars", "The coach needs to know where the bars are.", "Set the tempo and the first beat in the Song tab, then come back."));
        }
        let sections: Vec<f64> = d.sections.iter().map(|s| s.start).collect();
        let source = source(&(&d.analysis.beats, d.analysis.beats_per_bar, d.analysis.first_down, &sections, &song.stems))?;
        let (goal, kept) = self.db.coach(id, part, &source)?;
        let list = match kept {
            Some(p) if !p.is_empty() => p,
            _ => {
                let p = passages(&*self.reference(id, part, &source)?, &bars, &sections);
                self.db.set_passages(id, part, &source, &p)?;
                p
            }
        };
        Ok(Material { bars, goal, passages: list, source })
    }

    pub fn coach_overview(&self, id: &str, part: &str) -> Result<Overview> {
        let m = self.material(id, part)?;
        let attempts = self.db.attempts(id, part)?;
        let road = road(&m.passages, &attempts, m.goal, now_ms());
        let bar = m.bars.iter().map(|b| b.1 - b.0).sum::<f64>() / m.bars.len() as f64;
        Ok(Overview { goal: m.goal, next: next(&road, &attempts, m.goal), least_seconds: least_left(&road, &attempts, m.goal, bar), road, attempts })
    }

    pub fn learning(&self) -> Result<Vec<Learning>> {
        let mut all = Vec::new();
        for Coached { song: song_id, title, part, goal, passages } in self.db.coached()? {
            let attempts = self.db.attempts(&song_id, &part)?;
            let road = road(&passages, &attempts, goal, now_ms());
            let own: Vec<&Stretch> = road.iter().filter(|s| !s.passage.rest && s.passage.same_as.is_none()).collect();
            all.push(Learning {
                learned: own.iter().filter(|s| s.learned).count(),
                due: own.iter().filter(|s| s.due).count(),
                passages: own.len(),
                last: attempts.iter().map(|a| a.at).max().unwrap_or(0),
                song_id,
                title,
                part,
                goal,
            });
        }
        // What is about to be forgotten comes first.
        all.sort_by_key(|l| (l.due == 0, l.learned == l.passages, -l.last));
        Ok(all)
    }

    pub fn start_coach(self: &Arc<Self>, w: Wish) -> Result<()> {
        if lock(&self.recording).is_some() {
            return Err(AppError::invalid("Stop the recording first."));
        }
        if !self.is_open(&w.id) {
            return Err(AppError::invalid("Open the song first."));
        }
        self.stop_tuner();
        self.stop_coach();
        let m = self.material(&w.id, &w.part)?;
        let first = self.first_step(&w, &m)?.ok_or_else(|| AppError::invalid("Everything in this song is learned. Raise the goal, or choose a passage yourself."))?;
        let stem = part_of(&w.part)?.1;
        let sound = Arc::new(Mutex::new(Sound::default()));
        let (tx, rx) = channel();
        let mic = if w.listen && stem.is_some() { Some(self.open_ear(&sound, tx.clone())?) } else { None };
        let (range_end, now) = (Arc::new(Mutex::new(f64::MAX)), Arc::new(Mutex::new((first.speed, false))));
        let run = Run { app: self.clone(), stem, m, sound, mic, rx, range_end: range_end.clone(), now: now.clone(), delay: None, warned: false, ladder: Ladder::new(first, 1.0), view: None, w: w.clone() };
        *lock(&self.coach) = Some(Session { tx, range_end, now, part: stem, guide: w.guide });
        std::thread::Builder::new().name("coach".into()).spawn(move || run.go(first))?;
        Ok(())
    }

    fn first_step(&self, w: &Wish, m: &Material) -> Result<Option<Step>> {
        let attempts = self.db.attempts(&w.id, &w.part)?;
        let road = road(&m.passages, &attempts, m.goal, now_ms());
        let Some((start, end)) = w.range else { return Ok(next(&road, &attempts, m.goal)) };
        // Whole bars, so that the count leads in and the ear can compare.
        let inside: Vec<&(f64, f64)> = m.bars.iter().filter(|b| b.1 > start + 0.1 && b.0 < end - 0.1).collect();
        let (Some(a), Some(b)) = (inside.first(), inside.last()) else { return Err(AppError::invalid("There are no bars in that stretch.")) };
        let (start, end) = (a.0, b.1);
        let best = attempts.iter().filter(|x| x.clean && x.start <= start + 0.06 && x.end >= end - 0.06).map(|x| x.speed).fold(0.0, f64::max);
        let load = road.iter().filter(|s| s.passage.start < end && s.passage.end > start).map(|s| s.passage.load).fold(0.0, f32::max);
        let speed = if best > 0.0 { best.min(m.goal) } else { first_speed(load, m.goal) };
        let kind = if road.iter().any(|s| (s.passage.start - start).abs() < 0.06 && (s.passage.end - end).abs() < 0.06) { Kind::Passage } else { Kind::Own };
        Ok(Some(Step { kind, start, end, speed }))
    }

    fn open_ear(self: &Arc<Self>, sound: &Arc<Mutex<Sound>>, tx: Sender<Msg>) -> Result<Mic> {
        let (kept, events) = (sound.clone(), self.events.clone());
        let rate = Arc::new(Mutex::new(0u32));
        let r = rate.clone();
        let (mut told, mut peak) = (Instant::now(), 0f32);
        let m = mic::open(
            self.settings()?.microphone,
            Box::new(move |i| match i {
                Input::Sound(x, at) => {
                    let rate = f64::from((*lock(&r)).max(8000));
                    peak = x.iter().fold(peak, |p, v| p.max(v.abs()));
                    let mut s = lock(&kept);
                    if s.first.is_none() {
                        s.first = Some(at.checked_sub(Duration::from_secs_f64(x.len() as f64 / rate)).unwrap_or(at));
                    }
                    if (s.x.len() as f64) < 1200.0 * rate {
                        s.x.extend_from_slice(&x);
                    }
                    if told.elapsed() > Duration::from_millis(80) {
                        events.send(AppEvent::CoachLevel { level: peak });
                        (told, peak) = (Instant::now(), 0.0);
                    }
                }
                Input::Lost => {
                    events.send(AppEvent::Problem {
                        error: AppError::new("microphone_lost", "The microphone was disconnected.", "Plug it in again, or go on without listening."),
                    });
                    let _ = tx.send(Msg::Stop);
                }
            }),
        )?;
        *lock(&rate) = m.rate;
        Ok(m)
    }

    /// Ends the session and gives the player its own settings back.
    pub fn stop_coach(&self) {
        let Some(s) = lock(&self.coach).take() else { return };
        s.end();
        self.order(Order::Pause);
        self.order(Order::Until(None));
        if let Some(o) = lock(&self.open).as_ref() {
            self.order(Order::Mix(Box::new(o.mix.clone())));
            self.order(Order::Loop(o.looped.map(super::jobs::to_loop)));
        }
        self.events.send(AppEvent::Coach { view: None });
    }
}

struct Run {
    app: Arc<App>,
    w: Wish,
    stem: Option<usize>,
    m: Material,
    sound: Arc<Mutex<Sound>>,
    mic: Option<Mic>,
    rx: Receiver<Msg>,
    range_end: Arc<Mutex<f64>>,
    now: Arc<Mutex<(f64, bool)>>,
    delay: Option<f64>,
    warned: bool,
    ladder: Ladder,
    view: Option<View>,
}

/// The session was stopped.
struct Stopped;

enum Outcome {
    Finished(Instant),
    Corrected(bool),
    Restart,
    Skipped,
}

impl Run {
    fn go(mut self, first: Step) {
        // Ready before the first time through is over.
        if self.mic.is_some()
            && let Err(e) = self.app.reference(&self.w.id, &self.w.part, &self.m.source)
        {
            self.app.events.send(AppEvent::Problem { error: e });
            self.app.stop_coach();
            return;
        }
        let r = self.steps(first);
        // Closes the microphone in any case.
        self.mic = None;
        if let Ok(Err(e)) = r {
            tracing::error!(error = %e, "coach");
            self.app.events.send(AppEvent::Problem { error: e });
            self.app.stop_coach();
        }
    }

    fn show(&mut self, phase: Phase, change: impl FnOnce(&mut View)) {
        let l = &self.ladder;
        let (start, end) = l.range();
        let before = self.view.take();
        let mut v = View {
            song_id: self.w.id.clone(),
            part: self.w.part.clone(),
            listen: self.mic.is_some(),
            phase,
            kind: if l.focus.is_some() { Kind::Focus } else { l.kind },
            start,
            end,
            passage: (l.start, l.end),
            speed: l.speed,
            goal: l.goal,
            tries: l.tries,
            verdict: None,
            last: None,
            silent: false,
            bleed: false,
            next: None,
        };
        if let Some(b) = before {
            (v.verdict, v.last, v.silent, v.bleed) = (b.verdict, b.last, b.silent, b.bleed);
        }
        change(&mut v);
        self.view = Some(v.clone());
        self.app.events.send(AppEvent::Coach { view: Some(Box::new(v)) });
    }

    fn steps(&mut self, first: Step) -> std::result::Result<Result<()>, Stopped> {
        let mut step = first;
        loop {
            self.ladder = Ladder::new(step, self.m.goal);
            self.view = None;
            if let Err(e) = self.label() {
                return Ok(Err(e));
            }
            let known = match self.app.db.attempts(&self.w.id, &self.w.part) {
                Ok(a) => a.iter().any(|a| a.start < step.end - 0.1 && a.end > step.start + 0.1),
                Err(e) => return Ok(Err(e)),
            };
            if !known && self.stem.is_some() {
                self.play(true, None)?;
            }
            if let Err(e) = self.climb()? {
                return Ok(Err(e));
            }
            // Learned. The next one waits until the player is ready.
            let n = match self.app.coach_overview(&self.w.id, &self.w.part) {
                Ok(o) => o.next,
                Err(e) => return Ok(Err(e)),
            };
            self.show(Phase::Between, |v| v.next = n);
            loop {
                match self.rx.recv().map_err(|_| Stopped)? {
                    Msg::Stop => return Err(Stopped),
                    Msg::On | Msg::Mark(true) => break,
                    _ => {}
                }
            }
            match n {
                Some(n) => step = n,
                None => {
                    self.app.stop_coach();
                    return Err(Stopped);
                }
            }
        }
    }

    /// Names the stretch in the practice history.
    fn label(&self) -> Result<()> {
        let bar = |t: f64| self.m.bars.iter().filter(|b| b.0 < t - 0.05).count();
        let l = &self.ladder;
        let (a, b) = (bar(l.start) + 1, bar(l.end));
        let name = if a == b { format!("Coach, bar {a}") } else { format!("Coach, bars {a} to {b}") };
        let title = self.app.db.song(&self.w.id)?.title;
        lock(&self.app.practice).switch(Some((self.w.id.clone(), title)), Some((format!("coach {a} {b}"), name)), &self.app.db)
    }

    /// Plays the current stretch once, with a bar of count-in.
    /// `last` is what the ear said before, while the player may still correct it.
    fn play(&mut self, demo: bool, last: Option<bool>) -> std::result::Result<Outcome, Stopped> {
        let (start, end) = self.ladder.range();
        let speed = self.ladder.speed;
        *lock(&self.now) = (speed, demo);
        *lock(&self.range_end) = end;
        *lock(&self.sound) = Sound::default();
        // Whatever the last time through still had to say is out of date.
        while let Ok(m) = self.rx.try_recv() {
            if matches!(m, Msg::Stop) {
                return Err(Stopped);
            }
        }
        let Some(mix) = lock(&self.app.open).as_ref().map(|o| o.mix.clone()) else { return Err(Stopped) };
        for o in [
            Order::Pause,
            Order::Take(None),
            Order::Trainer(None),
            Order::Loop(None),
            Order::Mix(Box::new(shape(&mix, self.stem, self.w.guide, speed, demo))),
            Order::Seek(start),
            Order::Until(Some(end)),
            Order::Play,
        ] {
            self.app.order(o);
        }
        self.show(if demo { Phase::Demo } else { Phase::Playing }, |_| ());
        let mut began = None;
        loop {
            match self.rx.recv().map_err(|_| Stopped)? {
                Msg::Stop => return Err(Stopped),
                Msg::Began(t) => began = Some(t),
                Msg::Ended => {
                    if let Some(t) = began {
                        return Ok(Outcome::Finished(t));
                    }
                }
                Msg::Speed(s) => {
                    self.ladder.speed = s;
                    return Ok(if demo { Outcome::Skipped } else { Outcome::Restart });
                }
                Msg::On if demo => return Ok(Outcome::Skipped),
                // "Again" also restarts a time through that went off the road.
                Msg::Mark(c) if !demo && (!c || last == Some(false)) => {
                    return Ok(if last == Some(!c) && (c || began.is_none()) { Outcome::Corrected(c) } else { Outcome::Restart });
                }
                _ => {}
            }
        }
    }

    fn climb(&mut self) -> std::result::Result<Result<()>, Stopped> {
        // What stood before the last verdict, in case the player disagrees.
        let mut undo: Option<(Ladder, Attempt)> = None;
        loop {
            let (start, end) = self.ladder.range();
            let speed = self.ladder.speed;
            let (clean, heard) = match self.play(false, undo.as_ref().map(|u| u.1.clean))? {
                Outcome::Skipped | Outcome::Restart => continue,
                Outcome::Corrected(c) => {
                    if let Some((ladder, mut a)) = undo.take() {
                        self.ladder = ladder;
                        a.clean = c;
                        a.score = None;
                        let v = self.ladder.add(c, None, &[], &self.m.bars);
                        if let Err(e) = self.app.db.save_attempt(&self.w.id, &self.w.part, &a) {
                            return Ok(Err(e));
                        }
                        self.tell(v, a);
                        if v == Verdict::Learned {
                            return Ok(Ok(()));
                        }
                    }
                    continue;
                }
                Outcome::Finished(began) => {
                    let heard = if self.mic.is_some() {
                        self.show(Phase::Checking, |_| ());
                        std::thread::sleep(Duration::from_millis(420));
                        match self.listen(began, start, end, speed) {
                            Ok(h) => Some(h),
                            Err(e) => return Ok(Err(e)),
                        }
                    } else {
                        None
                    };
                    match heard {
                        Some(h) if !h.silent => (h.clean, Some(h)),
                        h => {
                            let silent = h.is_some();
                            self.show(Phase::Asking, |v| (v.silent, v.verdict, v.last) = (silent, None, None));
                            (self.ask()?, None)
                        }
                    }
                }
            };
            let bars: Vec<HeardBar> = heard.as_ref().map(|h| h.bars.clone()).unwrap_or_default();
            let score = heard.as_ref().map(|h| h.score);
            let a = Attempt { id: new_id(), start, end, speed, clean, score, bars, at: now_ms() };
            if let Err(e) = self.app.db.save_attempt(&self.w.id, &self.w.part, &a) {
                return Ok(Err(e));
            }
            let before = self.ladder.clone();
            let v = self.ladder.add(clean, score, &a.bars, &self.m.bars);
            undo = score.is_some().then(|| (before, a.clone()));
            let bleed = heard.is_some_and(|h| h.bleed) && !self.warned;
            self.warned |= bleed;
            self.tell(v, a);
            if let Some(view) = &mut self.view {
                view.bleed = bleed;
            }
            if v == Verdict::Learned {
                return Ok(Ok(()));
            }
        }
    }

    fn tell(&mut self, v: Verdict, a: Attempt) {
        if let Some(view) = &mut self.view {
            (view.verdict, view.last, view.silent) = (Some(v), Some(a), false);
        }
    }

    fn ask(&mut self) -> std::result::Result<bool, Stopped> {
        loop {
            match self.rx.recv_timeout(Duration::from_secs(900)) {
                Ok(Msg::Mark(c)) => return Ok(c),
                Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => return Err(Stopped),
                Err(RecvTimeoutError::Timeout) => {
                    // Nobody is there; the microphone must not stay open.
                    self.app.stop_coach();
                    return Err(Stopped);
                }
                _ => {}
            }
        }
    }

    fn listen(&mut self, began: Instant, from: f64, to: f64, speed: f64) -> Result<Heard> {
        let rate = self.mic.as_ref().map_or(RATE, |m| m.rate);
        let s = std::mem::take(&mut *lock(&self.sound));
        let lead = s.first.map_or(0.0, |f| began.saturating_duration_since(f).as_secs_f64());
        // From a moment before the first note to just after the last one.
        let skip = ((lead - 0.25).max(0.0) * f64::from(rate)) as usize;
        let mut x = s.x.get(skip..).unwrap_or(&[]).to_vec();
        if rate != RATE {
            let stereo: Vec<f32> = x.iter().flat_map(|v| [*v, *v]).collect();
            let (mut r, mut out) = (Resampler::new(rate, RATE), Vec::new());
            r.push(&stereo, &mut out);
            r.flush(&mut out);
            x = out.as_chunks::<2>().0.iter().map(|f| f[0]).collect();
        }
        let r = self.app.reference(&self.w.id, &self.w.part, &self.m.source)?;
        let semitones = lock(&self.app.open).as_ref().map_or(0, |o| o.mix.semitones);
        let h = ear::judge(&r, &ear::Attempt { sound: &x, lead: (lead.min(0.25) * SR) as usize, from, to, speed, semitones, delay: self.delay }, &self.m.bars);
        if h.clean {
            self.delay = Some(h.delay_ms / 1000.0);
        }
        Ok(h)
    }
}
