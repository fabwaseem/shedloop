// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! What a player writes on a song. One document per song, so any edit can be
//! undone by saving the one before it.
use serde::{Deserialize, Serialize};

use crate::core::SR;
use crate::core::analysis::{Analysis, ChordSpan};
use crate::core::engine::{Beat, Trainer};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedLoop {
    pub id: String,
    pub name: String,
    pub start: f64,
    pub end: f64,
    /// 0 to 5, one of the cable colours.
    pub color: u8,
    pub trainer: Option<Trainer>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub start: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    /// Seconds into the song, or None for a note about the whole song.
    pub at: Option<f64>,
    pub text: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Doc {
    pub loops: Vec<SavedLoop>,
    pub sections: Vec<Section>,
    pub notes: Vec<Note>,
    pub analysis: Analysis,
    /// Set when the player corrected them, so a new measurement leaves them alone.
    pub beats_edited: bool,
    pub key_edited: bool,
    pub chords_edited: bool,
}

const MAX_TEXT: usize = 20_000;

impl Doc {
    pub fn check(&mut self, seconds: f64) -> Result<()> {
        let bad = |what: &str| Err(AppError::invalid(format!("{what} could not be saved.")));
        let time = |t: f64| t.is_finite() && (0.0..=seconds + 1.0).contains(&t);
        if self.loops.len() > 500 || self.sections.len() > 500 || self.notes.len() > 2000 {
            return bad("So many entries");
        }
        for l in &mut self.loops {
            l.end = l.end.min(seconds);
            if !time(l.start) || !time(l.end) || l.end - l.start < 0.05 || l.name.len() > 400 {
                return bad("That loop");
            }
            l.color = l.color.min(5);
            l.trainer = l.trainer.and_then(Trainer::cleaned);
        }
        if self.sections.iter().any(|s| !time(s.start) || s.name.len() > 400) {
            return bad("That section");
        }
        if self.notes.iter().any(|n| n.at.is_some_and(|t| !time(t)) || n.text.len() > MAX_TEXT) {
            return bad("That note");
        }
        let a = &mut self.analysis;
        if a.beats.len() > 60_000 || a.beats.iter().any(|t| !t.is_finite()) || a.beats.windows(2).any(|w| w[1] <= w[0]) {
            return bad("The beat grid");
        }
        a.beats_per_bar = a.beats_per_bar.clamp(1, 16);
        a.first_down = a.first_down.min(a.beats_per_bar - 1);
        if a.chords.len() > 20_000 || a.chords.iter().any(|c| !c.start.is_finite() || !c.end.is_finite() || c.end <= c.start || c.name.len() > 60) {
            return bad("Those chords");
        }
        self.sections.sort_by(|a, b| a.start.total_cmp(&b.start));
        a.chords.sort_by(|a, b| a.start.total_cmp(&b.start));
        Ok(())
    }

    /// Takes over a new measurement, except for what the player corrected.
    pub fn measured(&mut self, a: Analysis) {
        let mut a = a;
        if self.beats_edited {
            let old = &self.analysis;
            (a.bpm, a.beats, a.beats_per_bar, a.first_down) = (old.bpm, old.beats.clone(), old.beats_per_bar, old.first_down);
            (a.beat_confidence, a.bar_confidence) = (1.0, 1.0);
        }
        if self.key_edited {
            (a.key, a.key_confidence) = (self.analysis.key.clone(), 1.0);
        }
        if self.chords_edited {
            a.chords = std::mem::take(&mut self.analysis.chords);
        }
        self.analysis = a;
    }

    pub fn grid(&self) -> Vec<Beat> {
        let a = &self.analysis;
        let per = a.beats_per_bar.max(1) as usize;
        a.beats
            .iter()
            .enumerate()
            .map(|(i, t)| Beat { frame: (t * SR).round() as i64, down: i % per == a.first_down as usize % per })
            .collect()
    }
}

/// "Am7" written `semitones` higher.
pub fn transpose(chord: &ChordSpan, semitones: i32) -> String {
    use crate::core::analysis::harmony::NAMES;
    let n = &chord.name;
    let mut c = n.char_indices();
    let first = c.next().map_or(0, |(_, x)| x.len_utf8());
    let len = c.next().filter(|(_, x)| matches!(x, '#' | 'b')).map_or(first, |(i, _)| i + 1);
    let (root, rest) = n.split_at(len);
    let Some(at) = NAMES.iter().position(|x| *x == root) else { return n.clone() };
    format!("{}{rest}", NAMES[(at as i32 + semitones).rem_euclid(12) as usize])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_measurement_keeps_what_the_player_corrected() {
        let mut d = Doc { beats_edited: true, ..Doc::default() };
        d.analysis = Analysis { bpm: 90.0, beats: vec![0.0, 1.0], beats_per_bar: 3, key: "C major".into(), ..Analysis::default() };
        d.measured(Analysis { bpm: 180.0, beats: vec![0.0, 0.5, 1.0], beats_per_bar: 4, key: "A minor".into(), ..Analysis::default() });
        assert_eq!((d.analysis.bpm, d.analysis.beats_per_bar, d.analysis.key.as_str()), (90.0, 3, "A minor"));
        assert_eq!(d.analysis.beat_confidence, 1.0);
    }

    #[test]
    fn broken_documents_are_refused() {
        let l = |start, end| SavedLoop { id: "a".into(), name: "x".into(), start, end, color: 9, trainer: None };
        let mut ok = Doc { loops: vec![l(1.0, 999.0)], ..Doc::default() };
        ok.check(60.0).unwrap();
        assert_eq!((ok.loops[0].end, ok.loops[0].color, ok.analysis.beats_per_bar), (60.0, 5, 1));
        for (a, b) in [(5.0, 5.0), (-1.0, 3.0), (f64::NAN, 3.0), (70.0, 80.0)] {
            assert!(Doc { loops: vec![l(a, b)], ..Doc::default() }.check(60.0).is_err());
        }
        let mut d = Doc::default();
        d.analysis.beats = vec![1.0, 0.5];
        assert!(d.check(60.0).is_err());
    }

    #[test]
    fn chords_move_with_the_pitch() {
        let c = |n: &str| ChordSpan { start: 0.0, end: 1.0, name: n.into(), confidence: 1.0 };
        assert_eq!(transpose(&c("Am7"), 3), "Cm7");
        assert_eq!(transpose(&c("Eb"), -1), "D");
        assert_eq!(transpose(&c("F#dim"), 1), "Gdim");
        assert_eq!(transpose(&c("N"), 5), "N");
        assert_eq!(transpose(&c(""), 5), "");
    }
}
