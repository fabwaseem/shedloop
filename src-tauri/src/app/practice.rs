// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Counts what was really played, without being asked to.
use std::time::Instant;

use crate::core::engine::player::State;
use crate::db::store::Practice;
use crate::db::{Db, now_ms};
use crate::error::Result;

#[derive(Default)]
pub struct Tracker {
    now: Option<Practice>,
    last: Option<Instant>,
    passes: u32,
}

/// Shorter than this is trying things out, not practice.
const LEAST: f64 = 5.0;

impl Tracker {
    /// A different song or loop begins. What came before is written down.
    pub fn switch(&mut self, song: Option<(String, String)>, looped: Option<(String, String)>, db: &Db) -> Result<()> {
        self.save(db)?;
        self.now = song.map(|(song_id, title)| Practice {
            song_id,
            title,
            loop_id: looped.as_ref().map(|l| l.0.clone()),
            loop_name: looped.map(|l| l.1),
            started: now_ms(),
            seconds: 0.0,
            passes: 0,
            speed_from: 0.0,
            speed_to: 0.0,
        });
        self.last = None;
        self.passes = 0;
        Ok(())
    }

    pub fn save(&mut self, db: &Db) -> Result<()> {
        if let Some(p) = &mut self.now {
            if p.seconds >= LEAST {
                db.add_practice(p)?;
                (p.seconds, p.passes, p.speed_from, p.speed_to) = (0.0, 0, 0.0, 0.0);
            }
            if p.seconds == 0.0 {
                p.started = now_ms();
            }
        }
        Ok(())
    }

    pub fn heard(&mut self, s: &State, db: &Db) -> Result<()> {
        let Some(p) = &mut self.now else { return Ok(()) };
        if !s.playing || s.counting_in {
            let long = self.last.is_some_and(|l| l.elapsed().as_secs() > 300);
            if long {
                self.last = None;
                return self.save(db);
            }
            return Ok(());
        }
        let t = Instant::now();
        if p.seconds == 0.0 {
            p.started = now_ms();
        }
        // After a pause the gap is long and does not count.
        let dt = self.last.map_or(0.0, |l| (t - l).as_secs_f64());
        if dt < 0.3 {
            p.seconds += dt;
        }
        self.last = Some(t);
        if s.passes > self.passes {
            p.passes += s.passes - self.passes;
        }
        self.passes = s.passes;
        if p.speed_from == 0.0 {
            (p.speed_from, p.speed_to) = (s.speed, s.speed);
        }
        p.speed_from = p.speed_from.min(s.speed);
        p.speed_to = p.speed_to.max(s.speed);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_real_playing_time_is_written() {
        let db = Db::memory();
        let mut t = Tracker::default();
        t.switch(Some(("a".into(), "Song".into())), Some(("l".into(), "Riff".into())), &db).unwrap();
        let play = |speed, passes| State { playing: true, speed, passes, ..State::default() };
        t.heard(&play(0.7, 0), &db).unwrap();
        t.heard(&play(0.75, 2), &db).unwrap();
        t.switch(None, None, &db).unwrap();
        assert!(db.history(0).unwrap().is_empty(), "a moment is not practice");

        t.switch(Some(("a".into(), "Song".into())), Some(("l".into(), "Riff".into())), &db).unwrap();
        t.heard(&play(0.7, 0), &db).unwrap();
        t.now.as_mut().unwrap().seconds = 30.0;
        t.heard(&play(0.85, 6), &db).unwrap();
        t.heard(&State::default(), &db).unwrap();
        t.switch(None, None, &db).unwrap();
        let h = &db.history(0).unwrap()[0];
        assert!((h.seconds - 30.0).abs() < 0.5);
        assert_eq!((h.passes, h.speed_from, h.speed_to, h.loop_name.as_deref()), (6, 0.7, 0.85, Some("Riff")));
    }
}
