// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The microphone. Open only while a `Mic` is held, by the tuner or a recording.
use std::path::PathBuf;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};

use crate::core::{RATE, SR};
use crate::error::{AppError, Result};

/// Closes the microphone when dropped.
pub struct Mic {
    pub rate: u32,
    _stop: Sender<()>,
}

pub enum Input {
    /// One channel, and when its last sample was captured.
    Sound(Vec<f32>, Instant),
    Lost,
}

type Listener = Box<dyn FnMut(Input) + Send>;

fn no_mic(detail: impl std::fmt::Display) -> AppError {
    tracing::warn!(%detail, "microphone");
    AppError::new(
        "no_microphone",
        "Shedloop could not open a microphone.",
        "Plug one in, or allow Shedloop to use the microphone in the privacy settings of your system.",
    )
}

pub fn open(id: Option<String>, on: Listener) -> Result<Mic> {
    let (stop, stopped) = channel::<()>();
    let (ready, started) = channel::<Result<u32>>();
    let fixture = std::env::var_os("SHEDLOOP_MIC_FILE").map(PathBuf::from);
    let real = crate::platform::devices_allowed();
    std::thread::Builder::new().name("microphone".into()).spawn(move || {
        if let Some(f) = fixture {
            if f.as_os_str() == "output" {
                let heard = std::env::var_os("SHEDLOOP_CAPTURE").map(PathBuf::from).unwrap_or_default();
                return hear_output(&heard, on, &ready, &stopped);
            }
            return play_file(&f, on, &ready, &stopped);
        }
        if !real {
            let _ = ready.send(Err(no_mic("switched off for tests")));
            return;
        }
        match card(id, on) {
            Ok((stream, rate)) => {
                let _ = ready.send(Ok(rate));
                // Returns when the Mic is dropped; the stream closes with it.
                let _ = stopped.recv();
                drop(stream);
            }
            Err(e) => {
                let _ = ready.send(Err(e));
            }
        }
    })?;
    let rate = started.recv().map_err(no_mic)??;
    Ok(Mic { rate, _stop: stop })
}

fn card(id: Option<String>, on: Listener) -> Result<(cpal::Stream, u32)> {
    let host = cpal::default_host();
    let chosen = id.and_then(|i| i.parse().ok()).and_then(|i| host.device_by_id(&i));
    let device = chosen.or_else(|| host.default_input_device()).ok_or_else(|| no_mic("none found"))?;
    let c = device.default_input_config().map_err(no_mic)?;
    let rate = c.sample_rate();
    let stream = match c.sample_format() {
        SampleFormat::F32 => build::<f32>(&device, c.into(), on),
        SampleFormat::I16 => build::<i16>(&device, c.into(), on),
        SampleFormat::I32 => build::<i32>(&device, c.into(), on),
        f => Err(no_mic(format!("sample format {f}"))),
    }?;
    stream.play().map_err(no_mic)?;
    Ok((stream, rate))
}

fn build<T: SizedSample>(device: &cpal::Device, config: cpal::StreamConfig, on: Listener) -> Result<cpal::Stream>
where
    f32: FromSample<T>,
{
    let channels = usize::from(config.channels).max(1);
    let on = std::sync::Arc::new(std::sync::Mutex::new(on));
    let lost = on.clone();
    let tell = |on: &std::sync::Mutex<Listener>, i: Input| {
        if let Ok(mut f) = on.lock() {
            f(i);
        }
    };
    device
        .build_input_stream(
            config,
            move |x: &[T], _: &cpal::InputCallbackInfo| {
                let mono = x.chunks_exact(channels).map(|f| f.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / channels as f32).collect();
                tell(&on, Input::Sound(mono, Instant::now()));
            },
            move |e| {
                if !matches!(e.kind(), cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied) {
                    tell(&lost, Input::Lost);
                }
            },
            None,
        )
        .map_err(no_mic)
}

/// Tests let the app hear its own silent output, as a player who copies the
/// song perfectly. The silent device writes everything it plays to a file.
fn hear_output(path: &std::path::Path, mut on: Listener, ready: &Sender<Result<u32>>, stopped: &std::sync::mpsc::Receiver<()>) {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = match std::fs::File::open(path).and_then(|mut f| f.seek(SeekFrom::End(0)).map(|_| f)) {
        Ok(f) => f,
        Err(e) => {
            let _ = ready.send(Err(no_mic(e)));
            return;
        }
    };
    let _ = ready.send(Ok(RATE));
    let (began, mut at) = (Instant::now(), 0usize);
    let mut waiting: Vec<u8> = Vec::new();
    while matches!(stopped.recv_timeout(Duration::from_millis(10)), Err(std::sync::mpsc::RecvTimeoutError::Timeout)) {
        let _ = file.read_to_end(&mut waiting);
        let to = (began.elapsed().as_secs_f64() * SR) as usize;
        let have = (waiting.len() / 8).min(to - at);
        let mut part: Vec<f32> = waiting[..have * 8].as_chunks::<8>().0.iter().map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
        waiting.drain(..have * 8);
        part.resize(to - at, 0.0);
        at = to;
        on(Input::Sound(part, Instant::now()));
    }
}

/// Tests "sing" a file in real time instead of opening a device.
fn play_file(path: &std::path::Path, mut on: Listener, ready: &Sender<Result<u32>>, stopped: &std::sync::mpsc::Receiver<()>) {
    let pcm = match super::pcm::Pcm::open(path) {
        Ok(p) => p,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let _ = ready.send(Ok(RATE));
    let x = pcm.mono();
    let (began, mut at) = (Instant::now(), 0usize);
    loop {
        if !matches!(stopped.recv_timeout(Duration::from_millis(10)), Err(std::sync::mpsc::RecvTimeoutError::Timeout)) {
            return;
        }
        let to = (began.elapsed().as_secs_f64() * SR) as usize;
        let part = (at..to).map(|i| x[i % x.len()]).collect();
        at = to;
        on(Input::Sound(part, Instant::now()));
    }
}
