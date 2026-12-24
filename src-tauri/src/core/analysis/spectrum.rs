// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use realfft::RealFftPlanner;
use realfft::num_complex::Complex32;

/// Magnitude spectra of `size` samples centred on every `hop`-th sample,
/// passed to `each` in order. Uses four threads.
pub fn scan<T: Send>(x: &[f32], size: usize, hop: usize, each: impl Fn(&[f32]) -> T + Sync) -> Vec<T> {
    let frames = x.len() / hop + 1;
    let window: Vec<f32> = (0..size).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / size as f32).cos()).collect();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(size);
    let per = frames.div_ceil(4).max(1);
    let scale = 4.0 / size as f32;
    let mut out: Vec<Vec<T>> = Vec::new();
    std::thread::scope(|s| {
        let work: Vec<_> = (0..frames.div_ceil(per))
            .map(|part| {
                let (window, fft, each) = (&window, &fft, &each);
                s.spawn(move || {
                    let mut buf = vec![0f32; size];
                    let mut spec = vec![Complex32::default(); size / 2 + 1];
                    let mut mag = vec![0f32; size / 2 + 1];
                    let mut scratch = fft.make_scratch_vec();
                    (part * per..((part + 1) * per).min(frames))
                        .map(|f| {
                            let first = (f * hop) as i64 - size as i64 / 2;
                            for (i, (b, w)) in buf.iter_mut().zip(window).enumerate() {
                                let j = first + i as i64;
                                *b = if j >= 0 { x.get(j as usize).copied().unwrap_or(0.0) * w } else { 0.0 };
                            }
                            let _ = fft.process_with_scratch(&mut buf, &mut spec, &mut scratch);
                            for (m, c) in mag.iter_mut().zip(&spec) {
                                *m = c.norm() * scale;
                            }
                            each(&mag)
                        })
                        .collect::<Vec<T>>()
                })
            })
            .collect();
        for w in work {
            // A panic in a worker is a bug; pass it on rather than hide it.
            match w.join() {
                Ok(v) => out.push(v),
                Err(e) => std::panic::resume_unwind(e),
            }
        }
    });
    out.into_iter().flatten().collect()
}
