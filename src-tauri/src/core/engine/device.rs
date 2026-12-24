// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Where the sound goes: a sound card, or nowhere while tests run.
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, SampleFormat, SizedSample};
use rtrb::{Producer, RingBuffer};
use serde::Serialize;

use crate::core::RATE;
use crate::error::{AppError, Result};

pub trait Output {
    fn name(&self) -> String;
    fn rate(&self) -> u32;
    /// Frames handed over but not yet taken by the device.
    fn queued(&self) -> usize;
    fn push(&mut self, interleaved: &[f32]);
    /// True once the device has gone away.
    fn lost(&self) -> bool;
    /// Seconds between the device taking a frame and it being heard.
    fn delay(&self) -> f64;
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn list(input: bool) -> Vec<Device> {
    if !crate::platform::devices_allowed() {
        return Vec::new();
    }
    let host = cpal::default_host();
    let default = if input { host.default_input_device() } else { host.default_output_device() }.and_then(|d| d.id().ok());
    let all = if input { host.input_devices().map(|d| d.collect::<Vec<_>>()) } else { host.output_devices().map(|d| d.collect::<Vec<_>>()) };
    all.unwrap_or_default()
        .into_iter()
        .filter_map(|d| {
            let id = d.id().ok()?;
            Some(Device { name: d.description().ok()?.name().to_string(), is_default: Some(&id) == default.as_ref(), id: id.to_string() })
        })
        .collect()
}

pub fn no_output(detail: impl std::fmt::Display) -> AppError {
    tracing::warn!(%detail, "output");
    AppError::new(
        "no_output",
        "There are no speakers or headphones that Shedloop can use.",
        "Plug some in or choose another output in Settings, then press play again.",
    )
}

pub fn open(id: Option<&str>) -> Result<Box<dyn Output>> {
    if !crate::platform::devices_allowed() {
        return Ok(Box::new(Silent::new()));
    }
    let host = cpal::default_host();
    let chosen = id.and_then(|i| i.parse().ok()).and_then(|i| host.device_by_id(&i));
    let device = chosen.or_else(|| host.default_output_device()).ok_or_else(|| no_output("none found"))?;
    Card::open(&device).map(|c| Box::new(c) as Box<dyn Output>)
}

struct Card {
    name: String,
    rate: u32,
    ring: Producer<f32>,
    size: usize,
    lost: Arc<AtomicBool>,
    delay_us: Arc<AtomicU64>,
    _stream: cpal::Stream,
}

impl Card {
    fn open(device: &cpal::Device) -> Result<Self> {
        let c = device.default_output_config().map_err(no_output)?;
        match c.sample_format() {
            SampleFormat::F32 => Self::build::<f32>(device, c.into()),
            SampleFormat::I16 => Self::build::<i16>(device, c.into()),
            SampleFormat::I32 => Self::build::<i32>(device, c.into()),
            f => Err(no_output(format!("sample format {f}"))),
        }
    }

    fn build<T: SizedSample + FromSample<f32>>(device: &cpal::Device, config: cpal::StreamConfig) -> Result<Self> {
        let rate = config.sample_rate;
        let channels = usize::from(config.channels).max(1);
        let size = rate as usize; // half a second of stereo
        let (ring, mut take) = RingBuffer::<f32>::new(size);
        let lost = Arc::new(AtomicBool::new(false));
        let delay_us = Arc::new(AtomicU64::new(10_000));
        let (l, d) = (lost.clone(), delay_us.clone());
        let stream = device
            .build_output_stream(
                config,
                move |out: &mut [T], info: &cpal::OutputCallbackInfo| {
                    let t = info.timestamp();
                    if let Some(ahead) = t.playback.checked_duration_since(t.callback) {
                        d.store(ahead.as_micros() as u64, Ordering::Relaxed);
                    }
                    for frame in out.chunks_mut(channels) {
                        let (a, b) = if take.slots() >= 2 { (take.pop().unwrap_or(0.0), take.pop().unwrap_or(0.0)) } else { (0.0, 0.0) };
                        for (i, s) in frame.iter_mut().enumerate() {
                            *s = T::from_sample(match (channels, i) {
                                (1, _) => (a + b) * 0.5,
                                (_, 0) => a,
                                (_, 1) => b,
                                _ => 0.0,
                            });
                        }
                    }
                },
                move |e| {
                    if !matches!(e.kind(), ErrorKind::Xrun | ErrorKind::RealtimeDenied) {
                        tracing::warn!(error = %e, "output stream");
                        l.store(true, Ordering::SeqCst);
                    }
                },
                None,
            )
            .map_err(no_output)?;
        stream.play().map_err(no_output)?;
        let name = device.description().map(|d| d.name().to_string()).unwrap_or_default();
        Ok(Self { name, rate, ring, size, lost, delay_us, _stream: stream })
    }
}

impl Output for Card {
    fn name(&self) -> String {
        self.name.clone()
    }
    fn rate(&self) -> u32 {
        self.rate
    }
    fn queued(&self) -> usize {
        (self.size - self.ring.slots()) / 2
    }
    fn push(&mut self, x: &[f32]) {
        for v in x {
            if self.ring.push(*v).is_err() {
                break;
            }
        }
    }
    fn lost(&self) -> bool {
        self.lost.load(Ordering::SeqCst)
    }
    fn delay(&self) -> f64 {
        self.delay_us.load(Ordering::Relaxed) as f64 / 1e6
    }
}

/// Keeps time like a sound card but makes no sound. Tests can keep a copy of
/// what would have been heard by naming a file in SHEDLOOP_CAPTURE.
struct Silent {
    began: Instant,
    /// Frames taken before the last pause.
    pushed: f64,
    gap: f64,
    copy: Option<std::fs::File>,
}

impl Silent {
    fn new() -> Self {
        let copy = std::env::var_os("SHEDLOOP_CAPTURE").and_then(|p| std::fs::OpenOptions::new().create(true).append(true).open(p).ok());
        Self { began: Instant::now(), pushed: 0.0, gap: 0.0, copy }
    }
    fn taken(&self) -> f64 {
        self.began.elapsed().as_secs_f64() * f64::from(RATE) - self.gap
    }
}

impl Output for Silent {
    fn name(&self) -> String {
        "Silent test output".into()
    }
    fn rate(&self) -> u32 {
        RATE
    }
    fn queued(&self) -> usize {
        (self.pushed - self.taken()).max(0.0) as usize
    }
    fn push(&mut self, x: &[f32]) {
        let late = self.taken() - self.pushed;
        if late > 0.0 {
            self.gap += late;
        }
        self.pushed += x.len() as f64 / 2.0;
        if let Some(f) = &mut self.copy {
            let bytes: Vec<u8> = x.iter().flat_map(|v| v.to_le_bytes()).collect();
            let _ = f.write_all(&bytes);
        }
    }
    fn lost(&self) -> bool {
        false
    }
    fn delay(&self) -> f64 {
        0.0
    }
}
