// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use std::sync::Arc;

use super::render::*;
use super::timeline::Loop;
use crate::core::SR;
use crate::core::audio::pcm::Pcm;

fn sine(hz: f64, frames: usize) -> Vec<f32> {
    (0..frames).flat_map(|i| [(std::f64::consts::TAU * hz * i as f64 / SR).sin() as f32 * 0.4; 2]).collect()
}

fn song(parts: Vec<Vec<f32>>, beats: Vec<Beat>) -> Arc<Song> {
    let frames = parts[0].len() as i64 / 2;
    Arc::new(Song { parts: parts.iter().map(|p| Pcm::from_f32(p)).collect(), frames, beats })
}

fn player(s: &Arc<Song>, mix: Mix) -> Renderer {
    let mut r = Renderer::new();
    r.load(Some(s.clone()), 0);
    r.set_mix(Mix { master: 1.0, ..mix });
    r
}

/// Asks for uneven amounts, as a sound card does.
fn pull(r: &mut Renderer, frames: usize) -> Vec<f32> {
    let mut out = vec![0f32; frames * 2];
    let mut i = 0;
    for n in [480usize, 441, 1000, 37, 256, 512].into_iter().cycle() {
        let e = (i + n * 2).min(out.len());
        r.render(&mut out[i..e]);
        i = e;
        if i == out.len() {
            break;
        }
    }
    out
}

fn left(x: &[f32]) -> Vec<f32> {
    x.iter().step_by(2).copied().collect()
}

/// Frequency from upward zero crossings, interpolated.
fn pitch(x: &[f32]) -> f64 {
    let c: Vec<f64> = x.windows(2).enumerate().filter(|(_, w)| w[0] < 0.0 && w[1] >= 0.0).map(|(i, w)| i as f64 + f64::from(-w[0] / (w[1] - w[0]))).collect();
    (c.len() - 1) as f64 * SR / (c[c.len() - 1] - c[0])
}

/// Where each hit's sound arrives: the moment a tenth of its energy is through.
/// The first faint sample says little, as a stretcher always smears one slightly.
fn hits(x: &[f32], near: &[f64], reach: f64) -> Vec<f64> {
    near.iter()
        .map(|c| {
            let a = (c - reach).max(0.0) as usize;
            let w = &x[a..((c + reach) as usize).min(x.len())];
            let all: f64 = w.iter().map(|v| f64::from(*v).powi(2)).sum();
            let mut sum = 0.0;
            let i = w.iter().position(|v| {
                sum += f64::from(*v).powi(2);
                sum > all * 0.1
            });
            (a + i.unwrap_or(0)) as f64
        })
        .collect()
}

/// Where each short burst begins.
fn onsets(x: &[f32]) -> Vec<usize> {
    let mut v = Vec::new();
    let mut quiet = 5000;
    for (i, s) in x.iter().enumerate() {
        if s.abs() > 0.05 {
            if quiet > 2000 {
                v.push(i);
            }
            quiet = 0;
        } else {
            quiet += 1;
        }
    }
    v
}

#[test]
fn full_speed_is_the_original_sample_for_sample() {
    let x = sine(441.0, 40_000);
    let mut r = player(&song(vec![x.clone()], vec![]), Mix::default());
    r.play();
    let out = pull(&mut r, 30_000);
    for i in 128..60_000 {
        assert!((out[i] - x[i]).abs() < 1.0 / 32000.0, "sample {i}");
    }
}

#[test]
fn a_loop_has_no_gap_click_or_drift() {
    // 441 Hz has exactly 100 frames per cycle, so a loop of whole cycles must
    // come out as one unbroken tone. Any gap, repeat or click breaks it.
    let s = song(vec![sine(441.0, 200_000)], vec![]);
    let mut r = player(&s, Mix::default());
    r.set_loop(Some(Loop { start: 10_000, end: 30_000 }));
    r.seek(10_000.0);
    r.play();
    let out = left(&pull(&mut r, 205_000));
    for (i, v) in out.iter().enumerate().skip(100) {
        let want = (std::f64::consts::TAU * i as f64 / 100.0).sin() as f32 * 0.4;
        assert!((v - want).abs() < 2e-4, "sample {i}: {v} for {want}");
    }
    assert_eq!(r.passes, 10);
    assert!((r.position() - 15_000.0).abs() < 1.0, "{}", r.position());
}

