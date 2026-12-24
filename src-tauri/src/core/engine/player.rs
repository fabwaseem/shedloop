// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The playback thread: takes orders, keeps the device fed, reports progress.
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::device::{self, Output};
use super::render::{Mix, Phase, Renderer, Song, Take, Trainer};
use super::timeline::Loop;
use crate::core::audio::resample::Resampler;
use crate::core::{RATE, SR};
use crate::error::AppError;

const CHUNK: usize = 256;
/// The device is released after this long without sound.
const IDLE: Duration = Duration::from_secs(20);

pub enum Order {
    Load(Option<Arc<Song>>, i64),
    Replace(Arc<Song>),
    Play,
    Pause,
    Seek(f64),
    Mix(Box<Mix>),
    Loop(Option<Loop>),
    /// Stops by itself at this second of the song.
    Until(Option<f64>),
    Trainer(Option<Trainer>),
    Take(Option<Take>),
    Tone(Option<f32>),
    /// Output device and how many milliseconds to keep ready.
    Device(Option<String>, u32),
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub playing: bool,
    pub counting_in: bool,
    /// Seconds into the song.
    pub position: f64,
    pub speed: f64,
    /// Finished passes of the loop.
    pub passes: u32,
    pub training: bool,
    pub peaks: [f32; 4],
}

pub enum Event {
    State(State),
    /// The song itself is first heard at this moment.
    Began(Instant),
    Failed(AppError),
}

#[derive(Clone)]
pub struct Player {
    orders: Sender<Order>,
}

impl Player {
    pub fn start(on: impl FnMut(Event) + Send + 'static) -> std::io::Result<Self> {
        let (orders, rx) = channel();
        std::thread::Builder::new().name("player".into()).spawn(move || Thread::new(on).run(&rx))?;
        Ok(Self { orders })
    }

    pub fn send(&self, o: Order) {
        // Only fails while the program is closing.
        let _ = self.orders.send(o);
    }
}

struct Thread<F> {
    on: F,
    r: Renderer,
    out: Option<Box<dyn Output>>,
    device: Option<String>,
    ready_ms: u32,
    resampler: Option<Resampler>,
    /// Song frames rendered since the device opened, and what each block held.
    made: u64,
    log: VecDeque<(u64, State)>,
    last: State,
    told: Instant,
    busy: Instant,
    tone: bool,
}

impl<F: FnMut(Event)> Thread<F> {
    fn new(on: F) -> Self {
        let now = Instant::now();
        Self {
            on,
            r: Renderer::new(),
            out: None,
            device: None,
            ready_ms: 45,
            resampler: None,
            made: 0,
            log: VecDeque::new(),
            last: State::default(),
            told: now,
            busy: now,
            tone: false,
        }
    }

