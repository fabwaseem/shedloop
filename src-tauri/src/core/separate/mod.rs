// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Splits a song into voice, drums, bass and everything else.
//!
//! The network is Deezer's Spleeter 4-stem U-net (MIT, see
//! docs/SEPARATION_LICENCE.md). It estimates how loud each instrument is in
//! every cell of the spectrum. Two steps turn that into sound: a ratio mask,
//! then one round of multichannel Wiener filtering, which uses the stereo
//! position of each instrument to pull them further apart. The four results add
//! up to the original song.
mod stft;
mod wiener;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use ort::environment::Environment;
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::TensorRef;

use self::stft::{BINS, Bin, HOP, SIZE, Stft};
use crate::core::audio::pcm::{Pcm, Writer};
use crate::error::{AppError, Result};

pub const STEMS: [&str; 4] = ["vocals", "drums", "bass", "other"];
pub const MODEL_FILE: &str = "spleeter-4stems.onnx";

/// Frames and bins the network sees at once.
const T: usize = 512;
const F: usize = 1536;
/// Frames shared by neighbouring pieces, blended so no seam is heard.
const OVERLAP: usize = 64;
const STEP: usize = T - OVERLAP;
/// Silence before the first sample, so the first frames are complete.
const LEAD: usize = SIZE - HOP;

pub fn stem_path(dir: &Path, stem: usize) -> PathBuf {
    dir.join(format!("{}.wav", STEMS[stem]))
}

fn engine_error(e: impl std::fmt::Display) -> AppError {
    tracing::error!(error = %e, "separation");
    AppError::new(
        "separation",
        "The separation engine stopped with an error.",
        "Close other large programs to free memory, then try again. If it keeps happening, reinstall Shedloop.",
    )
}

pub struct Separator {
    session: Session,
}

/// Leaves some of the computer free, so playback and the system stay smooth.
pub fn default_threads() -> usize {
    std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 8))
}

/// One engine for the whole program: a second one next to it fails to start.
fn environment() -> std::result::Result<Environment, String> {
    static ONE: Mutex<Option<Environment>> = Mutex::new(None);
    let mut one = ONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(e) = one.as_ref() {
        return Ok(e.clone());
    }
    let e = ort::init().with_name("shedloop").with_telemetry(false).build().map_err(|x| x.to_string())?;
    Ok(one.insert(e).clone())
}

impl Separator {
    pub fn load(model: &Path, threads: usize) -> Result<Self> {
        if !model.is_file() {
            return Err(AppError::new(
                "model_missing",
                "The separation model is missing from the program folder.",
                "Install Shedloop again. Your songs are not affected.",
            ));
        }
        let build = || -> std::result::Result<Session, String> {
            let e = |e: &dyn std::fmt::Display| e.to_string();
            Session::builder(&environment()?)
                .map_err(|x| e(&x))?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|x| e(&x))?
                .with_intra_threads(threads)
                .map_err(|x| e(&x))?
                .with_intra_op_spinning(false)
                .map_err(|x| e(&x))?
                .commit_from_file(model)
                .map_err(|x| e(&x))
        };
        Ok(Self { session: build().map_err(engine_error)? })
    }

    /// Writes the four stems into `dir`. Nothing is left behind if it stops early.
    pub fn run(&mut self, song: &Pcm, dir: &Path, cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> Result<()> {
        std::fs::create_dir_all(dir)?;
        let mut writers = Vec::with_capacity(4);
        for i in 0..4 {
            writers.push(Writer::create(&stem_path(dir, i), 16)?);
        }
        let n = song.frames();
        let frames = (n + LEAD).div_ceil(HOP);
        let stft = Stft::new();
        let mut input = vec![0f32; 2 * T * F];
        // Sound still being overlapped, per stem, and how much lead is left to skip.
        let mut ola = vec![vec![0f32; (T * HOP + SIZE) * 2]; 4];
        let mut tail: Option<Vec<Vec<Bin>>> = None;
        let mut skip = LEAD;
        let mut written = 0usize;
        let mut start = 0usize;
        while start < frames {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::cancelled());
            }
            let mix = stft.forward(song, start as i64 * HOP as i64 - LEAD as i64, T);
            for c in 0..2 {
                for t in 0..T {
                    let row = &mix[(t * 2 + c) * BINS..][..F];
                    for (d, s) in input[(c * T + t) * F..][..F].iter_mut().zip(row) {
                        *d = (s.re * s.re + s.im * s.im).sqrt();
                    }
                }
            }
            let mut stems = {
                let x = TensorRef::from_array_view(([1usize, 2, T, F], input.as_slice())).map_err(engine_error)?;
                let out = self.session.run(ort::inputs!["mix" => x]).map_err(engine_error)?;
                let mut mags: Vec<&[f32]> = Vec::with_capacity(4);
                for s in STEMS {
                    mags.push(out[s].try_extract_tensor::<f32>().map_err(engine_error)?.1);
                }
                if mags.iter().any(|m| m.len() != input.len()) {
                    return Err(engine_error("unexpected output size"));
                }
                wiener::split(&mix, &mags, T, F)
            };
            // Blend with the piece before.
            if let Some(old) = tail.take() {
                for (new, old) in stems.iter_mut().zip(&old) {
                    for t in 0..OVERLAP {
                        let a = (t as f32 + 0.5) / OVERLAP as f32;
                        for (x, o) in new[t * 2 * BINS..][..2 * BINS].iter_mut().zip(&old[t * 2 * BINS..]) {
                            *x = *x * a + *o * (1.0 - a);
                        }
                    }
                }
            }
            let last = start + T >= frames;
            let use_frames = if last { frames - start } else { STEP };
            std::thread::scope(|s| {
                for (o, spec) in ola.iter_mut().zip(&stems) {
                    let stft = &stft;
                    s.spawn(move || stft.inverse(&spec[..use_frames * 2 * BINS], o));
                }
            });
            let ready = use_frames * HOP;
            let from = skip.min(ready);
            skip -= from;
            let take = (ready - from).min(n - written);
            for (w, o) in writers.iter_mut().zip(ola.iter_mut()) {
                w.write(&o[from * 2..(from + take) * 2])?;
                o.copy_within(ready * 2.., 0);
                let keep = o.len() - ready * 2;
                o[keep..].fill(0.0);
            }
            written += take;
            if !last {
                tail = Some(stems.iter().map(|s| s[STEP * 2 * BINS..].to_vec()).collect());
            }
            start += STEP;
            progress((written as f32 / n as f32).min(1.0));
            if last {
                break;
            }
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::cancelled());
        }
        for w in writers {
            w.finish()?;
        }
        Ok(())
    }
}
