// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Decides what to practise next and how fast. Knows nothing about sound,
//! windows or storage, so every rule in here can be tested on its own.
use serde::{Deserialize, Serialize};

use super::analysis::coach::{HeardBar, Passage};

/// One time through a stretch of the song.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub id: String,
    pub start: f64,
    pub end: f64,
    pub speed: f64,
    pub clean: bool,
    /// None when the player marked it by hand.
    pub score: Option<f32>,
    pub bars: Vec<HeardBar>,
    /// Milliseconds since 1970.
    pub at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Passage,
    /// One or two bars that keep going wrong.
    Focus,
    /// Two learned passages in a row.
    Join,
    /// A learned passage, played once after some days.
    Review,
    Whole,
    /// Chosen by the player.
    Own,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub kind: Kind,
    pub start: f64,
    pub end: f64,
    pub speed: f64,
}

/// A passage and how far the player is with it.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stretch {
    #[serde(flatten)]
    pub passage: Passage,
    /// Fastest clean time through, 0 when there is none.
    pub best: f64,
    pub learned: bool,
    /// Learned, but long enough ago to check it again.
    pub due: bool,
    pub tries: u32,
}

const DAY: i64 = 86_400_000;
/// Days until the next check, by how many days it was clean at full speed.
const GAPS: [i64; 5] = [1, 3, 7, 16, 35];
/// Clean times through at the goal before a passage counts as learned.
const SURE: usize = 2;
const NEAR: f64 = 0.06;
const SLOWEST: f64 = 0.4;

pub fn round(speed: f64) -> f64 {
    (speed * 20.0).round() / 20.0
}

fn at_goal(a: &Attempt, goal: f64) -> bool {
    a.clean && a.speed >= goal - 0.001
}

fn covers(a: &Attempt, start: f64, end: f64) -> bool {
    a.start <= start + NEAR && a.end >= end - NEAR
}

fn class(p: &[Passage], i: usize) -> usize {
    p[i].same_as.unwrap_or(i)
}

pub fn road(passages: &[Passage], attempts: &[Attempt], goal: f64, now: i64) -> Vec<Stretch> {
    passages
        .iter()
        .enumerate()
        .map(|(i, p)| {
            // Learning a passage once counts for every place it comes back.
            let mine: Vec<&Attempt> = attempts
                .iter()
                .filter(|a| (0..passages.len()).any(|j| class(passages, j) == class(passages, i) && covers(a, passages[j].start, passages[j].end)))
                .collect();
            let full: Vec<i64> = mine.iter().filter(|a| at_goal(a, goal)).map(|a| a.at).collect();
            let mut days: Vec<i64> = full.iter().map(|t| t / DAY).collect();
            days.sort_unstable();
            days.dedup();
            let learned = full.len() >= SURE;
            let gap = GAPS[days.len().clamp(1, GAPS.len()) - 1];
            Stretch {
                passage: p.clone(),
                best: mine.iter().filter(|a| a.clean).map(|a| a.speed).fold(0.0, f64::max),
                learned,
                due: learned && !p.rest && full.iter().max().is_some_and(|t| now - t >= gap * DAY),
                tries: mine.len() as u32,
            }
        })
        .collect()
}

/// Where to begin with a passage: slow enough to get it right first time.
pub fn first_speed(load: f32, goal: f64) -> f64 {
    round(goal * (0.85 - f64::from(load) * 0.9).clamp(0.5, 0.8)).max(SLOWEST)
}

/// Neighbours that are both learned, but not yet played in one go.
fn joins(road: &[Stretch], attempts: &[Attempt], goal: f64) -> Vec<(usize, usize)> {
    let p: Vec<Passage> = road.iter().map(|s| s.passage.clone()).collect();
    let key = |i: usize| (class(&p, i), class(&p, i + 1));
    let pairs: Vec<usize> = (0..p.len().saturating_sub(1)).filter(|i| !p[*i].rest && !p[i + 1].rest).collect();
    let mut seen = Vec::new();
    let mut out = Vec::new();
    for &i in &pairs {
        if seen.contains(&key(i)) {
            continue;
        }
        seen.push(key(i));
        let done = pairs.iter().filter(|j| key(**j) == key(i)).any(|j| attempts.iter().any(|a| at_goal(a, goal) && covers(a, p[*j].start, p[j + 1].end)));
        if !done {
            out.push((i, i + 1));
        }
    }
    out
}

