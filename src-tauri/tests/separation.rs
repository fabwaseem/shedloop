// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Separation with the shipped model, on music whose real parts are known.
//! The stems are left in .fixtures/proof for a person to listen to.
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use shedloop_lib::core::SR;
use shedloop_lib::core::audio::decode::decode;
use shedloop_lib::core::audio::pcm::{Pcm, Writer};
use shedloop_lib::core::sample;
use shedloop_lib::core::separate::{MODEL_FILE, STEMS, Separator, default_threads, stem_path};

fn here(p: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(p)
}
fn load() -> Separator {
    Separator::load(&here("assets/model").join(MODEL_FILE), default_threads()).unwrap()
}
fn read(p: &Pcm, frames: usize) -> Vec<f32> {
    let mut v = vec![0f32; frames * 2];
    p.read(0, &mut v);
    v
}
/// Signal to distortion, in dB.
fn sdr(real: &[f32], got: &[f32]) -> f64 {
    let (mut s, mut d) = (0f64, 1e-12f64);
    for (r, g) in real.iter().zip(got) {
        s += f64::from(*r).powi(2);
        d += f64::from(r - g).powi(2);
    }
    10.0 * (s / d).log10()
}
fn sum_error(dir: &Path, mix: &[f32]) -> f64 {
    let mut sum = vec![0f32; mix.len()];
    for i in 0..4 {
        for (a, b) in sum.iter_mut().zip(read(&Pcm::open(&stem_path(dir, i)).unwrap(), mix.len() / 2)) {
            *a += b;
        }
    }
    sdr(mix, &sum)
}

#[test]
fn known_parts_come_apart_and_add_up_again() {
    let dir = here("../.fixtures/proof/generated");
    std::fs::create_dir_all(&dir).unwrap();
    let p = sample::play(&sample::lamp_left_on());
    // A verse into a chorus: voice, drums, bass and guitar together.
    let from = (20.0 * SR) as usize * 2;
    let cut = |x: &[f32]| x[from..from + (36.0 * SR) as usize * 2].to_vec();
    let mix = cut(&p.mix());
    let mut w = Writer::create(&dir.join("song.wav"), 16).unwrap();
    w.write(&mix).unwrap();
    let n = w.finish().unwrap() as usize;
    let song = Pcm::open(&dir.join("song.wav")).unwrap();
    let mut s = load();
    let t = Instant::now();
    let mut last = 0f32;
    s.run(&song, &dir, &AtomicBool::new(false), |p| {
        assert!(p >= last && p <= 1.0);
        last = p;
    })
    .unwrap();
    println!("36 s of music in {:.1} s on {} threads", t.elapsed().as_secs_f64(), default_threads());
    let mix = read(&song, n);
    for (i, name) in STEMS.iter().enumerate() {
        let real = cut(&p.stems[i]);
        let stem = Pcm::open(&stem_path(&dir, i)).unwrap();
        assert_eq!(stem.frames(), n, "{name} has the song's length");
        let (got, before) = (sdr(&real, &read(&stem, n)), sdr(&real, &mix));
        println!("{name}: {got:.1} dB, from {before:.1} dB in the mix");
        assert!(got > before + 4.0, "{name} must be much clearer than in the mix");
    }
    let e = sum_error(&dir, &mix);
    println!("parts added up against the song: {e:.1} dB");
    assert!(e > 70.0);
}

#[test]
fn real_music_comes_apart_and_a_stopped_run_leaves_nothing() {
    let src = here("../.fixtures/songs/Slow Motion Dream.mp3");
    if !src.exists() {
        println!("skipped: run scripts/fixtures.mjs with the Creative Commons example present");
        return;
    }
    let dir = here("../.fixtures/proof/slow-motion-dream");
    std::fs::create_dir_all(&dir).unwrap();
    decode(&src, &dir.join("song.wav"), &AtomicBool::new(false), |_| {}).unwrap();
    let song = Pcm::open(&dir.join("song.wav")).unwrap();
    let mut s = load();
    s.run(&song, &dir, &AtomicBool::new(false), |_| {}).unwrap();
    let mix = read(&song, song.frames());
    let e = sum_error(&dir, &mix);
    println!("parts added up against the song: {e:.1} dB");
    assert!(e > 60.0);
    let half = tempfile::tempdir().unwrap();
    let cancel = AtomicBool::new(false);
    let r = s.run(&song, half.path(), &cancel, |_| cancel.store(true, std::sync::atomic::Ordering::SeqCst));
    assert!(r.unwrap_err().is_cancelled());
    assert_eq!(std::fs::read_dir(half.path()).unwrap().count(), 0);
}
