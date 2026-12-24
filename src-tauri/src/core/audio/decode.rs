// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Turns any common audio or video file into 44.1 kHz stereo.
use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use opus_decoder::OpusDecoder;
use symphonia::core::codecs::audio::well_known::CODEC_ID_OPUS;
use symphonia::core::codecs::audio::{AudioCodecParameters, AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

use super::pcm::Writer;
use super::resample::Resampler;
use crate::core::{RATE, SR};
use crate::error::{AppError, Result};

pub const EXTENSIONS: &[&str] = &[
    "wav", "mp3", "m4a", "aac", "flac", "ogg", "oga", "opus", "aif", "aiff", "wma", "mp4", "m4v", "mov", "mkv", "webm", "caf", "wmv",
];
/// Longer files are lessons or whole albums, not songs.
pub const MAX_MINUTES: u64 = 30;

pub fn unreadable(detail: &str) -> AppError {
    tracing::info!(detail, "unreadable file");
    AppError::new(
        "unsupported_audio",
        "Shedloop found no sound it can read in this file.",
        "Convert it to MP3, M4A, FLAC or WAV and import that instead.",
    )
}

pub fn silent() -> AppError {
    AppError::new("no_sound", "This file has no sound in it.", "Check that it is the right file.")
}

/// Takes sound at any rate and channel count and writes our own format.
pub struct Sink<'a> {
    wav: Writer,
    resampler: Option<(u32, Resampler)>,
    stereo: Vec<f32>,
    out: Vec<f32>,
    loudest: f32,
    cancel: &'a AtomicBool,
}

impl<'a> Sink<'a> {
    pub fn new(dst: &Path, cancel: &'a AtomicBool) -> Result<Self> {
        Ok(Self { wav: Writer::create(dst, 16)?, resampler: None, stereo: Vec::new(), out: Vec::new(), loudest: 0.0, cancel })
    }

    pub fn push(&mut self, x: &[f32], channels: usize, rate: u32) -> Result<()> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err(AppError::cancelled());
        }
        // Outside of this it is a damaged header, and resampling would never end.
        if !(1..=32).contains(&channels) || !(2_000..=768_000).contains(&rate) {
            return Err(unreadable("impossible channels or rate"));
        }
        self.stereo.clear();
        for f in x.chunks_exact(channels) {
            // Surround: centre and surrounds are folded in at -3 dB, the bass channel is left out.
            let c = f.get(2).copied().unwrap_or(0.0) * 0.707;
            let (l, r) = match channels {
                1 => (f[0], f[0]),
                2 => (f[0], f[1]),
                3 => ((f[0] + c) * 0.6, (f[1] + c) * 0.6),
                4 => ((f[0] + f[2] * 0.707) * 0.6, (f[1] + f[3] * 0.707) * 0.6),
                5 => ((f[0] + c + f[3] * 0.707) * 0.5, (f[1] + c + f[4] * 0.707) * 0.5),
                _ => ((f[0] + c + f[4] * 0.707) * 0.5, (f[1] + c + f[5] * 0.707) * 0.5),
            };
            self.stereo.extend([l, r]);
        }
        if rate == RATE {
            self.drain()?;
            self.resampler = None;
            std::mem::swap(&mut self.out, &mut self.stereo);
        } else {
            if self.resampler.as_ref().is_none_or(|(r, _)| *r != rate) {
                self.drain()?;
                self.resampler = Some((rate, Resampler::new(rate, RATE)));
            }
            if let Some((_, r)) = &mut self.resampler {
                r.push(&self.stereo, &mut self.out);
            }
        }
        self.write()
    }

    pub fn seconds(&self) -> f64 {
        self.wav.frames() as f64 / SR
    }

    fn drain(&mut self) -> Result<()> {
        if let Some((_, r)) = &mut self.resampler {
            r.flush(&mut self.out);
        }
        self.write()
    }

    fn write(&mut self) -> Result<()> {
        self.loudest = self.out.iter().fold(self.loudest, |m, x| m.max(x.abs()));
        self.wav.write(&self.out)?;
        self.out.clear();
        if self.wav.frames() > MAX_MINUTES * 60 * u64::from(RATE) {
            return Err(AppError::new(
                "too_long",
                format!("This file is longer than {MAX_MINUTES} minutes."),
                "Cut it into single songs first, then import those.",
            ));
        }
        Ok(())
    }

    pub fn finish(mut self) -> Result<u64> {
        self.drain()?;
        if self.wav.frames() < u64::from(RATE) {
            return Err(if self.wav.frames() == 0 {
                silent()
            } else {
                AppError::new("too_short", "This file is shorter than one second.", "Check that it is the right file.")
            });
        }
        if self.loudest < 1e-4 {
            return Err(silent());
        }
        self.wav.finish()
    }
}

/// The reader knows Opus files but has no decoder for them.
struct Opus {
    decoder: OpusDecoder,
    channels: usize,
    pcm: Vec<f32>,
}

const OPUS_RATE: u32 = 48_000;

