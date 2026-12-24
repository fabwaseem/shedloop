// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { describe, expect, test } from "vitest";
import { bars, hardest, plan, progress, timing, verdict } from "./coach";
import type { Analysis, CoachAttempt, CoachOverview, CoachStretch, CoachView } from "./ipc";

const a = {
  beats: Array.from({ length: 65 }, (_, i) => 0.5 + i * 0.5),
  beatsPerBar: 4,
  firstDown: 0,
  bpm: 120,
} as unknown as Analysis;
const stretch = (i: number, p: Partial<CoachStretch> = {}): CoachStretch => ({
  start: 0.5 + i * 8,
  end: 8.5 + i * 8,
  load: 0.2,
  why: null,
  rest: false,
  sameAs: null,
  best: 0,
  learned: false,
  due: false,
  tries: 0,
  ...p,
});
const did = (i: number, speed: number, at: string, clean = true): CoachAttempt => ({
  id: at + i,
  start: 0.5 + i * 8,
  end: 8.5 + i * 8,
  speed,
  clean,
  score: null,
  bars: [],
  at: new Date(at).getTime(),
});
const view = (p: Partial<CoachView>): CoachView =>
  ({
    start: 0.5,
    end: 8.5,
    passage: [0.5, 8.5],
    speed: 0.7,
    goal: 1,
    kind: "passage",
    last: null,
    ...p,
  }) as CoachView;

describe("coach words", () => {
  test("names bars and explains the first step", () => {
    expect(bars(a, 0.5, 8.5)).toBe("bars 1 to 4");
    expect(bars(a, 8.5, 10.5)).toBe("bar 5");
    const o = { goal: 1, road: [stretch(0, { why: "fast" })], attempts: [], next: null, leastSeconds: 0 };
    expect(plan(a, { kind: "passage", start: 0.5, end: 8.5, speed: 0.55 }, o)).toBe(
      "Start bars 1 to 4 at 55%. Likely the hardest place left: many notes.",
    );
    expect(plan(a, { kind: "whole", start: 0.5, end: 32.5, speed: 0.9 }, o)).toBe(
      "Play the whole song, from 90%.",
    );
  });
  test("says which bar slipped and by how much it was late", () => {
    const heard = [0, 1, 2, 3].map((i) => ({
      start: 0.5 + i * 2,
      end: 2.5 + i * 2,
      score: i === 2 ? 0.2 : 0.95,
      notes: null,
      lateMs: i === 1 ? 44 : 3,
    }));
    const last = { ...did(0, 0.7, "2026-01-01", false), bars: heard, score: 0.7 };
    expect(verdict(a, view({ verdict: "again", last }))).toBe("Bar 3 slipped. Same speed again.");
    expect(verdict(a, view({ verdict: "slower", last: null }))).toBe("Down to 70% for now.");
    expect(verdict(a, view({ verdict: "focus", start: 4.5, last }))).toBe(
      "Bar 3 went wrong twice. Just that place now.",
    );
    expect(timing(a, view({ last }))).toBe("Bar 2 came 44 ms late.");
  });
});

test("progress counts the best clean speed, repeats included, day by day", () => {
  const o: CoachOverview = {
    goal: 1,
    road: [stretch(0), stretch(1), stretch(2, { sameAs: 0 }), stretch(3, { rest: true })],
    attempts: [
      did(0, 0.5, "2026-01-01T12:00"),
      did(1, 0.9, "2026-01-01T12:05", false),
      did(2, 0.8, "2026-01-03T12:00"),
      did(1, 1.0, "2026-01-03T12:10"),
    ],
    next: null,
    leastSeconds: 0,
  };
  expect(progress(o)).toEqual([
    { day: "2026-01-01", share: 0.25 },
    { day: "2026-01-03", share: 0.9 },
  ]);
  expect(progress({ ...o, attempts: [] })).toEqual([]);
});
test("only places clearly above the rest are called hard", () => {
  const road = [stretch(0, { load: 0.2 }), stretch(1, { load: 0.4 }), stretch(2, { load: 0.2 })];
  expect([...hardest({ goal: 1, road, attempts: [], next: null, leastSeconds: 0 })]).toEqual([8.5]);
  expect(
    hardest({
      goal: 1,
      road: road.map((r) => ({ ...r, load: 0.2 })),
      attempts: [],
      next: null,
      leastSeconds: 0,
    }).size,
  ).toBe(0);
});