fn whole(road: &[Stretch]) -> Option<(f64, f64)> {
    let mut live = road.iter().filter(|s| !s.passage.rest);
    let first = live.next()?;
    Some((first.passage.start, live.next_back().unwrap_or(first).passage.end))
}

/// The next thing to practise. None once the whole song has been played clean
/// at the goal and nothing is due for a check.
pub fn next(road: &[Stretch], attempts: &[Attempt], goal: f64) -> Option<Step> {
    let step = |kind, i: usize, j: usize, speed: f64| Step { kind, start: road[i].passage.start, end: road[j].passage.end, speed: round(speed).clamp(SLOWEST, 2.0) };
    let own = |i: &usize| road[*i].passage.same_as.is_none() && !road[*i].passage.rest;
    if let Some(i) = (0..road.len()).filter(own).find(|i| road[*i].due) {
        return Some(step(Kind::Review, i, i, goal));
    }
    // What was begun comes first, then the hardest.
    let open: Vec<usize> = (0..road.len()).filter(own).filter(|i| !road[*i].learned).collect();
    let pick = open.iter().copied().max_by(|a, b| {
        let begun = |i: usize| road[i].tries > 0;
        begun(*a).cmp(&begun(*b)).then(road[*a].passage.load.total_cmp(&road[*b].passage.load)).then(b.cmp(a))
    });
    // Two learned neighbours are joined while they are fresh.
    if let Some((i, j)) = joins(road, attempts, goal).into_iter().find(|(i, j)| road[*i].learned && road[*j].learned) {
        return Some(step(Kind::Join, i, j, goal * 0.85));
    }
    if let Some(i) = pick {
        let s = &road[i];
        let speed = if s.best > 0.0 { s.best.min(goal) } else { first_speed(s.passage.load, goal) };
        return Some(step(Kind::Passage, i, i, speed));
    }
    let (start, end) = whole(road)?;
    if attempts.iter().any(|a| at_goal(a, goal) && covers(a, start, end)) {
        return None;
    }
    Some(Step { kind: Kind::Whole, start, end, speed: round(goal * 0.9).max(SLOWEST) })
}

/// Playing time still needed if every time through were clean, in seconds.
pub fn least_left(road: &[Stretch], attempts: &[Attempt], goal: f64, bar: f64) -> f64 {
    let climb = |from: f64, length: f64, sure: u32| {
        let mut speed = from;
        let mut total = 0.0;
        while speed < goal - 0.001 {
            total += (length + bar) / speed;
            speed = round(speed + 0.1).min(goal);
        }
        total + f64::from(sure) * (length + bar) / goal
    };
    let mut total = 0.0;
    for s in road.iter().filter(|s| s.passage.same_as.is_none() && !s.passage.rest && !s.learned) {
        let from = if s.best > 0.0 { s.best.min(goal) } else { first_speed(s.passage.load, goal) };
        total += climb(from, s.passage.end - s.passage.start, SURE as u32);
    }
    for (i, j) in joins(road, attempts, goal) {
        total += climb(round(goal * 0.85), road[j].passage.end - road[i].passage.start, 1);
    }
    if let Some((a, b)) = whole(road)
        && !attempts.iter().any(|x| at_goal(x, goal) && covers(x, a, b))
    {
        total += climb(round(goal * 0.9), b - a, 1);
    }
    total
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    /// Clean: the next one is faster.
    Faster,
    /// Clean at the goal, once more to be sure.
    Sure,
    Learned,
    /// A slip: the same again.
    Again,
    /// Twice wrong: slower.
    Slower,
    /// The same bar went wrong twice: that bar alone.
    Focus,
    /// The bar is right again: back to the whole passage.
    Back,
}

/// Climbs from a comfortable speed to the goal.
#[derive(Debug, Clone, PartialEq)]
pub struct Ladder {
    pub kind: Kind,
    pub start: f64,
    pub end: f64,
    pub speed: f64,
    pub goal: f64,
    /// The bars practised alone just now.
    pub focus: Option<(f64, f64)>,
    pub tries: u32,
    misses: u32,
    cleans: u32,
    /// The bar that went wrong last time.
    weak: Option<f64>,
}

impl Ladder {
    pub fn new(s: Step, goal: f64) -> Self {
        Self { kind: s.kind, start: s.start, end: s.end, speed: s.speed, goal, focus: None, tries: 0, misses: 0, cleans: 0, weak: None }
    }

