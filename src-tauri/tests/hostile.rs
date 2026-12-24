// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Files made to break the reader. Each must end in a plain message or in
//! sound, soon, and without a crash or a huge amount of memory.
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use shedloop_lib::core::audio::decode::{EXTENSIONS, decode};

fn wav(format: u16, channels: u16, rate: u32, bits: u16, claimed: u32, data: &[u8]) -> Vec<u8> {
    let mut v = b"RIFF".to_vec();
    v.extend(claimed.wrapping_add(36).to_le_bytes());
    v.extend(b"WAVEfmt ");
    v.extend(16u32.to_le_bytes());
    v.extend(format.to_le_bytes());
    v.extend(channels.to_le_bytes());
    v.extend(rate.to_le_bytes());
    let frame = channels.wrapping_mul(bits / 8);
    v.extend(rate.wrapping_mul(u32::from(frame)).to_le_bytes());
    v.extend(frame.to_le_bytes());
    v.extend(bits.to_le_bytes());
    v.extend(b"data");
    v.extend(claimed.to_le_bytes());
    v.extend(data);
    v
}
fn noise(n: usize, mut seed: u32) -> Vec<u8> {
    (0..n)
        .map(|_| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 24) as u8
        })
        .collect()
}

/// Ok holds the seconds of sound, Err the message.
fn read(dir: &Path, name: &str, bytes: &[u8]) -> Result<f64, String> {
    let (src, dst) = (dir.join(name), dir.join("out.wav"));
    std::fs::write(&src, bytes).unwrap();
    let t = Instant::now();
    let r = decode(&src, &dst, &AtomicBool::new(false), |_| ()).map(|(frames, _)| frames as f64 / 44_100.0).map_err(|e| e.message);
    assert!(t.elapsed().as_secs() < 20, "{name} took {:?}", t.elapsed());
    let size = std::fs::metadata(&dst).map_or(0, |m| m.len());
    assert!(size < 400_000_000, "{name} grew to {size} bytes");
    println!("{name:<24} {r:?}");
    if let Err(m) = &r {
        assert!(!m.contains("panicked") && !m.contains("os error") && m.len() < 200, "{name}: {m}");
    }
    let _ = std::fs::remove_file(&dst);
    r
}

#[test]
fn broken_headers_end_in_a_message_or_in_sound() {
    let d = tempfile::tempdir().unwrap();
    let d = d.path();
    let tone: Vec<u8> = (0..88_200).flat_map(|i| (((f64::from(i) * 0.06).sin() * 9000.0) as i16).to_le_bytes()).collect();
    assert!((read(d, "good.wav", &wav(1, 1, 44_100, 16, tone.len() as u32, &tone)).unwrap() - 2.0).abs() < 0.05);
    // Claims four gigabytes, holds two seconds.
    let long = read(d, "claims-4gb.wav", &wav(1, 1, 44_100, 16, u32::MAX - 100, &tone));
    assert!(long.is_err() || long.unwrap() < 3.0);
    for (name, ch, rate, bits) in [("no-channels", 0, 44_100, 16), ("no-rate", 1, 0, 16), ("rate-1hz", 1, 1, 16), ("rate-4ghz", 1, u32::MAX, 16), ("channels-65535", 65_535, 44_100, 16), ("bits-0", 1, 44_100, 0), ("bits-77", 2, 44_100, 77)] {
        let _ = read(d, &format!("{name}.wav"), &wav(1, ch, rate, bits, tone.len() as u32, &tone));
    }
    let strange: Vec<u8> = [f32::NAN, f32::INFINITY, -f32::INFINITY, 1e30, 0.2].iter().cycle().take(44_100).flat_map(|v| v.to_le_bytes()).collect();
    let _ = read(d, "not-numbers.wav", &wav(3, 1, 44_100, 32, strange.len() as u32, &strange));
    assert!(read(d, "empty.wav", b"").unwrap_err().contains("empty"));
    let _ = read(d, "header-only.wav", &wav(1, 1, 44_100, 16, 0, b""));
}

#[test]
fn random_bytes_under_every_name() {
    let d = tempfile::tempdir().unwrap();
    for (i, ext) in EXTENSIONS.iter().enumerate() {
        let mut x = noise(60_000, i as u32 + 1);
        assert!(read(d.path(), &format!("noise.{ext}"), &x).is_err() || *ext == "mp3" || *ext == "aac");
        // The right first bytes, then rubbish.
        let magic: &[u8] = match *ext {
            "mp3" => b"ID3\x04\x00\x00\x7f\x7f\x7f\x7f",
            "flac" => b"fLaC\x00\xff\xff\xff",
            "ogg" | "oga" | "opus" => b"OggS\x00\x02",
            "m4a" | "mp4" | "m4v" | "mov" => b"\xff\xff\xff\xffftypM4A \x00\x00\x00\x00",
            "wav" => b"RIFF\xff\xff\xff\xffWAVEfmt \xff\xff\xff\xff",
            "aif" | "aiff" => b"FORM\xff\xff\xff\xffAIFFCOMM\x7f\xff\xff\xff",
            "caf" => b"caff\x00\x01\x00\x00desc",
            "mkv" | "webm" => b"\x1a\x45\xdf\xa3\x01\xff\xff\xff\xff\xff\xff\xff",
            "wma" | "wmv" => b"\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c\xff\xff\xff\xff\xff\xff\xff\x7f",
            _ => b"",
        };
        x[..magic.len()].copy_from_slice(magic);
        let _ = read(d.path(), &format!("magic.{ext}"), &x);
    }
}

#[test]
fn a_song_cut_or_bent_anywhere() {
    let song = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.fixtures/songs/Slow Motion Dream.mp3");
    let Ok(whole) = std::fs::read(song) else { return println!("no song to bend") };
    let d = tempfile::tempdir().unwrap();
    for cut in [1, 9, 100, 4000, whole.len() / 3] {
        let _ = read(d.path(), &format!("cut-{cut}.mp3"), &whole[..cut.min(whole.len())]);
    }
    for seed in 1..6u32 {
        let mut x = whole[..whole.len().min(400_000)].to_vec();
        for (i, b) in noise(2000, seed).as_chunks::<4>().0.iter().zip(noise(500, seed + 99)) {
            let at = u32::from_le_bytes([i[0], i[1], i[2], 0]) as usize % x.len();
            x[at] = b;
        }
        let r = read(d.path(), &format!("bent-{seed}.mp3"), &x);
        assert!(r.is_err() || r.unwrap() < 60.0);
    }
}
