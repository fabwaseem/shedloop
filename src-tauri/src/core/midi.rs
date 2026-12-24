// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Foot pedals and controllers over MIDI.
use midir::{Ignore, MidiInput, MidiInputConnection};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};

/// What a pedal sends, without the parts that change with how hard it is pressed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "number")]
pub enum Trigger {
    Note(u8),
    Control(u8),
    Program(u8),
}

/// Turns raw messages into presses. Sustain pedals and switches send a value
/// going up and later down; only the way up counts.
pub struct Presses {
    held: [bool; 128],
}

impl Default for Presses {
    fn default() -> Self {
        Self { held: [false; 128] }
    }
}

impl Presses {
    pub fn read(&mut self, m: &[u8]) -> Option<Trigger> {
        let (kind, a, b) = (m.first()? & 0xF0, *m.get(1)? & 0x7F, m.get(2).copied().unwrap_or(0) & 0x7F);
        match kind {
            0x90 if b > 0 => Some(Trigger::Note(a)),
            0xB0 => {
                let was = std::mem::replace(&mut self.held[a as usize], b >= 64);
                (b >= 64 && !was).then_some(Trigger::Control(a))
            }
            0xC0 => Some(Trigger::Program(a)),
            _ => None,
        }
    }
}

fn failed(e: impl std::fmt::Display) -> AppError {
    tracing::warn!(error = %e, "midi");
    AppError::new("midi", "That MIDI device could not be opened.", "Close other music programs that use it, reconnect it, then choose it again.")
}

pub fn list() -> Result<Vec<String>> {
    let m = MidiInput::new("Shedloop").map_err(failed)?;
    Ok(m.ports().iter().filter_map(|p| m.port_name(p).ok()).collect())
}

pub type Connection = MidiInputConnection<()>;

pub fn connect(name: &str, on: impl Fn(Trigger) + Send + 'static) -> Result<Connection> {
    let mut m = MidiInput::new("Shedloop").map_err(failed)?;
    m.ignore(Ignore::All);
    let port = m
        .ports()
        .into_iter()
        .find(|p| m.port_name(p).is_ok_and(|n| n == name))
        .ok_or_else(|| AppError::new("midi_gone", format!("The MIDI device \"{name}\" is not connected."), "Plug it in, then open Settings and choose it again."))?;
    let mut presses = Presses::default();
    m.connect(
        &port,
        "shedloop",
        move |_, msg, ()| {
            if let Some(t) = presses.read(msg) {
                on(t);
            }
        },
        (),
    )
    .map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_press_is_one_trigger() {
        let mut p = Presses::default();
        assert_eq!(p.read(&[0xB3, 64, 127]), Some(Trigger::Control(64)));
        assert_eq!(p.read(&[0xB3, 64, 100]), None, "still held");
        assert_eq!(p.read(&[0xB3, 64, 0]), None);
        assert_eq!(p.read(&[0xB3, 64, 127]), Some(Trigger::Control(64)));
        assert_eq!(p.read(&[0x90, 60, 90]), Some(Trigger::Note(60)));
        assert_eq!(p.read(&[0x90, 60, 0]), None, "a note at zero is a release");
        assert_eq!(p.read(&[0xC0, 5]), Some(Trigger::Program(5)));
        for odd in [&[][..], &[0x90], &[0xF8], &[0xE0, 1, 2]] {
            assert_eq!(p.read(odd), None);
        }
    }
}