    /// What to play now.
    pub fn range(&self) -> (f64, f64) {
        self.focus.unwrap_or((self.start, self.end))
    }

    /// `bars` are the bars of the whole song.
    pub fn add(&mut self, clean: bool, score: Option<f32>, heard: &[HeardBar], bars: &[(f64, f64)]) -> Verdict {
        self.tries += 1;
        if clean {
            self.misses = 0;
            self.cleans += 1;
            if self.focus.is_some() {
                if self.cleans < 2 {
                    return Verdict::Sure;
                }
                (self.focus, self.cleans, self.weak) = (None, 0, None);
                return Verdict::Back;
            }
            if self.speed >= self.goal - 0.001 {
                let need = if self.kind == Kind::Passage || self.kind == Kind::Own { SURE as u32 } else { 1 };
                return if self.cleans >= need { Verdict::Learned } else { Verdict::Sure };
            }
            self.cleans = 0;
            self.speed = round(self.speed + if score.is_some_and(|s| s >= 0.9) { 0.1 } else { 0.05 }).min(self.goal);
            return Verdict::Faster;
        }
        self.cleans = 0;
        self.misses += 1;
        let worst = heard.iter().min_by(|a, b| a.score.total_cmp(&b.score)).filter(|b| b.score < super::analysis::coach::PASS).map(|b| b.start);
        let same = worst.is_some_and(|w| self.weak.is_some_and(|x| (w - x).abs() < NEAR));
        self.weak = worst;
        if same && self.focus.is_none() {
            let (from, to) = self.range();
            let inside: Vec<&(f64, f64)> = bars.iter().filter(|b| b.0 > from - NEAR && b.1 < to + NEAR).collect();
            let i = inside.iter().position(|b| worst.is_some_and(|w| (b.0 - w).abs() < NEAR));
            if let Some(i) = i.filter(|_| inside.len() >= 3) {
                // With the bar after it, because the way out is part of the difficulty.
                let j = (i + 1).min(inside.len() - 1);
                self.focus = Some((inside[i].0, inside[j].1));
                self.misses = 0;
                return Verdict::Focus;
            }
        }
        if self.misses >= 2 {
            self.misses = 0;
            let slower = round(self.speed - 0.1).max(SLOWEST);
            if slower < self.speed {
                self.speed = slower;
                return Verdict::Slower;
            }
        }
        Verdict::Again
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_700_000_000_000;

    fn song() -> Vec<Passage> {
        // Verse, hard bit, verse again, rest, end.
        [(0.2, None, false), (0.6, None, false), (0.2, Some(0), false), (0.0, None, true), (0.3, None, false)]
            .iter()
            .enumerate()
            .map(|(i, (load, same_as, rest))| Passage { start: i as f64 * 8.0, end: i as f64 * 8.0 + 8.0, load: *load, why: None, rest: *rest, same_as: *same_as })
            .collect()
    }
    fn bars() -> Vec<(f64, f64)> {
        (0..20).map(|i| (f64::from(i) * 2.0, f64::from(i) * 2.0 + 2.0)).collect()
    }
    fn did(s: &Step, clean: bool, at: i64) -> Attempt {
        Attempt { id: String::new(), start: s.start, end: s.end, speed: s.speed, clean, score: None, bars: vec![], at }
    }
    fn hear(bad: Option<usize>) -> Vec<HeardBar> {
        (0..4).map(|i| HeardBar { start: i as f64 * 2.0, end: i as f64 * 2.0 + 2.0, score: if Some(i) == bad { 0.2 } else { 0.95 }, notes: None, late_ms: None }).collect()
    }

    /// Plays every step clean until there is nothing left.
    fn play_all(goal: f64, now: i64) -> (Vec<Attempt>, Vec<Kind>) {
        let (p, mut done, mut kinds) = (song(), Vec::new(), Vec::new());
        for _ in 0..200 {
            let Some(s) = next(&road(&p, &done, goal, now), &done, goal) else { return (done, kinds) };
            kinds.push(s.kind);
            let mut l = Ladder::new(s, goal);
            loop {
                let (start, end) = l.range();
                done.push(did(&Step { start, end, speed: l.speed, ..s }, true, now));
                if l.add(true, Some(0.95), &[], &bars()) == Verdict::Learned {
                    break;
                }
            }
        }
        panic!("the plan never ends: {kinds:?}");
    }

    #[test]
    fn the_plan_starts_hard_joins_what_is_learned_and_ends_with_the_song() {
        let p = song();
        let first = next(&road(&p, &[], 1.0, NOW), &[], 1.0).unwrap();
        assert_eq!((first.kind, first.start), (Kind::Passage, 8.0), "the hardest first");
        assert!((0.5..=0.6).contains(&first.speed), "{}", first.speed);
        for goal in [0.7, 1.0, 1.15] {
            let (done, kinds) = play_all(goal, NOW);
            // Three different passages by difficulty, 0-1 and 1-2 joined, then all of it.
            assert_eq!(kinds, [Kind::Passage, Kind::Passage, Kind::Passage, Kind::Join, Kind::Join, Kind::Whole], "goal {goal}");
            assert!(road(&p, &done, goal, NOW).iter().all(|s| s.learned || s.passage.rest), "the repeat is learned too");
            assert_eq!(least_left(&road(&p, &done, goal, NOW), &done, goal, 2.0), 0.0);
        }
    }

    #[test]
    fn a_higher_goal_opens_the_song_again() {
        let (done, _) = play_all(0.8, NOW);
        let s = next(&road(&song(), &done, 1.0, NOW), &done, 1.0).unwrap();
        assert_eq!((s.kind, s.speed), (Kind::Passage, 0.8), "from where the player already is");
    }

    #[test]
    fn learned_passages_come_back_later_and_later() {
        let (mut done, _) = play_all(1.0, NOW);
        assert!(next(&road(&song(), &done, 1.0, NOW + DAY / 2), &done, 1.0).is_none(), "done for today");
        let mut day = NOW;
        for gap in GAPS {
            let early = next(&road(&song(), &done, 1.0, day + (gap - 1) * DAY), &done, 1.0);
            assert!(early.is_none(), "nothing yet after {} days", gap - 1);
            day += gap * DAY;
            let mut n = 0;
            while let Some(s) = next(&road(&song(), &done, 1.0, day), &done, 1.0) {
                assert_eq!((s.kind, s.speed), (Kind::Review, 1.0));
                done.push(did(&s, true, day));
                n += 1;
                assert!(n < 10);
            }
            assert_eq!(n, 3);
        }
    }

    #[test]
    fn the_ladder_climbs_slips_and_steps_down() {
        let s = Step { kind: Kind::Passage, start: 0.0, end: 8.0, speed: 0.6 };
        let mut l = Ladder::new(s, 0.75);
        assert_eq!((l.add(true, Some(0.95), &[], &bars()), l.speed), (Verdict::Faster, 0.7));
        assert_eq!((l.add(true, Some(0.75), &[], &bars()), l.speed), (Verdict::Faster, 0.75));
        assert_eq!(l.add(true, None, &[], &bars()), Verdict::Sure);
        assert_eq!(l.add(false, None, &[], &bars()), Verdict::Again, "one slip is no reason to slow down");
        assert_eq!((l.add(false, None, &[], &bars()), l.speed), (Verdict::Slower, 0.65));
        for _ in 0..30 {
            l.add(false, None, &[], &bars());
        }
        assert_eq!(l.speed, SLOWEST);
        l.speed = 0.75;
        assert_eq!(l.add(true, None, &[], &bars()), Verdict::Sure);
        assert_eq!(l.add(true, None, &[], &bars()), Verdict::Learned);
    }

    #[test]
    fn a_bar_that_fails_twice_is_practised_alone() {
        let mut l = Ladder::new(Step { kind: Kind::Passage, start: 0.0, end: 8.0, speed: 0.6 }, 1.0);
        assert_eq!(l.add(false, Some(0.7), &hear(Some(2)), &bars()), Verdict::Again);
        assert_eq!(l.add(false, Some(0.7), &hear(Some(2)), &bars()), Verdict::Focus);
        assert_eq!((l.range(), l.speed), ((4.0, 8.0), 0.6));
        assert_eq!(l.add(true, Some(0.9), &[], &bars()), Verdict::Sure);
        assert_eq!(l.add(true, Some(0.9), &[], &bars()), Verdict::Back);
        assert_eq!((l.range(), l.speed), ((0.0, 8.0), 0.6));
        // Different bars each time: slower instead.
        l.add(false, Some(0.7), &hear(Some(0)), &bars());
        assert_eq!(l.add(false, Some(0.7), &hear(Some(1)), &bars()), Verdict::Slower);
    }
}
