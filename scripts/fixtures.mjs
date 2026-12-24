// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Writes the sound files the tests import. Everything is made here, except one
// song that comes with the separation model: "Slow Motion Dream" by Steven M
// Bryant, featuring CSoul and Alex Beroza, CC BY 3.0, http://ccmixter.org.
// It is downloaded from a pinned address and never stored in the repository.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve(import.meta.dirname, "../.fixtures/songs");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const RATE = 44100;
function tune(seconds, bpm = 120) {
  const n = seconds * RATE;
  const data = Buffer.alloc(44 + n * 4);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + n * 4, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(n * 4, 40);
  // C, Am, F, G: one bar each, with a soft drum on every beat.
  const chords = [[48, 60, 64, 67], [45, 60, 64, 69], [41, 60, 65, 69], [43, 59, 62, 67]];
  const beat = 60 / bpm;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const b = Math.floor(t / beat);
    const at = t - b * beat;
    const inBar = t % (beat * 4);
    let v = 0;
    for (const m of chords[Math.floor(b / 4) % 4]) {
      const f = 440 * 2 ** ((m - 69) / 12);
      v += Math.sin(2 * Math.PI * f * t) * 0.09 * Math.exp(-inBar * 0.7) + Math.sin(4 * Math.PI * f * t) * 0.03 * Math.exp(-inBar * 2);
    }
    v += Math.sin(2 * Math.PI * 55 * at * Math.exp(-at * 6)) * Math.exp(-at * 18) * (b % 4 === 0 ? 0.5 : 0.3);
    const s = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
    data.writeInt16LE(s, 44 + i * 4);
    data.writeInt16LE(s, 46 + i * 4);
  }
  return data;
}
writeFileSync(resolve(dir, "The Fixtures - Four Chords.wav"), tune(24));
writeFileSync(resolve(dir, `The Unreasonably Long Orchestra Name of Testing - ${"A Song Title That Goes On and On ".repeat(4).trim()}.wav`), tune(16, 90));
writeFileSync(resolve(dir, "Long Jam.wav"), tune(420, 100));
writeFileSync(resolve(dir, "Broken.mp3"), "this is not music");
writeFileSync(resolve(dir, "Empty.wav"), "");
writeFileSync(resolve(dir, "Notes.txt"), "words");
const SONG = "https://raw.githubusercontent.com/deezer/spleeter/556ef2121492d72398a988af1b38b55176f5973a/audio_example.mp3";
const HASH = "4b431d535d235bd81b62f816f08c3f1afb6679d2706d84b3b75903b7df909507";
const kept = resolve(import.meta.dirname, "../.downloads/slow-motion-dream.mp3");
if (!existsSync(kept)) {
  const r = await fetch(SONG);
  if (!r.ok) throw new Error(`The download failed: ${r.status} ${r.statusText}`);
  mkdirSync(resolve(kept, ".."), { recursive: true });
  writeFileSync(kept, Buffer.from(await r.arrayBuffer()));
}
const song = readFileSync(kept);
if (createHash("sha256").update(song).digest("hex") !== HASH) {
  rmSync(kept);
  throw new Error("The downloaded song does not match its known hash.");
}
writeFileSync(resolve(dir, "Slow Motion Dream.mp3"), song);
console.log("Fixtures ready");