#[test]
fn an_awkward_loop_returns_on_time_without_a_click() {
    // Ends mid-cycle: a hard cut would jump by up to 0.8.
    let s = song(vec![sine(97.3, 200_000)], vec![]);
    let mut r = player(&s, Mix::default());
    r.set_loop(Some(Loop { start: 10_013, end: 41_207 }));
    r.play();
    let out = left(&pull(&mut r, 200_000));
    let jump = out.windows(2).skip(100).map(|w| (w[1] - w[0]).abs()).fold(0f32, f32::max);
    assert!(jump < 0.02, "largest step {jump}");
}

#[test]
fn loops_stay_unbroken_at_other_speeds() {
    let s = song(vec![sine(441.0, 200_000)], vec![]);
    for speed in [0.25, 0.5, 0.8, 1.5, 2.0] {
        let mut r = player(&s, Mix { speed, ..Mix::default() });
        r.set_loop(Some(Loop { start: 10_000, end: 32_000 }));
        r.seek(10_000.0);
        r.play();
        let n = (22_000.0 / speed) as usize * 3;
        let out = left(&pull(&mut r, n));
        assert!((2..=3).contains(&r.passes), "{speed}: {}", r.passes);
        assert!((r.position() - 32_000.0).abs() < 300.0 || (r.position() - 10_000.0).abs() < 300.0, "{speed}: {}", r.position());
        let hz = pitch(&out[4000..]);
        assert!((hz - 441.0).abs() < 0.3, "{speed}: {hz} Hz");
        for (i, w) in out[4000..n - 500].chunks(441).enumerate() {
            let rms = (w.iter().map(|v| v * v).sum::<f32>() / w.len() as f32).sqrt();
            assert!((0.2..0.36).contains(&rms), "{speed}: level {rms} at piece {i}");
        }
    }
}

#[test]
fn speed_and_pitch_are_independent() {
    let s = song(vec![sine(441.0, 400_000)], vec![]);
    for (speed, semis, cents) in [(0.5, 0, 0), (1.0, 5, 0), (0.25, -2, 0), (2.0, 7, 0), (0.75, -3, 0), (1.3, 0, 40), (1.0, 12, 0), (0.6, -12, 25)] {
        let mut r = player(&s, Mix { speed, semitones: semis, cents, ..Mix::default() });
        r.play();
        let out = left(&pull(&mut r, 100_000));
        let want = 441.0 * ((f64::from(semis) + f64::from(cents) / 100.0) / 12.0).exp2();
        let got = pitch(&out[6000..95_000]);
        let off = 1200.0 * (got / want).log2();
        println!("{speed} {semis} {cents}: {off:.2} cents off");
        assert!(off.abs() < 0.5, "{speed} {semis} {cents}: {off:.1} cents off");
        assert!((r.position() - 100_000.0 * speed).abs() < 3.0, "{}", r.position());
    }
}

/// Short bursts on the beat, in a song with four parts.
fn drum_song() -> (Arc<Song>, Vec<Beat>) {
    let mut d = vec![0f32; 400_000 * 2];
    let beats: Vec<Beat> = (0..18).map(|i| Beat { frame: 2000 + i * 22_050, down: i % 4 == 0 }).collect();
    for b in &beats {
        for j in 0..200 {
            let v = 0.7 * (-(j as f32) / 40.0).exp() * if j % 8 < 4 { 1.0 } else { -1.0 };
            d[(b.frame as usize + j) * 2] = v;
            d[(b.frame as usize + j) * 2 + 1] = v;
        }
    }
    (song(vec![vec![0.0; d.len()], d.clone(), vec![0.0; d.len()], vec![0.0; d.len()]], beats.clone()), beats)
}

