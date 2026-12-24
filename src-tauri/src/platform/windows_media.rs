// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Decodes files that the built-in decoders cannot, using the codecs that ship
//! with Windows (WMA, WMV and others), and writes MP3 files with them.
use std::path::Path;

use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::core::{HSTRING, Interface, Result as WinResult};

use crate::core::RATE;
use crate::core::audio::decode::{Sink, silent, unreadable};
use crate::core::audio::to_i16;
use crate::error::{AppError, Result};

const FIRST_AUDIO: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;

fn open(src: &Path) -> WinResult<(IMFSourceReader, usize, u32)> {
    // SAFETY: plain Media Foundation calls on this thread; every object is owned
    // by a smart pointer.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        MFStartup(MF_VERSION, MFSTARTUP_LITE)?;
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(src.as_os_str()), None)?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
        reader.SetStreamSelection(FIRST_AUDIO, true)?;
        let want = MFCreateMediaType()?;
        want.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        want.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_Float)?;
        reader.SetCurrentMediaType(FIRST_AUDIO, None, &want)?;
        let got = reader.GetCurrentMediaType(FIRST_AUDIO)?;
        let channels = got.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)? as usize;
        let rate = got.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND)?;
        Ok((reader, channels, rate))
    }
}

pub fn decode_media(src: &Path, sink: &mut Sink) -> Result<()> {
    let fail = |e: windows::core::Error| {
        tracing::warn!(error = %e, "media foundation");
        if e.code() == MF_E_INVALIDSTREAMNUMBER {
            return silent();
        }
        unreadable("Windows does not know this format")
    };
    let (reader, channels, rate) = open(src).map_err(fail)?;
    let mut floats: Vec<f32> = Vec::new();
    loop {
        let mut flags = 0u32;
        let mut sample = None;
        // SAFETY: out-pointers are valid for the call.
        unsafe { reader.ReadSample(FIRST_AUDIO, 0, None, Some(&mut flags), None, Some(&mut sample)) }
            .map_err(fail)?;
        if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
            return Ok(());
        }
        let Some(sample) = sample else { continue };
        // SAFETY: the buffer stays locked while its bytes are copied out.
        unsafe {
            let buf = sample.ConvertToContiguousBuffer().map_err(fail)?;
            let (mut ptr, mut len) = (std::ptr::null_mut(), 0);
            buf.Lock(&mut ptr, None, Some(&mut len)).map_err(fail)?;
            floats.clear();
            floats.extend(
                std::slice::from_raw_parts(ptr, len as usize)
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| f32::from_le_bytes(*b)),
            );
            buf.Unlock().map_err(fail)?;
        }
        sink.push(&floats, channels, rate)?;
    }
}

/// Writes stereo MP3 at 256 kbit/s with the encoder that comes with Windows.
pub struct Mp3 {
    writer: IMFSinkWriter,
    stream: u32,
    frames: i64,
}

fn mp3_failed(e: windows::core::Error) -> AppError {
    tracing::warn!(error = %e, "mp3");
    AppError::new("mp3", "Windows could not make the MP3 file.", "Choose FLAC or WAV instead. Windows N editions need the Media Feature Pack for MP3.")
}

impl Mp3 {
    pub fn create(path: &Path) -> Result<Self> {
        Self::open(path).map_err(mp3_failed)
    }

    fn open(path: &Path) -> WinResult<Self> {
        // SAFETY: plain Media Foundation calls; every object is owned by a smart pointer.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            MFStartup(MF_VERSION, MFSTARTUP_LITE)?;
            let mut attributes = None;
            MFCreateAttributes(&mut attributes, 1)?;
            // The file has a temporary name, so the container is stated here.
            if let Some(a) = &attributes {
                a.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MP3)?;
            }
            let writer = MFCreateSinkWriterFromURL(&HSTRING::from(path.as_os_str()), None, attributes.as_ref())?;
            let types = MFTranscodeGetAudioOutputAvailableTypes(&MFAudioFormat_MP3, MFT_ENUM_FLAG_ALL.0 as u32, None)?;
            let mut best: Option<(u32, IMFMediaType)> = None;
            for i in 0..types.GetElementCount()? {
                let t: IMFMediaType = types.GetElement(i)?.cast()?;
                let get = |k| t.GetUINT32(k).unwrap_or(0);
                let bytes = get(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND);
                if get(&MF_MT_AUDIO_SAMPLES_PER_SECOND) == RATE && get(&MF_MT_AUDIO_NUM_CHANNELS) == 2 && bytes <= 32_000 && best.as_ref().is_none_or(|b| b.0 < bytes) {
                    best = Some((bytes, t));
                }
            }
            let Some((_, out)) = best else { return Err(MF_E_TOPO_CODEC_NOT_FOUND.into()) };
            let stream = writer.AddStream(&out)?;
            let pcm = MFCreateMediaType()?;
            pcm.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
            pcm.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)?;
            pcm.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
            pcm.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE)?;
            pcm.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
            pcm.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
            pcm.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE * 4)?;
            writer.SetInputMediaType(stream, &pcm, None)?;
            writer.BeginWriting()?;
            Ok(Self { writer, stream, frames: 0 })
        }
    }

    pub fn write(&mut self, interleaved: &[f32]) -> Result<()> {
        self.add(interleaved).map_err(mp3_failed)
    }

    fn add(&mut self, x: &[f32]) -> WinResult<()> {
        let bytes: Vec<u8> = x.iter().flat_map(|v| to_i16(*v).to_le_bytes()).collect();
        let time = |f: i64| f * 10_000_000 / i64::from(RATE);
        let n = x.len() as i64 / 2;
        // SAFETY: the buffer holds `bytes.len()` bytes and stays locked while they are copied in.
        unsafe {
            let buf = MFCreateMemoryBuffer(bytes.len() as u32)?;
            let mut p = std::ptr::null_mut();
            buf.Lock(&mut p, None, None)?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
            buf.Unlock()?;
            buf.SetCurrentLength(bytes.len() as u32)?;
            let s = MFCreateSample()?;
            s.AddBuffer(&buf)?;
            s.SetSampleTime(time(self.frames))?;
            s.SetSampleDuration(time(self.frames + n) - time(self.frames))?;
            self.writer.WriteSample(self.stream, &s)?;
        }
        self.frames += n;
        Ok(())
    }

    pub fn finish(self) -> Result<()> {
        // SAFETY: called once, after the last sample.
        unsafe { self.writer.Finalize() }.map_err(mp3_failed)
    }
}
