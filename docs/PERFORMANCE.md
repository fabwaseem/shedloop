# Performance

Measured on 24 December 2026 on one PC with 16 processor threads, while other programs kept it near 100% load. Expect better
numbers on a quiet PC. Sound went to a silent output. Nothing here was measured on a slow laptop.

## Budgets and results

| What | Budget | Result | Build |
|---|---|---|---|
| Start to usable, empty library | 2 s | 0.52 s | release |
| Start to usable, one song | 2 s | 0.50 s | release |
| Response: play | 100 ms | 57 ms, worst 65 | release |
| Response: command palette | 100 ms | 11 ms, worst 18 | release |
| Response: switch view | 100 ms | 8 ms, worst 11 | release |
| Response: palette with 2,001 songs | 100 ms | 30 ms, worst 38 | shipped page in a test build |
| Response: set a loop start, 2,001 songs | 100 ms | 23 ms, worst 26 | shipped page in a test build |
| 10 minute song: open and drawn | 5 s | 2.3 s | shipped page in a test build |
| 10 minute song: separated | 5 min | 42 s, at most 780 MB | shipped page in a test build |
| Idle memory, all processes, song open | 600 MB | 567 MB (459 MB on first start). Nearly all of it is the web view | release |
| Installer | 150 MB | 81.6 MB, of which most is the separation model | release |

"Response" is the time from the key to the drawn result, the middle of nine tries. Playing takes longest because the count of what is
heard comes back from the sound engine.

## Other measurements

- **Playback engine:** 11 to 22 times faster than real time while stretching four parts, and several hundred times at full speed, so
  it stays far ahead of the loudspeaker even on this loaded PC.
- **Pictures while playing:** a new one every 8.3 ms; 95% within 9.4 ms.
- **Pace of a long separation is even** from start to end; memory does not grow with the song.

## What measuring changed

Separation of a 10 minute song stood at 49% after seven minutes. The program gave that work a low priority so that it would step
aside, but only the one thread that the others wait for was lowered, so a busy PC held all of them up. At normal priority, with half of
the processor left free, the same song takes under a minute under the same load.

## How to repeat it

`pnpm build`, `cargo build --features tauri/custom-protocol`, then `pnpm e2e speed` with `EMBEDDED=1` and `SPEED=1`; and
`node scripts/measure-release.mjs` after `pnpm tauri build`.
