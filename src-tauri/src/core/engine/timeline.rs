// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Which part of the song is heard at which moment.
//!
//! Playback runs along an endless line `u`, counted in song frames. Loops never
//! rewind it: each pass adds another span that points back into the song. A
//! second map says which `u` belongs to each output sample, and carries the
//! speed. Everything that must stay together reads these two maps.
use std::collections::VecDeque;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Loop {
    pub start: i64,
    pub end: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct Span {
    pub u: i64,
    pub song: i64,
}

#[derive(Debug, Clone, Copy)]
struct Knot {
    k: i64,
    u: f64,
    rate: f64,
}

pub struct Timeline {
    spans: VecDeque<Span>,
    knots: VecDeque<Knot>,
    /// `u` is decided up to here; later loop changes only affect what follows.
    decided: i64,
    known: i64,
}

impl Timeline {
    /// Output sample 0 plays `song`. Moments before it run up to it at `rate`.
    pub fn new(song: i64, rate: f64, lead: i64) -> Self {
        Self {
            spans: VecDeque::from([Span { u: 0, song }]),
            knots: VecDeque::from([Knot { k: -lead, u: -(lead as f64) * rate, rate }]),
            decided: 0,
            known: lead,
        }
    }

    /// Fixes the speed for output samples up to `k`.
    pub fn extend(&mut self, k: i64, rate: f64) {
        if k <= self.known {
            return;
        }
        let last = self.knots[self.knots.len() - 1];
        if last.rate != rate {
            self.knots.push_back(Knot { k: self.known, u: last.u + (self.known - last.k) as f64 * last.rate, rate });
        }
        self.known = k;
    }

    /// Lays out loop passes up to `u`.
    pub fn decide(&mut self, u: i64, looped: Option<Loop>) {
        while self.decided < u {
            let last = self.spans[self.spans.len() - 1];
            if let Some(l) = looped {
                let at = last.song + (self.decided - last.u);
                if at <= l.end {
                    let end = self.decided + (l.end - at);
                    if end <= u {
                        self.spans.push_back(Span { u: end, song: l.start });
                        self.decided = end.max(self.decided + 1);
                        continue;
                    }
                }
            }
            self.decided = u;
        }
    }

    pub fn at(&self, k: i64) -> f64 {
        let i = self.knots.partition_point(|n| n.k <= k).saturating_sub(1);
        let n = self.knots[i];
        n.u + (k - n.k) as f64 * n.rate
    }

    pub fn rate_at(&self, k: i64) -> f64 {
        self.knots[self.knots.partition_point(|n| n.k <= k).saturating_sub(1)].rate
    }

    pub fn song_at(&self, u: f64) -> f64 {
        let s = self.spans[self.span_index(u.floor() as i64)];
        s.song as f64 + (u - s.u as f64)
    }

    fn span_index(&self, u: i64) -> usize {
        self.spans.partition_point(|s| s.u <= u).saturating_sub(1)
    }

    /// How many loop passes begin in (from, to].
    pub fn passes(&self, from: f64, to: f64) -> u32 {
        self.spans.iter().skip(1).filter(|s| s.u as f64 > from && s.u as f64 <= to).count() as u32
    }

    /// The pieces of song behind [from, to), as (u, song position, length, next pass).
    pub fn pieces(&self, from: i64, to: i64) -> impl Iterator<Item = (i64, i64, i64, Option<Span>)> + '_ {
        let mut u = from;
        std::iter::from_fn(move || {
            if u >= to {
                return None;
            }
            let i = self.span_index(u);
            let (s, next) = (self.spans[i], self.spans.get(i + 1).copied());
            let end = next.map_or(to, |n| n.u.min(to)).max(u + 1);
            let out = (u, s.song + (u - s.u), end - u, next);
            u = end;
            Some(out)
        })
    }

    /// Drops what is no longer needed.
    pub fn forget(&mut self, k: i64, u: i64) {
        while self.knots.len() > 1 && self.knots[1].k <= k {
            self.knots.pop_front();
        }
        while self.spans.len() > 1 && self.spans[1].u <= u {
            self.spans.pop_front();
        }
    }
}
