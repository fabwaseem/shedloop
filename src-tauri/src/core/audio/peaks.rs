// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! What the waveform view draws.
use super::pcm::Pcm;

/// Frames summed up in one column.
pub const COLUMN: usize = 441;

/// Three bytes a column: lowest, highest (signed) and loudness (0 to 255).
pub fn peaks(pcm: &Pcm) -> Vec<u8> {
    let mut out = Vec::with_capacity(pcm.frames() / COLUMN * 3 + 3);
    let mut buf = vec![0f32; COLUMN * 2];
    let mut p = 0;
    while p < pcm.frames() {
        pcm.read(p as i64, &mut buf);
        let (mut lo, mut hi, mut sq) = (0f32, 0f32, 0f32);
        for f in buf.as_chunks::<2>().0 {
            let m = (f[0] + f[1]) * 0.5;
            lo = lo.min(m);
            hi = hi.max(m);
            sq += m * m;
        }
        let q = |v: f32| (v * 127.0).round().clamp(-127.0, 127.0) as i8 as u8;
        out.extend([q(lo), q(hi), ((sq / COLUMN as f32).sqrt() * 255.0).min(255.0) as u8]);
        p += COLUMN;
    }
    out
}