#[test]
fn the_metronome_stays_on_the_drums_at_every_speed() {
    let (one, beats) = drum_song();
    let mut hit = vec![0f32; 400_000 * 2];
    one.parts[1].read(0, &mut hit);
    let quiet = vec![0f32; hit.len()];
    let other = song(vec![quiet.clone(), quiet.clone(), quiet, hit], beats);
    // Hits in the drums, then the same hits in the other stretcher.
    for (s, speed) in [&one, &other].into_iter().flat_map(|s| [0.25, 0.3, 0.5, 0.77, 1.0, 1.4, 2.0].map(|v| (s, v))) {
        let run = |click: bool| {
            let mut m = Mix { speed, click, click_level: 1.0, ..Mix::default() };
            m.channels[1].mute = click;
            m.channels[3].mute = click;
            let mut r = player(s, m);
            r.play();
            left(&pull(&mut r, (150_000.0 / speed) as usize))
        };
        let (drums, clicks) = (run(false), run(true));
        let b = onsets(&clicks);
        assert!(b.len() >= 6, "{speed}: {} clicks", b.len());
        // Clicks are exact, whatever the stretcher does.
        for (i, y) in b.iter().enumerate() {
            let want = (2000.0 + i as f64 * 22_050.0) / speed;
            assert!((*y as f64 - want).abs() < 30.0, "{speed}: click {i} at {y}, want {want}");
        }
        let near: Vec<f64> = b[..6].iter().map(|v| *v as f64).collect();
        let apart: Vec<f64> = hits(&drums, &near, 9000.0).iter().zip(&near).map(|(x, y)| ((x - y) / SR * 10_000.0).round() / 10.0).collect();
        println!("{speed}: drum hits {apart:?} ms from the clicks");
        assert!(apart.iter().all(|ms| ms.abs() < if speed < 0.5 { 12.0 } else { 4.0 }), "{speed}: {apart:?} ms");
    }
}

#[test]
fn drums_and_the_rest_stay_together_when_the_speed_changes() {
    let (one, beats) = drum_song();
    let mut hit = vec![0f32; 400_000 * 2];
    one.parts[1].read(0, &mut hit);
    let s = song(vec![vec![0.0; hit.len()], hit.clone(), vec![0.0; hit.len()], hit], beats);
    let run = |quiet: usize| {
        let mut m = Mix { speed: 0.6, ..Mix::default() };
        m.channels[quiet].mute = true;
        let mut r = player(&s, m.clone());
        r.play();
        let mut out = pull(&mut r, 60_000);
        for speed in [0.9, 0.4, 1.7, 0.5] {
            m.speed = speed;
            r.set_mix(Mix { master: 1.0, ..m.clone() });
            out.extend(pull(&mut r, 40_000));
        }
        left(&out)
    };
    let (a, b) = (run(1), run(3));
    // Loudest places in one, then the same places in the other.
    let near: Vec<f64> = onsets(&b).iter().map(|v| *v as f64 + 600.0).filter(|v| *v < 210_000.0).collect();
    let apart: Vec<f64> = hits(&a, &near, 5000.0).iter().zip(hits(&b, &near, 5000.0)).map(|(x, y)| ((x - y) / SR * 10_000.0).round() / 10.0).collect();
    println!("the two stretchers are {apart:?} ms apart");
    // Only a hit in the very moment the knob turns may differ, and by less than one can hear as two.
    assert!(near.len() > 6 && apart.iter().all(|ms| ms.abs() < 25.0), "{apart:?}");
    assert!(apart.iter().filter(|ms| ms.abs() > 1.0).count() <= 1, "{apart:?}");
}

#[test]
fn clicks_continue_evenly_through_a_loop() {
    let (s, _) = drum_song();
    let mut m = Mix { click: true, click_level: 1.0, ..Mix::default() };
    m.channels[1].mute = true;
    let mut r = player(&s, m);
    // Two bars, snapped to beats.
    r.set_loop(Some(Loop { start: 2000, end: 2000 + 8 * 22_050 }));
    r.play();
    let c = onsets(&left(&pull(&mut r, 20 * 22_050)));
    assert_eq!(c.len(), 20);
    for w in c.windows(2) {
        assert!((w[1] as i64 - w[0] as i64 - 22_050).abs() < 40, "{c:?}");
    }
}

