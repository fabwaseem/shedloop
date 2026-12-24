<p align="center"><img src="assets/logo.svg" width="112" alt="Shedloop logo: a patch cable plugged in at both ends"></p>
<h1 align="center">Shedloop</h1>
<p align="center">A free practice coach for people who learn songs by ear.</p>
<p align="center">
  <a href="https://github.com/fabwaseem/shedloop/actions/workflows/ci.yml"><img src="https://github.com/fabwaseem/shedloop/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/fabwaseem/shedloop/releases"><img src="https://img.shields.io/github/v/release/fabwaseem/shedloop?include_prereleases" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0--only-blue" alt="Licence: AGPL-3.0-only"></a>
</p>

![A song in Shedloop: four waveforms for voice, drums, bass and other, a road of passages below them, and the coach on the right](docs/screenshots/song.png)

Shedloop splits a recording into voice, drums, bass and other, finds the bars that will probably hold you up, and takes you from slow
to full speed one passage at a time. Everything runs on your computer. No account, no upload, no payment.

## Why it exists

Slowing a song down is easy to find. Knowing what to practise next, how slowly, and when to speed up is what takes the discipline.
Shedloop does that part, so you can keep your hands on the instrument.

Version 0.1.0 is a first release. It was tested with generated music and one openly licensed song. **No musician has tried it with a
real instrument yet**, so expect rough edges and please report them.

## What it does

- **Coaches.** It plans the song, starts each passage slowly and changes the speed depending on how you play. Learned passages come
  back for a check after 1, 3, 7, 16 and 35 days. If you want, it listens through the microphone and names the bar that slipped.
- **Separates.** Four parts per song, each with its own level, mute, solo and pan.
- **Slows and shifts.** Speed from 25% to 200% and pitch by semitone and cent, each on its own.
- **Loops.** Drawn as patch cables: named, nested, snapped to the beat, with a trainer that raises the speed.
- **Reads the music.** Beats, tempo, key and chords, with a note of how sure it is. You can correct all of it.
- **And the rest of the practice room.** Tuner, metronome, count-in, recording yourself, notes, practice plans, a chord sheet to print,
  foot pedals, and export of slowed or minus-one tracks.

| | |
|---|---|
| ![The coach while it runs: the speed in large figures and one box per bar](docs/screenshots/coach.png) | ![The note view: which notes sound, against a piano keyboard](docs/screenshots/notes.png) |
| ![The practice page with songs in progress and a daily plan](docs/screenshots/practice.png) | ![The tuner](docs/screenshots/tuner.png) |

## Download

From the [releases page](https://github.com/fabwaseem/shedloop/releases):

| System | File |
|---|---|
| Windows 10 and 11, 64-bit | `Shedloop_…_x64-setup.exe` |

The builds are not signed, so Windows warns about them. [Installing](docs/INSTALL.md) explains the warnings and how to check
your download.

## First steps

1. Choose **Open the sample song**, or add one of your own.
2. Wait for the parts. A four-minute song usually takes well under a minute on a recent computer.
3. In the **Coach** tab say what you play and press **Start**. After each try, answer *Clean* or *Again*.

The [user guide](docs/USER_GUIDE.md) covers the rest.

## Systems

Windows 10 and 11, 64-bit. It was tested on Windows 11 only. Linux and macOS are not supported yet; contributions are welcome.

It opens MP3, M4A, AAC, FLAC, WAV, AIFF, OGG, Opus, WMA, MP4, MKV and WebM, and exports MP3, FLAC and WAV.

## Privacy

Shedloop has no telemetry and never sends your music, recordings or practice data anywhere. The microphone is on only while the
tuner is open, while you record, and while a coach you asked to listen is running. [More](docs/PRIVACY.md).

## Build it yourself

You need Rust 1.95 or newer, Node.js 24 with pnpm, and the [system packages for Tauri](https://tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm model        # downloads Deezer's weights (146 MB), checks them and makes the model file
pnpm tauri build
```

[Development](docs/DEVELOPMENT.md) has the details and the tests, [Architecture](docs/ARCHITECTURE.md) the way it works inside.

## Contributing

Reports from people with real instruments help most. See [CONTRIBUTING.md](CONTRIBUTING.md)
and [SUPPORT.md](SUPPORT.md).

## Licence and author

Made by [Waseem Anjum](https://fabwaseem.com/). Copyright © 2026 Waseem Anjum.

Shedloop is free software under the [GNU Affero General Public License, version 3 only](LICENSE). It contains the Spleeter model by
Deezer, Signalsmith Stretch, ONNX Runtime and many other works; see [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and
[the notes on the model's licence](docs/SEPARATION_LICENCE.md).
