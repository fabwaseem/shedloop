# Architecture

Shedloop is a [Tauri 2](https://tauri.app) program: Rust does the work, and a React page in the system's web view shows it.

```
src/                 the window (React, TypeScript, Tailwind)
  lib/ipc.ts         every command and event, typed by hand
  lib/actions.ts     every shortcut and palette command
  features/          one folder per area: stage, coach, plate, library, practice, tools
src-tauri/src/
  commands/          thin entry points called by the window
  app/               songs, the job queue, coach sessions, recording, moving and exporting data
  core/              no window, no database: decoding, analysis, separation, stretching, playback, export
  db/                SQLite and its migrations
  platform/          everything that differs between systems
src-tauri/vendor/    Signalsmith Stretch (C++, MIT) and a small wrapper
```

## From file to parts

1. `core/audio/decode.rs` reads the file with Symphonia into 16-bit stereo at 44.1 kHz. On Windows, Media Foundation is the fallback.
2. `core/analysis` finds beats, tempo, key, chords and notes, and ranks passages by how hard they look.
3. `core/separate` runs the Spleeter U-net in ONNX Runtime on spectrogram pieces, then a Wiener filter shares the sound between the
   four parts, so that they add up to the song. It works on pieces, so memory does not grow with the length.

## Playback

One thread renders blocks ahead of the sound card and passes them through a lock-free ring. Parts are memory-mapped files. Signalsmith
Stretch changes speed and pitch, and the loop is part of the stream that feeds it, which is why it has no gap. The metronome is placed
on the song's own beats. `core/engine/render.rs` has no device in it, so tests render to memory and measure the result.

## The coach

`core/coach.rs` decides what comes next from past attempts: it is pure logic and knows no audio. `core/analysis/coach.rs` compares what
the microphone heard with the separated part, bar by bar: notes for pitched parts, hits for drums. A bar needs a score of 0.55, and one
with fewer than 62% right notes fails whatever its timing.

## Boundaries

- The page has no access to files, shell or network. `capabilities/main.json` lists its permissions.
- Songs are named by checked ids, never by paths.
- File dialogs are opened by Rust, so the page cannot invent a path.
- Development builds use no real sound device unless `SHEDLOOP_ALLOW_DEVICES` is set.

The reasons behind the look are in [DESIGN.md](../DESIGN.md), measurements in [PERFORMANCE.md](PERFORMANCE.md).