#[test]
fn the_count_in_leads_onto_the_beat() {
    let (s, _) = drum_song();
    let mut r = player(&s, Mix { count_in: true, click_level: 1.0, ..Mix::default() });
    // Half a beat before beat 4.
    r.seek((2000 + 4 * 22_050 - 11_025) as f64);
    r.play();
    assert_eq!(r.phase(), Phase::CountIn);
    let c = onsets(&left(&pull(&mut r, 6 * 22_050)));
    assert_eq!(r.phase(), Phase::Playing);
    for w in c.windows(2) {
        assert!((w[1] as i64 - w[0] as i64 - 22_050).abs() < 40, "{c:?}");
    }
    assert!(c.len() >= 5);
}

#[test]
fn the_trainer_climbs_and_stops_at_its_goal() {
    let s = song(vec![sine(441.0, 200_000)], vec![]);
    let mut r = player(&s, Mix::default());
    r.set_loop(Some(Loop { start: 0, end: 10_000 }));
    r.set_trainer(Some(Trainer { from: 0.5, to: 0.8, step: 0.1, every: 2 }));
    r.play();
    let mut seen = vec![r.speed()];
    for _ in 0..1500 {
        pull(&mut r, 200);
        if seen.last() != Some(&r.speed()) {
            seen.push(r.speed());
            assert_eq!(r.passes as usize, (seen.len() - 1) * 2);
        }
    }
    assert_eq!(seen, [0.5, 0.6, 0.7, 0.8]);
    // The knob takes over.
    r.set_mix(Mix { speed: 0.9, ..Mix::default() });
    assert!(r.trainer().is_none() && r.speed() == 0.9);
}

#[test]
fn jumps_pauses_and_the_end_are_clean() {
    let s = song(vec![sine(100.0, 100_000)], vec![]);
    for speed in [1.0, 0.7] {
        let mut r = player(&s, Mix { speed, ..Mix::default() });
        r.play();
        let mut out = pull(&mut r, 5000);
        r.seek(50_123.0);
        out.extend(pull(&mut r, 5000));
        assert!((r.position() - 50_123.0 - 5000.0 * speed).abs() < 2.0);
        r.set_mix(Mix { speed: if speed == 1.0 { 0.8 } else { 1.0 }, master: 1.0, ..Mix::default() });
        out.extend(pull(&mut r, 5000));
        r.stop();
        out.extend(pull(&mut r, 2000));
        let l = left(&out);
        let jump = l.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0f32, f32::max);
        assert!(jump < 0.03, "largest step {jump}");
        assert!(l[l.len() - 1000..].iter().all(|v| *v == 0.0));
        r.seek(99_000.0);
        r.play();
        pull(&mut r, 5000);
        assert_eq!(r.phase(), Phase::Stopped);
        r.play();
        assert!(r.position() < 10.0, "starts again from the top");
    }
}

#[test]
fn solo_mute_and_pan() {
    let quiet = vec![0f32; 80_000];
    let s = song(vec![sine(441.0, 40_000), quiet.clone(), quiet.clone(), quiet], vec![]);
    let level = |f: &dyn Fn(&mut Mix)| {
        let mut m = Mix::default();
        f(&mut m);
        let mut r = player(&s, m);
        r.play();
        let o = pull(&mut r, 8000);
        let e = |c: usize| (o.iter().skip(4000 + c).step_by(2).map(|x| x * x).sum::<f32>() / 6000.0).sqrt();
        (e(0), e(1))
    };
    let full = level(&|_| ()).0;
    assert!(level(&|m| m.channels[0].mute = true).0 == 0.0);
    assert!(level(&|m| m.channels[2].solo = true).0 == 0.0);
    assert!((level(&|m| m.channels[0].solo = true).0 - full).abs() < 1e-3);
    let (l, r) = level(&|m| m.channels[0].pan = 1.0);
    assert!(l == 0.0 && (r - full).abs() < 1e-3);
    assert!((level(&|m| m.channels[0].level = 0.5).0 - full / 2.0).abs() < 1e-3);
}

#[test]
fn nonsense_settings_are_brought_into_range() {
    let m = Mix { speed: f64::NAN, semitones: 99, master: f32::INFINITY, click_split: 0, ..Mix::default() }.cleaned();
    assert_eq!((m.speed, m.semitones, m.click_split), (1.0, 12, 1));
    assert!(m.master.is_finite());
    assert!(Trainer { from: f64::NAN, to: 1.0, step: 0.1, every: 1 }.cleaned().is_none());
}
