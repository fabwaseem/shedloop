# Development

## Setup

- Rust 1.95 or newer, Node.js 24, pnpm
- Windows: Visual Studio Build Tools with C++
- Linux and macOS are not supported yet. Their code in `platform/unix.rs` has never been compiled.

```sh
pnpm install
pnpm model
pnpm tauri dev
```

`pnpm model` makes `src-tauri/assets/model/spleeter-4stems.onnx` (79 MB), which is not in the repository. It downloads Deezer's weights
from the v1.4.0 release, checks their SHA-256, converts them, and checks the SHA-256 of the result. Building also downloads the ONNX
Runtime library for your system; the `ort` crate checks its hash.

**Development builds never open a sound device or microphone.** They play into silence, so that tests make no noise and record nobody.
Set `SHEDLOOP_ALLOW_DEVICES=1` to hear them.

| Variable | Builds | Effect |
|---|---|---|
| `SHEDLOOP_DATA_DIR` | all | Use another data folder |
| `SHEDLOOP_SILENT` | all | No sound device, no microphone |
| `SHEDLOOP_LOG` | all | Log filter, such as `shedloop_lib=debug` |
| `SHEDLOOP_ALLOW_DEVICES` | debug | Use the real speakers and microphone |
| `SHEDLOOP_CAPTURE` | silent | Also write what would be heard to this file (32-bit float, stereo, 44.1 kHz) |
| `SHEDLOOP_MIC_FILE` | silent | A 16-bit stereo 44.1 kHz WAV that takes the microphone's place, or `output` to hear the app itself |
| `SHEDLOOP_DIALOG_DIR` | debug | Answer file dialogs from this folder |

## Checks

| Check | Command |
|---|---|
| Test songs, needed once | `pnpm fixtures` |
| Types, lint, unit tests | `pnpm typecheck`, `pnpm lint`, `pnpm test` |
| Licence headers, notices | `pnpm headers`, `pnpm notices --check` |
| Rust, in `src-tauri` | `cargo clippy --all-targets -- -D warnings`, `cargo test` |
| The real app (Windows only) | `cargo build` in `src-tauri`, then `pnpm e2e` |
| The page as shipped, with its security policy | `pnpm build`, `cargo build --features tauri/custom-protocol`, then `pnpm e2e` with `EMBEDDED=1` |
| Every screen in both finishes, and cut-off text | `pnpm e2e shots` with `SHOTS=1`; pictures go to `.fixtures/shots` |
| The pictures in the documentation | `pnpm e2e shots` with `DOCS=1` |
| A 10-minute song and 2,001 songs | `pnpm e2e speed` with `SPEED=1` |
| Installer | `pnpm tauri build` |

The test songs are made by `scripts/fixtures.mjs`. One is downloaded instead: "Slow Motion Dream" by Steven M Bryant, featuring CSoul
and Alex Beroza, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), from Deezer's repository. It is not redistributed here.

The end-to-end tests drive the real program over the debugging port of WebView2, which only Windows has.

## Good to know

- New source files need the two licence lines; `pnpm headers --fix` adds them.
- After changing dependencies run `pnpm notices`. It stops at a licence that is not known to fit AGPL-3.0.
- `ort` is pinned because its release candidates change between versions.
- `tools/convert_spleeter.py` is the first version of the model conversion, and `tools/check_parity.py` compares the model with the
  original in TensorFlow.