    fn run(mut self, orders: &Receiver<Order>) {
        crate::platform::raise_thread();
        loop {
            let wait = if self.out.is_some() { Duration::from_millis(3) } else { Duration::from_secs(3600) };
            match orders.recv_timeout(wait) {
                Ok(o) => {
                    self.obey(o);
                    while let Ok(o) = orders.try_recv() {
                        self.obey(o);
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            self.feed();
            self.report();
        }
    }

    fn state(&self) -> State {
        State {
            playing: self.r.phase() != Phase::Stopped,
            counting_in: self.r.phase() == Phase::CountIn,
            position: self.r.position() / SR,
            speed: self.r.speed(),
            passes: self.r.passes,
            training: self.r.trainer().is_some(),
            peaks: self.r.peaks,
        }
    }

    fn obey(&mut self, o: Order) {
        match o {
            Order::Load(s, at) => {
                self.r.load(s, at);
                self.log.clear();
            }
            Order::Replace(s) => self.r.replace(s),
            Order::Play => {
                if self.ensure_output() {
                    self.r.play();
                    if self.r.phase() == Phase::Playing {
                        self.began(0);
                    }
                }
            }
            Order::Pause => self.r.stop(),
            Order::Seek(s) => self.r.seek(s * SR),
            Order::Mix(m) => self.r.set_mix(*m),
            Order::Loop(l) => self.r.set_loop(l),
            Order::Until(s) => self.r.until = s.map(|s| s * SR),
            Order::Trainer(t) => self.r.set_trainer(t),
            Order::Take(t) => self.r.take = t,
            Order::Tone(hz) => {
                self.tone = hz.is_some();
                if hz.is_none() || self.ensure_output() {
                    self.r.set_tone(hz);
                }
            }
            Order::Device(id, ms) => {
                self.ready_ms = ms.clamp(20, 200);
                if id != self.device {
                    self.device = id;
                    self.out = None;
                    if self.r.phase() != Phase::Stopped {
                        self.ensure_output();
                    }
                }
            }
        }
        // Say where things stand at once, even with no device running.
        if self.out.is_none() || self.r.phase() == Phase::Stopped {
            let s = self.state();
            if self.r.phase() == Phase::Stopped {
                self.log.clear();
            }
            self.tell(s);
        }
    }

    fn ensure_output(&mut self) -> bool {
        self.busy = Instant::now();
        if self.out.as_ref().is_some_and(|o| !o.lost()) {
            return true;
        }
        self.out = None;
        match device::open(self.device.as_deref()) {
            Ok(o) => {
                self.resampler = (o.rate() != RATE).then(|| Resampler::new(RATE, o.rate()));
                self.out = Some(o);
                self.made = 0;
                self.log.clear();
                true
            }
            Err(e) => {
                self.r.stop();
                (self.on)(Event::Failed(e));
                false
            }
        }
    }

    /// Song frames made but not heard yet.
    fn waiting(&self) -> f64 {
        self.out.as_ref().map_or(0.0, |o| {
            let late = self.resampler.as_ref().map_or(0.0, |r| r.latency() / f64::from(o.rate()));
            (o.queued() as f64 / f64::from(o.rate()) + o.delay() + late) * SR
        })
    }

    fn began(&mut self, into: usize) {
        let ahead = (self.waiting() + into as f64) / SR;
        (self.on)(Event::Began(Instant::now() + Duration::from_secs_f64(ahead.max(0.0))));
    }

    fn feed(&mut self) {
        let Some(o) = &self.out else { return };
        if o.lost() {
            // Headphones pulled out: carry on with whatever the system uses now.
            let was = self.r.phase();
            self.out = None;
            if was != Phase::Stopped {
                self.ensure_output();
            }
            return;
        }
        if self.r.phase() != Phase::Stopped || self.tone {
            self.busy = Instant::now();
        } else if self.busy.elapsed() > IDLE {
            self.out = None;
            return;
        }
        let want = o.rate() as usize * self.ready_ms as usize / 1000;
        let mut buf = [0f32; CHUNK * 2];
        let mut device = Vec::new();
        while self.out.as_ref().is_some_and(|o| o.queued() < want) {
            let before = self.r.phase();
            self.r.render(&mut buf);
            if before == Phase::CountIn && self.r.phase() == Phase::Playing {
                self.began(CHUNK / 2);
            }
            self.made += CHUNK as u64;
            let s = self.state();
            self.r.peaks = [0.0; 4];
            self.log.push_back((self.made, s));
            let Some(o) = &mut self.out else { return };
            match &mut self.resampler {
                Some(r) => {
                    device.clear();
                    r.push(&buf, &mut device);
                    o.push(&device);
                }
                None => o.push(&buf),
            }
        }
    }

    fn report(&mut self) {
        if self.told.elapsed() < Duration::from_millis(30) {
            return;
        }
        let heard = self.made as f64 - self.waiting();
        let mut now: Option<State> = None;
        while self.log.front().is_some_and(|(at, _)| *at as f64 <= heard) {
            if let Some((_, s)) = self.log.pop_front() {
                let peaks = now.as_ref().map_or([0.0; 4], |n: &State| n.peaks);
                now = Some(State { peaks: std::array::from_fn(|i| s.peaks[i].max(peaks[i])), ..s });
            }
        }
        if let Some(s) = now
            && (s.playing || s != self.last)
        {
            self.tell(s);
        }
    }

    fn tell(&mut self, s: State) {
        self.told = Instant::now();
        self.last = s.clone();
        (self.on)(Event::State(s));
    }
}
