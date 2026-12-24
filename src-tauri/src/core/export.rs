// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Practice tracks: slowed, transposed or without your part, as a file.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use super::audio::pcm::Writer;
use super::audio::to_i16;
use super::engine::{Loop, Mix, Phase, Renderer, Song};
use super::{RATE, SR};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    Wav,
    Flac,
    Mp3,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Wav => "wav",
            Self::Flac => "flac",
            Self::Mp3 => "mp3",
        }
    }
}

pub struct Job {
    pub song: Arc<Song>,
    pub mix: Mix,
    /// Song frames. The whole song when None.
    pub range: Option<Loop>,
    /// How often the range plays.
    pub repeats: u32,
    pub format: Format,
}

enum Encoder {
    Wav(Writer),
    Flac(Vec<i32>, PathBuf),
    Mp3(crate::platform::Mp3, PathBuf),
}

fn part(path: &Path) -> PathBuf {
    path.with_extension("part")
}

pub fn write(job: &Job, path: &Path, cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> Result<()> {
    let mut r = Renderer::new();
    r.load(Some(job.song.clone()), 0);
    r.set_mix(job.mix.clone());
    let range = job.range.unwrap_or(Loop { start: 0, end: job.song.frames });
    let repeats = job.repeats.clamp(1, 100);
    if repeats > 1 {
        r.set_loop(Some(range));
    }
    r.seek(range.start as f64);
    r.play();
    let speed = job.mix.clone().cleaned().speed;
    let music = ((range.end - range.start) as f64 * f64::from(repeats) / speed).round() as usize;
    if music as f64 / SR > 3.0 * 3600.0 {
        return Err(AppError::new("export_long", "That track would be longer than 3 hours.", "Choose fewer repeats or a faster speed."));
    }
    let mut enc = match job.format {
        Format::Wav => Encoder::Wav(Writer::create(path, 16)?),
        Format::Flac => Encoder::Flac(Vec::with_capacity(music * 2), path.into()),
        Format::Mp3 => Encoder::Mp3(crate::platform::Mp3::create(&part(path))?, path.into()),
    };
    let mut run = |enc: &mut Encoder, progress: &mut dyn FnMut(f32)| -> Result<()> {
        let mut buf = [0f32; 512];
        let mut left = music;
        while left > 0 {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::cancelled());
            }
            let counting = r.phase() == Phase::CountIn;
            r.render(&mut buf);
            let mut n = 256;
            // The block in which the count ends holds a little of the music.
            if !counting || r.phase() == Phase::Playing {
                n = left.min(256);
                left -= n;
                // A cut in the middle of the song ends softly.
                for (i, f) in buf[..n * 2].as_chunks_mut::<2>().0.iter_mut().enumerate() {
                    let a = ((left + n - i) as f32 / 882.0).min(1.0);
                    f[0] *= a;
                    f[1] *= a;
                }
            }
            match enc {
                Encoder::Wav(w) => w.write(&buf[..n * 2])?,
                Encoder::Flac(v, _) => v.extend(buf[..n * 2].iter().map(|x| i32::from(to_i16(*x)))),
                Encoder::Mp3(m, _) => m.write(&buf[..n * 2])?,
            }
            progress((1.0 - left as f32 / music as f32) * if job.format == Format::Flac { 0.6 } else { 1.0 });
        }
        Ok(())
    };
    if let Err(e) = run(&mut enc, &mut progress) {
        drop(enc);
        let _ = std::fs::remove_file(part(path));
        return Err(e);
    }
    match enc {
        Encoder::Wav(w) => {
            w.finish()?;
        }
        Encoder::Flac(v, p) => {
            std::fs::write(part(&p), flac(&v)?)?;
            std::fs::rename(part(&p), &p)?;
        }
        Encoder::Mp3(m, p) => {
            m.finish()?;
            std::fs::rename(part(&p), &p)?;
        }
    }
    progress(1.0);
    Ok(())
}

fn flac(samples: &[i32]) -> Result<Vec<u8>> {
    use flacenc::component::BitRepr;
    use flacenc::error::Verify;
    let fail = || AppError::new("flac", "The FLAC file could not be made.", "Choose WAV or MP3 instead.");
    let config = flacenc::config::Encoder::default().into_verified().map_err(|_| fail())?;
    let source = flacenc::source::MemSource::from_samples(samples, 2, 16, RATE as usize);
    let stream = flacenc::encode_with_fixed_block_size(&config, source, config.block_size).map_err(|_| fail())?;
    let mut sink = flacenc::bitsink::ByteSink::new();
    stream.write(&mut sink).map_err(|_| fail())?;
    Ok(sink.as_slice().to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::audio::decode::decode;
    use crate::core::audio::pcm::Pcm;
    use crate::core::engine::Beat;

    #[test]
    fn every_format_opens_again_with_the_right_length() {
        let d = tempfile::tempdir().unwrap();
        let x: Vec<f32> = (0..300_000).flat_map(|i| [(std::f32::consts::TAU * 441.0 * i as f32 / 44100.0).sin() * 0.4; 2]).collect();
        let beats = (0..13).map(|i| Beat { frame: i * 22_050, down: i % 4 == 0 }).collect();
        let song = Arc::new(Song { parts: vec![Pcm::from_f32(&x)], frames: 300_000, beats });
        let no = AtomicBool::new(false);
        let mut formats = vec![(Format::Wav, 0), (Format::Flac, 0)];
        if cfg!(windows) {
            formats.push((Format::Mp3, 4000));
        }
        for (format, slack) in formats {
            let job = Job {
                song: song.clone(),
                mix: Mix { speed: 0.5, count_in: true, ..Mix::default() },
                range: Some(Loop { start: 44_100, end: 88_200 }),
                repeats: 2,
                format,
            };
            let p = d.path().join(format!("a.{}", format.extension()));
            write(&job, &p, &no, |_| ()).unwrap();
            let (n, _) = decode(&p, &d.path().join("back.wav"), &no, |_| ()).unwrap();
            // Four counts and two passes, all at half speed.
            let want = 4 * 44_100 + 2 * 88_200;
            assert!((n as i64 - want).abs() <= 256 + slack, "{format:?}: {n} for {want}");
        }
        let left: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|f| f.file_name()).collect();
        assert!(!left.iter().any(|f| f.to_string_lossy().ends_with(".part")), "{left:?}");
        let job = Job { song, mix: Mix::default(), range: None, repeats: 1, format: Format::Wav };
        assert!(write(&job, &d.path().join("c.wav"), &AtomicBool::new(true), |_| ()).unwrap_err().is_cancelled());
        assert!(!d.path().join("c.wav").exists());
    }
}
