// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "vitest";
import * as g from "./grid";
import type { Analysis } from "./ipc";

const a = (over: Partial<Analysis> = {}): Analysis => ({
  bpm: 120,
  beats: Array.from({ length: 32 }, (_, i) => 0.25 + i * 0.5),
  beatsPerBar: 4,
  firstDown: 1,
  beatConfidence: 1,
  barConfidence: 1,
  key: "G major",
  keyConfidence: 1,
  tuningCents: 0,
  chords: [],
  ...over,
});

test("bars are counted from the first full bar", () => {
  expect(g.barBeat(a(), 0.3)).toBe("0.4");
  expect(g.barBeat(a(), 0.75)).toBe("1.1");
  expect(g.barBeat(a(), 0.74)).toBe("1.1");
  expect(g.barBeat(a(), 3.8)).toBe("2.3");
  expect(g.barBeat(a(), 0)).toBe("–");
});

test("snapping finds the nearest beat and leaves beatless places alone", () => {
  expect(g.snap(a().beats, 0.9)).toBe(0.75);
  expect(g.snap(a().beats, 60)).toBe(60);
  expect(g.snap([], 3)).toBe(3);
});

test("stepping back just after a bar line goes to the bar before", () => {
  expect(g.step(a(), 2.8, -1, "bar")).toBe(0.75);
  expect(g.step(a(), 4, -1, "bar")).toBe(2.75);
  expect(g.step(a(), 2.75, 1, "bar")).toBe(4.75);
  expect(g.step(a(), 0.75, 1, "beat")).toBe(1.25);
  expect(g.step(a({ beats: [] }), 5, -1, "bar")).toBe(3);
});

test("loops are named after what they hold", () => {
  expect(g.nameLoop(a(), 2.75, 4.75)).toBe("Bar 2");
  expect(g.nameLoop(a(), 2.75, 8.75)).toBe("Bars 2–4");
  const s = [
    { id: "1", name: "Verse", start: 2.75 },
    { id: "2", name: "Chorus", start: 8.75 },
  ];
  expect(g.nameLoop(a(), 2.75, 8.75, s)).toBe("Verse");
  expect(g.nameLoop(a({ beats: [] }), 61, 65)).toBe("From 1:01");
});

test("tempo changes keep the bar line where it was", () => {
  const h = g.halve(a());
  expect(h.bpm).toBe(60);
  expect(h.beats[h.firstDown]).toBe(0.75);
  const d = g.double(a());
  expect(d.beats[d.firstDown]).toBe(0.75);
  expect(d.beats.length).toBe(63);
  const t = g.setTempo(a(), 100, 2.75, 16);
  expect(g.isDown(t, t.beats.indexOf(2.75))).toBe(true);
  expect((t.beats[1] ?? 0) - (t.beats[0] ?? 0)).toBeCloseTo(0.6);
  const s = g.shiftGrid(a(), -0.3);
  expect(s.beats[0]).toBeCloseTo(0.45);
  expect(s.firstDown).toBe(0);
});

test("an outer cable hangs below the ones inside it", () => {
  const l = (id: string, start: number, end: number) => ({ id, start, end });
  const d = g.depths([
    l("song", 0, 90),
    l("bar", 10, 12),
    l("verse", 8, 24),
    l("solo", 40, 50),
    l("next", 12, 14),
  ]);
  expect([...d.entries()].sort()).toEqual([
    ["bar", 0],
    ["next", 0],
    ["solo", 0],
    ["song", 2],
    ["verse", 1],
  ]);
});

test("typed chords are tidied and nonsense is refused", () => {
  expect(g.readChord(" F♯m7 ")).toBe("F#m7");
  expect(g.readChord("Dbmin")).toBe("C#m");
  expect(g.readChord("C6/9")).toBe("C6/9");
  expect(g.readChord("G/B")).toBe("G/B");
  expect(g.readChord("nc")).toBe("N");
  for (const bad of ["H", "Cx", "", "C/", "C/D/E", "c"]) expect(g.readChord(bad)).toBeNull();
  expect(g.transpose("G/B", -2)).toBe("F/A");
  expect(g.transpose("N", 3)).toBe("N");
});

test("times read back what they show", () => {
  expect(g.time(83.56, true)).toBe("1:23.5");
  expect(g.time(59.99)).toBe("0:59");
  expect(g.readTime("1:23.5")).toBe(83.5);
  expect(g.readTime("12,5")).toBe(12.5);
  expect(g.readTime("x")).toBeNull();
  expect(g.scale("A minor").filter(Boolean).length).toBe(7);
  expect(g.noteName(69)).toBe("A4");
});
