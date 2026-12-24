// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use std::sync::atomic::AtomicBool;

use super::harmony::NAMES;
use super::*;
use crate::core::sample::{Played, Quality, lamp_left_on, play, test_tune};

fn chord_name(c: crate::core::sample::Chord) -> String {
    format!("{}{}", NAMES[c.root as usize], if c.quality == Quality::Minor { "m" } else { "" })
}

/// Share of beats found within 40 ms, and of extra ones.
fn beat_score(p: &Played, a: &Analysis) -> (f64, f64) {
    let near = |t: f64, v: &[f64]| v.iter().any(|x| (x - t).abs() < 0.04);
    let truth: Vec<f64> = p.beats.iter().map(|b| b.0).collect();
    let (first, last) = (truth[0] - 0.1, truth[truth.len() - 1] + 0.1);
    let found = truth.iter().filter(|t| near(**t, &a.beats)).count();
    let mine: Vec<f64> = a.beats.iter().copied().filter(|t| (first..last).contains(t)).collect();
    let right = mine.iter().filter(|t| near(**t, &truth)).count();
    (found as f64 / truth.len() as f64, right as f64 / mine.len() as f64)
}

/// Share of the song's length where root and major or minor are right.
fn chord_score(p: &Played, a: &Analysis) -> f64 {
    let (mut ok, mut all) = (0, 0);
    for (s, e, c) in &p.chords {
        let mut t = s + 0.1;
        while t < *e {
            all += 1;
            let got = a.chords.iter().find(|c| (c.start..c.end).contains(&t)).map_or("", |c| c.name.as_str());
            let plain = got.replace("maj7", "").replace('7', "");
            ok += usize::from(plain == chord_name(*c));
            t += 0.1;
        }
    }
    f64::from(ok as u32) / f64::from(all)
}

fn check(p: &Played, stems: bool, bpm: f64, key: &str, per_bar: u32) {
    let mix = Pcm::from_f32(&p.mix());
    let parts: Vec<Pcm> = p.stems.iter().map(|s| Pcm::from_f32(s)).collect();
    let a = analyse(&mix, stems.then_some(&parts), &AtomicBool::new(false), |_| ()).unwrap();
    let (found, right) = beat_score(p, &a);
    let chords = chord_score(p, &a);
    let what = format!(
        "{bpm} bpm, {key}, {per_bar}/4, stems {stems}: got {} bpm ({:.2}), {} ({:.2}), {}/4 ({:.2}), beats {found:.2}/{right:.2}, chords {chords:.2}, tuning {}",
        a.bpm, a.beat_confidence, a.key, a.key_confidence, a.beats_per_bar, a.bar_confidence, a.tuning_cents
    );
    println!("{what}");
    let lean: Vec<f64> = p.stems.iter().map(|s| crate::core::analysis::harmony::Chroma::measure(&Pcm::from_f32(s).mono(), None).tuning * 100.0).collect();
    println!("tuning of each part: {lean:.1?}");
    assert!((a.bpm - bpm).abs() < 0.5, "{what}");
    assert!(found > 0.95 && right > 0.95, "{what}");
    assert_eq!(a.key, key, "{what}");
    assert_eq!(a.beats_per_bar, per_bar, "{what}");
    assert!(chords > 0.8, "{what}");
    let down = a.beats[a.first_down as usize];
    let bar = 60.0 / bpm * f64::from(per_bar);
    let off = (down - p.beats[0].0).rem_euclid(bar);
    assert!(off.min(bar - off) < 0.05, "bars start {off:.2} s late: {what}");
    assert!(a.tuning_cents.abs() < 6.0, "{what}");
}

#[test]
fn the_sample_song_is_read_correctly() {
    let p = play(&lamp_left_on());
    check(&p, false, 96.0, "G major", 4);
    check(&p, true, 96.0, "G major", 4);
}

#[test]
fn slow_fast_and_three_four_songs() {
    for (bpm, per, tr, key) in [(72.0, 4, 2, "A major"), (128.0, 4, -4, "Eb major"), (140.0, 4, 5, "C major"), (100.0, 3, 0, "G major")] {
        check(&play(&test_tune(bpm, per, tr)), false, bpm, key, per as u32);
    }
}

#[test]
fn silence_noise_and_cancel_do_not_crash() {
    let no = AtomicBool::new(false);
    let a = analyse(&Pcm::from_f32(&vec![0.0; 44_100 * 6]), None, &no, |_| ()).unwrap();
    assert!(a.beats.is_empty() && a.key.is_empty() && a.chords.is_empty());
    analyse(&Pcm::from_f32(&vec![0.1; 9000]), None, &no, |_| ()).unwrap();
    let e = analyse(&Pcm::from_f32(&vec![0.1; 9000]), None, &AtomicBool::new(true), |_| ());
    assert!(e.err().unwrap().is_cancelled());
}

#[test]
fn the_voice_line_becomes_notes() {
    let p = play(&test_tune(100.0, 4, 0));
    let mono: Vec<f32> = p.stems[0].as_chunks::<2>().0.iter().map(|f| (f[0] + f[1]) * 0.5).collect();
    let n = notes::line(&mono, false, 0.0);
    // The second verse note of bar 1 is a D4 (62), from beat 2 for almost a beat.
    let beat = 0.6;
    let at = p.beats[1].0 + beat * 0.5;
    let hit = n.iter().find(|n| (n.start..n.end).contains(&at)).expect("a note there");
    assert_eq!(hit.midi, 62, "{n:?}");
    assert!((n.len() as i32 - 40).abs() < 22, "{} notes", n.len());
    let map = notes::map(&mono, 0.0);
    let col = &map[(at * notes::COLUMNS) as usize * notes::ROWS..][..notes::ROWS];
    let top = (0..notes::ROWS).max_by_key(|r| col[*r]).unwrap();
    assert!([62, 74].contains(&(top + notes::LOWEST)), "strongest row is {}", top + notes::LOWEST);
}
