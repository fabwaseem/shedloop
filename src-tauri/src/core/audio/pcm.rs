// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Stereo 16-bit WAV files at 44.1 kHz, mapped into memory for playback.
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use memmap2::Mmap;

use super::to_i16;
use crate::core::RATE;
use crate::error::{AppError, Result};

const HEADER: usize = 44;

fn header(frames: u64, bits: u16) -> [u8; HEADER] {
    let align = 2 * bits / 8;
    let data = u32::try_from(frames * u64::from(align)).unwrap_or(u32::MAX - 36);
    let mut h = [0u8; HEADER];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&(data + 36).to_le_bytes());
    h[8..16].copy_from_slice(b"WAVEfmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&2u16.to_le_bytes());
    h[24..28].copy_from_slice(&RATE.to_le_bytes());
    h[28..32].copy_from_slice(&(RATE * u32::from(align)).to_le_bytes());
    h[32..34].copy_from_slice(&align.to_le_bytes());
    h[34..36].copy_from_slice(&bits.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&data.to_le_bytes());
    h
}

/// Writes to a `.part` file and takes the real name only when complete.
pub struct Writer {
    file: Option<BufWriter<File>>,
    part: PathBuf,
    path: PathBuf,
    frames: u64,
    bits: u16,
}

impl Writer {
    pub fn create(path: &Path, bits: u16) -> Result<Self> {
        let part = path.with_extension("part");
        let mut file = BufWriter::with_capacity(1 << 18, File::create(&part)?);
        file.write_all(&header(0, bits))?;
        Ok(Self { file: Some(file), part, path: path.into(), frames: 0, bits })
    }

    pub fn frames(&self) -> u64 {
        self.frames
    }

    pub fn write(&mut self, interleaved: &[f32]) -> Result<()> {
        let Some(f) = &mut self.file else { return Ok(()) };
        for &x in interleaved {
            if self.bits == 24 {
                let v = (f64::from(x) * 8_388_608.0).round().clamp(-8_388_608.0, 8_388_607.0) as i32;
                f.write_all(&v.to_le_bytes()[..3])?;
            } else {
                f.write_all(&to_i16(x).to_le_bytes())?;
            }
        }
        self.frames += interleaved.len() as u64 / 2;
        Ok(())
    }

    pub fn finish(mut self) -> Result<u64> {
        if let Some(mut f) = self.file.take() {
            f.seek(SeekFrom::Start(0))?;
            f.write_all(&header(self.frames, self.bits))?;
            f.into_inner().map_err(|e| e.into_error())?.sync_data()?;
            std::fs::rename(&self.part, &self.path)?;
        }
        Ok(self.frames)
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        // Still open means it was cancelled or failed.
        if self.file.take().is_some() {
            let _ = std::fs::remove_file(&self.part);
        }
    }
}

enum Data {
    Map(Mmap),
    Memory(Vec<i16>),
}

/// One stereo recording, readable at any frame.
pub struct Pcm {
    data: Data,
    frames: usize,
}

impl Pcm {
    pub fn open(path: &Path) -> Result<Self> {
        let bad = || {
            AppError::new(
                "damaged_audio",
                "The sound file for this song is damaged.",
                "Remove the song and import it again. Your original file was not changed.",
            )
        };
        let file = File::open(path)?;
        // SAFETY: the file is ours and only ever replaced by rename, never
        // edited in place while open.
        let map = unsafe { Mmap::map(&file) }?;
        if map.len() < HEADER || &map[0..4] != b"RIFF" || map[24..28] != RATE.to_le_bytes() || map[34..36] != 16u16.to_le_bytes() {
            return Err(bad());
        }
        let frames = (map.len() - HEADER) / 4;
        Ok(Self { data: Data::Map(map), frames })
    }

    pub fn from_f32(interleaved: &[f32]) -> Self {
        let v: Vec<i16> = interleaved.iter().map(|&x| to_i16(x)).collect();
        Self { frames: v.len() / 2, data: Data::Memory(v) }
    }

    pub fn frames(&self) -> usize {
        self.frames
    }

    /// Adds `gain * sound` to `out`, starting at `pos`. Silence outside the recording.
    pub fn mix_into(&self, pos: i64, gain: [f32; 2], step: [f32; 2], out: &mut [f32]) {
        const K: f32 = 1.0 / 32768.0;
        let n = out.len() / 2;
        let from = (-pos).clamp(0, n as i64) as usize;
        let to = (self.frames as i64 - pos).clamp(0, n as i64) as usize;
        if from >= to {
            return;
        }
        let first = (pos + from as i64) as usize;
        let mut add = |i: usize, l: i16, r: i16| {
            let t = i as f32;
            out[i * 2] += f32::from(l) * K * (gain[0] + step[0] * t);
            out[i * 2 + 1] += f32::from(r) * K * (gain[1] + step[1] * t);
        };
        match &self.data {
            Data::Map(m) => {
                let b = &m[HEADER + first * 4..][..(to - from) * 4];
                for (k, f) in b.as_chunks::<4>().0.iter().enumerate() {
                    add(from + k, i16::from_le_bytes([f[0], f[1]]), i16::from_le_bytes([f[2], f[3]]));
                }
            }
            Data::Memory(v) => {
                for (k, f) in v[first * 2..to_end(first, to - from)].as_chunks::<2>().0.iter().enumerate() {
                    add(from + k, f[0], f[1]);
                }
            }
        }
    }

    pub fn read(&self, pos: i64, out: &mut [f32]) {
        out.fill(0.0);
        self.mix_into(pos, [1.0; 2], [0.0; 2], out);
    }

    /// The whole recording as one channel.
    pub fn mono(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.frames);
        let mut buf = vec![0f32; 8192];
        let mut p = 0;
        while p < self.frames {
            self.read(p as i64, &mut buf);
            let n = (self.frames - p).min(4096);
            out.extend(buf[..n * 2].as_chunks::<2>().0.iter().map(|f| (f[0] + f[1]) * 0.5));
            p += n;
        }
        out
    }
}

fn to_end(first: usize, n: usize) -> usize {
    (first + n) * 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_round_trip_and_cancelled_ones_disappear() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.wav");
        let x: Vec<f32> = (0..2000).map(|i| (i as f32 / 2000.0) - 0.5).collect();
        let mut w = Writer::create(&p, 16).unwrap();
        w.write(&x).unwrap();
        assert!(!p.exists(), "not visible until it is complete");
        assert_eq!(w.finish().unwrap(), 1000);
        let pcm = Pcm::open(&p).unwrap();
        let mut out = vec![9.0; 40];
        pcm.read(-5, &mut out);
        assert_eq!(&out[..10], &[0.0; 10]);
        assert!((out[10] - x[0]).abs() < 1e-4 && (out[39] - x[29]).abs() < 1e-4);
        pcm.read(995, &mut out);
        assert!((out[9] - x[1999]).abs() < 1e-4 && out[10] == 0.0);
        pcm.read(5000, &mut out);
        assert!(out.iter().all(|v| *v == 0.0));

        let q = d.path().join("b.wav");
        let mut w = Writer::create(&q, 16).unwrap();
        w.write(&x).unwrap();
        drop(w);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);

        std::fs::write(&q, b"not a wav file at all, but long enough to look at").unwrap();
        assert_eq!(Pcm::open(&q).err().unwrap().code, "damaged_audio");
    }
}
