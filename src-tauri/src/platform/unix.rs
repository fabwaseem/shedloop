// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Linux and macOS. The built-in decoders read everything here, so formats
//! that only Windows can open (WMA) and its MP3 encoder are not available.
use std::path::Path;

use crate::core::audio::decode::{Sink, unreadable};
use crate::error::{AppError, Result};

pub fn decode_media(_src: &Path, _sink: &mut Sink) -> Result<()> {
    Err(unreadable("no other reader on this system"))
}

/// Never made: the export window does not offer MP3 here.
pub enum Mp3 {}

impl Mp3 {
    pub fn create(_path: &Path) -> Result<Self> {
        Err(AppError::new("mp3", "MP3 export is only available on Windows for now.", "Choose FLAC or WAV instead."))
    }

    pub fn write(&mut self, _interleaved: &[f32]) -> Result<()> {
        match *self {}
    }

    pub fn finish(self) -> Result<()> {
        match self {}
    }
}

/// Bytes free for this user on the disk that holds `path`.
pub fn free_space(path: &Path) -> Option<u64> {
    let s = rustix::fs::statvfs(path).ok()?;
    Some(s.f_bavail * s.f_frsize)
}

/// Playback goes first when the computer is busy.
#[cfg(target_os = "macos")]
pub fn raise_thread() {
    // SAFETY: changes only the calling thread.
    unsafe { libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_USER_INTERACTIVE, 0) };
}

/// Linux gives a normal program no way to raise a thread by itself. Blocks are
/// rendered well ahead of the sound card, which is what keeps playback smooth.
#[cfg(not(target_os = "macos"))]
pub fn raise_thread() {}
