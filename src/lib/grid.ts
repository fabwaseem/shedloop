// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Beats, bars and note names. Pure, so it can be tested without the app. */
import type { Analysis, Doc, SavedLoop, Section } from "./ipc";

export const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const noteName = (midi: number) => {
  const m = Math.round(midi);
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
};

/** Index of the first beat after t. */
export function beatAfter(beats: number[], t: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((beats[mid] as number) <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The nearest beat, or t itself where the song has no beat nearby. */
export function snap(beats: number[], t: number): number {
  const i = beatAfter(beats, t);
  const a = beats[i - 1];
  const b = beats[i];
  const near = a === undefined ? b : b === undefined ? a : t - a < b - t ? a : b;
  return near !== undefined && Math.abs(near - t) < 1.5 ? near : t;
}

const down = (a: Analysis) => a.firstDown % Math.max(1, a.beatsPerBar);
export const isDown = (a: Analysis, i: number) => i % Math.max(1, a.beatsPerBar) === down(a);
/** Bar number of a beat. Beats before the first full bar are bar 0. */
export const barOf = (a: Analysis, i: number) => Math.floor((i - down(a)) / Math.max(1, a.beatsPerBar)) + 1;

/** "12.3": bar and beat at a moment. */
export function barBeat(a: Analysis, t: number): string {
  const i = beatAfter(a.beats, t + 0.02) - 1;
  if (i < 0) return "–";
  const per = Math.max(1, a.beatsPerBar);
  return `${barOf(a, i)}.${((((i - down(a)) % per) + per) % per) + 1}`;
}

export const barStarts = (a: Analysis) => a.beats.filter((_, i) => isDown(a, i));

/** Moves by whole bars, or whole beats. Where there is no grid, by seconds. */
export function step(a: Analysis, t: number, by: number, unit: "bar" | "beat"): number {
  const grid = unit === "bar" ? barStarts(a) : a.beats;
  if (grid.length < 2) return Math.max(0, t + by * (unit === "bar" ? 2 : 0.5));
  // Pressing "back" just after a line means the line before, not that one again.
  const i = by > 0 ? beatAfter(grid, t + 0.03) - 1 + by : beatAfter(grid, t - 0.25) + by;
  return grid[Math.min(grid.length - 1, Math.max(0, i))] as number;
}

/** "Bars 17–20" says more than "Loop 3". */
export function nameLoop(a: Analysis, start: number, end: number, sections: Section[] = []): string {
  const i = beatAfter(a.beats, start + 0.03) - 1;
  const j = beatAfter(a.beats, end - 0.1) - 1;
  if (i < 0 || j < i) return `From ${time(start)}`;
  const section = sections.find(
    (s, k) => Math.abs(s.start - start) < 0.15 && Math.abs((sections[k + 1]?.start ?? -9) - end) < 0.15,
  );
  if (section) return section.name;
  const [x, y] = [barOf(a, i), barOf(a, j)];
  return x === y ? `Bar ${x}` : `Bars ${x}–${y}`;
}

export function time(s: number, fine = false): string {
  const t = Math.max(0, s);
  const m = Math.floor(t / 60);
  const rest = t - m * 60;
  return fine
    ? `${m}:${(Math.floor(rest * 10) / 10).toFixed(1).padStart(4, "0")}`
    : `${m}:${String(Math.floor(rest)).padStart(2, "0")}`;
}
/** Reads "1:23.5" or "83.5". */
export function readTime(s: string): number | null {
  const m = s.trim().match(/^(?:(\d+):)?(\d+(?:[.,]\d+)?)$/);
  return m ? Number(m[1] ?? 0) * 60 + Number((m[2] as string).replace(",", ".")) : null;
}
export function howLong(s: number): string {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** An even grid through one known beat. */
export function evenGrid(bpm: number, anchor: number, seconds: number): number[] {
  const len = 60 / bpm;
  const first = anchor - Math.floor(anchor / len) * len;
  const n = Math.max(0, Math.ceil((seconds - first) / len));
  return Array.from({ length: n }, (_, i) => Math.round((first + i * len) * 1e4) / 1e4);
}
/** Keeps the same bar line when beats are added or removed. */
function redown(a: Analysis, beats: number[], barStart: number | undefined): Analysis {
  const i = barStart === undefined ? 0 : Math.max(0, beatAfter(beats, barStart + 0.03) - 1);
  return { ...a, beats, firstDown: i % Math.max(1, a.beatsPerBar) };
}
export function setTempo(a: Analysis, bpm: number, at: number, seconds: number): Analysis {
  const bars = barStarts(a);
  const anchor = bars.length ? snap(bars, at) : at;
  return redown({ ...a, bpm }, evenGrid(bpm, anchor, seconds), anchor);
}
export function halve(a: Analysis): Analysis {
  const d = down(a);
  return redown(
    { ...a, bpm: a.bpm / 2 },
    a.beats.filter((_, i) => i % 2 === d % 2),
    a.beats[d],
  );
}
export function double(a: Analysis): Analysis {
  const beats = a.beats.flatMap((t, i) => {
    const n = a.beats[i + 1];
    return n === undefined ? [t] : [t, Math.round(((t + n) / 2) * 1e4) / 1e4];
  });
  return redown({ ...a, bpm: a.bpm * 2 }, beats, a.beats[down(a)]);
}
export const shiftGrid = (a: Analysis, by: number): Analysis => {
  const beats = a.beats.map((t) => Math.round((t + by) * 1e4) / 1e4);
  const lost = beats.filter((t) => t < 0).length;
  const per = Math.max(1, a.beatsPerBar);
  return { ...a, beats: beats.slice(lost), firstDown: (((down(a) - lost) % per) + per) % per };
};
export function barStartsHere(a: Analysis, t: number): Analysis {
  const i = a.beats.indexOf(snap(a.beats, t));
  return i < 0 ? a : { ...a, firstDown: i % Math.max(1, a.beatsPerBar) };
}

/** How many loops hang inside each loop, so an outer cable passes under the inner ones. */
export function depths(loops: Pick<SavedLoop, "id" | "start" | "end">[]): Map<string, number> {
  const out = new Map<string, number>();
  const done: typeof loops = [];
  for (const l of [...loops].sort((a, b) => a.end - a.start - (b.end - b.start))) {
    const under = done.filter((d) => d.start < l.end - 0.01 && d.end > l.start + 0.01);
    out.set(l.id, under.length ? Math.max(...under.map((d) => out.get(d.id) ?? 0)) + 1 : 0);
    done.push(l);
  }
  return out;
}

const CHORD = /^([A-G])([#b♯♭]?)(.*)$/;
const KINDS =
  /^(|m|min|maj|dim|aug|\+|°|ø|5|6|7|9|11|13|m6|m7|m9|m11|m13|maj7|maj9|M7|6\/9|add9|madd9|7sus4|sus|sus2|sus4|dim7|m7b5|7b5|7#5|7b9|7#9)$/;
const FLATS: Record<string, string> = {
  Db: "C#",
  "D#": "Eb",
  Gb: "F#",
  "G#": "Ab",
  "A#": "Bb",
  Cb: "B",
  Fb: "E",
  "E#": "F",
  "B#": "C",
};
const root = (letter: string, mark: string) => {
  const n = letter + mark.replace("♯", "#").replace("♭", "b");
  return FLATS[n] ?? n;
};
/** Tidies a typed chord, or null when it is not one. */
export function readChord(s: string): string | null {
  const t = s.trim();
  if (/^(n|nc|n\.c\.|none|-)$/i.test(t)) return "N";
  const [body = "", bass, extra] = t.split(/\/(?!9$)/);
  const m = body.match(CHORD);
  if (extra !== undefined || !m || !KINDS.test(m[3] as string)) return null;
  const b = bass === undefined ? null : bass.match(/^([A-G])([#b♯♭]?)$/);
  if (bass !== undefined && !b) return null;
  return `${root(m[1] as string, m[2] as string)}${(m[3] as string).replace(/^min/, "m")}${b ? `/${root(b[1] as string, b[2] as string)}` : ""}`;
}
export function transpose(name: string, by: number): string {
  const move = (n: string) => {
    const i = NAMES.indexOf(n);
    return i < 0 ? n : (NAMES[(((i + by) % 12) + 12) % 12] as string);
  };
  return name.replace(/(^|\/)([A-G][#b]?)/g, (_, slash: string, n: string) => slash + move(n));
}

export const KEYS = NAMES.flatMap((n) => [`${n} major`, `${n} minor`]);
/** Which of the twelve pitches belong to a key. */
export function scale(key: string): boolean[] {
  const [n = "", mode] = key.split(" ");
  const at = NAMES.indexOf(n);
  const steps = mode === "minor" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return NAMES.map((_, i) => at < 0 || steps.includes((i - at + 12) % 12));
}

export type Sureness = "sure" | "fairly sure" | "a guess";
export const sureness = (c: number): Sureness => (c >= 0.7 ? "sure" : c >= 0.4 ? "fairly sure" : "a guess");

export const sectionAt = (d: Doc, t: number) => d.sections.filter((s) => s.start <= t + 0.03).at(-1);
export const sectionEnd = (d: Doc, id: string, seconds: number) => {
  const i = d.sections.findIndex((s) => s.id === id);
  return d.sections[i + 1]?.start ?? seconds;
};