impl Opus {
    fn new(p: &AudioCodecParameters) -> Result<Self> {
        let channels = p.channels.as_ref().map_or(2, |c| c.count());
        let decoder = OpusDecoder::new(OPUS_RATE, channels).map_err(|e| unreadable(&e.to_string()))?;
        let pcm = vec![0.0; decoder.max_frame_size_per_channel() * channels];
        Ok(Self { decoder, channels, pcm })
    }

    fn decode(&mut self, data: &[u8], trim_start: u64, trim_end: u64) -> Option<&[f32]> {
        let n = self.decoder.decode_float(data, &mut self.pcm, false).ok()?;
        let end = n.saturating_sub(trim_end as usize);
        let start = (trim_start as usize).min(end);
        self.pcm.get(start * self.channels..end * self.channels)
    }
}

enum Decoder {
    Opus(Box<Opus>),
    Other(Box<dyn AudioDecoder>),
}

/// Title and artist, when the file names them.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Tags {
    pub title: Option<String>,
    pub artist: Option<String>,
}

/// Writes `dst` and returns its length in frames.
pub fn decode(src: &Path, dst: &Path, cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> Result<(u64, Tags)> {
    // A damaged header can trip the reader itself; that is one bad file, not a crash.
    let read = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| with_symphonia(src, dst, cancel, &mut progress)))
        .unwrap_or_else(|_| Err(unreadable("the reader gave up")));
    match read {
        // Windows brings its own readers for WMA and others.
        Err(e) if e.code == "unsupported_audio" => {
            let mut sink = Sink::new(dst, cancel)?;
            crate::platform::decode_media(src, &mut sink).map_err(|e2| if e2.code == "unsupported_audio" { e } else { e2 })?;
            Ok((sink.finish()?, Tags::default()))
        }
        other => other,
    }
}

fn with_symphonia(src: &Path, dst: &Path, cancel: &AtomicBool, progress: &mut impl FnMut(f32)) -> Result<(u64, Tags)> {
    let file = File::open(src)?;
    if file.metadata()?.len() == 0 {
        return Err(AppError::new("empty_file", "This file is empty.", "It may not have finished copying or downloading. Get it again, then import it."));
    }
    let mut hint = Hint::new();
    if let Some(ext) = src.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe()
        .probe(&hint, MediaSourceStream::new(Box::new(file), Default::default()), FormatOptions::default(), MetadataOptions::default())
        .map_err(|e| unreadable(&e.to_string()))?;
    let mut tags = Tags::default();
    let mut meta = format.metadata();
    if let Some(rev) = meta.skip_to_latest() {
        use symphonia::core::meta::StandardTag;
        for t in &rev.media.tags {
            match &t.std {
                Some(StandardTag::TrackTitle(v)) => tags.title = Some(v.trim().to_string()),
                Some(StandardTag::Artist(v)) => tags.artist = Some(v.trim().to_string()),
                _ => {}
            }
        }
    }
    let track = format.default_track(TrackType::Audio).ok_or_else(|| unreadable("it has no audio track"))?;
    let id = track.id;
    let total = track
        .num_frames
        .zip(track.time_base)
        .map(|(n, tb)| n as f64 * f64::from(tb.numer.get()) / f64::from(tb.denom.get()));
    let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or_else(|| unreadable("unknown audio format"))?;
    let mut decoder = if params.codec == CODEC_ID_OPUS {
        Decoder::Opus(Box::new(Opus::new(params)?))
    } else {
        let d = symphonia::default::get_codecs()
            .make_audio_decoder(params, &AudioDecoderOptions::default())
            .map_err(|e| unreadable(&e.to_string()))?;
        Decoder::Other(d)
    };
    let mut sink = Sink::new(dst, cancel)?;
    let mut samples: Vec<f32> = Vec::new();
    let mut bad = 0u32;
    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => break,
            // A cut-off download still gives everything up to the break.
            Err(e) => {
                tracing::warn!(error = %e, "import stopped early");
                break;
            }
        };
        if packet.track_id != id {
            continue;
        }
        let sound = match &mut decoder {
            Decoder::Opus(o) => {
                let channels = o.channels;
                o.decode(&packet.data, packet.trim_start.get(), packet.trim_end.get()).map(|pcm| (pcm, channels, OPUS_RATE))
            }
            Decoder::Other(d) => match d.decode(&packet) {
                Ok(buf) => {
                    let (ch, rate) = (buf.spec().channels().count(), buf.spec().rate());
                    samples.resize(buf.samples_interleaved(), 0.0);
                    buf.copy_to_slice_interleaved(&mut samples);
                    Some((samples.as_slice(), ch, rate))
                }
                Err(SymError::DecodeError(_)) => None,
                Err(e) => return Err(unreadable(&e.to_string())),
            },
        };
        let Some((pcm, channels, rate)) = sound else {
            bad += 1;
            if bad > 1000 {
                return Err(unreadable("too much of it is damaged"));
            }
            continue;
        };
        sink.push(pcm, channels, rate)?;
        if let Some(t) = total.filter(|t| *t > 0.0) {
            progress((sink.seconds() / t).min(1.0) as f32);
        }
    }
    Ok((sink.finish()?, tags))
}
