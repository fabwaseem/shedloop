// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Peaks and note maps, fetched once per song and drawn straight from bytes. */
import { ipc, type LineNote, type Part } from "./ipc";

export const COLUMN = 441 / 44100;
export const NOTE_RATE = 20;
export const NOTE_ROWS = 68;
export const NOTE_LOW = 28;

const kept = new Map<string, Promise<unknown>>();
function once<T>(key: string, get: () => Promise<T>): Promise<T> {
  const had = kept.get(key) as Promise<T> | undefined;
  if (had) return had;
  const p = get();
  kept.set(key, p);
  // A failure may pass; the next look tries again.
  p.catch(() => kept.delete(key));
  // A few songs' worth is plenty.
  if (kept.size > 40) kept.delete(kept.keys().next().value as string);
  return p;
}
export const forget = () => kept.clear();
export const getPeaks = (id: string, part: Part, version: number) =>
  once(`p ${id} ${part} ${version}`, () => ipc.peaks(id, part));
export const getNoteMap = (id: string, part: Part, version: number) =>
  once(`n ${id} ${part} ${version}`, () => ipc.noteMap(id, part));
export const getLine = (id: string, part: "vocals" | "bass", version: number): Promise<LineNote[]> =>
  once(`l ${id} ${part} ${version}`, () => ipc.line(id, part));

/** Reads a colour token once per draw, for canvases. */
export const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** One lane of waveform: a pale outline of the peaks with a solid body of loudness. */
export function drawWave(
  c: CanvasRenderingContext2D,
  peaks: Uint8Array,
  o: {
    x: number;
    y: number;
    w: number;
    h: number;
    start: number;
    pps: number;
    color: string;
    dim: boolean;
    gain?: number;
  },
) {
  const mid = o.y + o.h / 2;
  const half = (o.h / 2 - 3) * (o.gain ?? 1);
  const per = 1 / (o.pps * COLUMN);
  const n = peaks.length / 3;
  const signed = (v: number) => (v > 127 ? v - 256 : v) / 127;
  const outer = new Path2D();
  const inner = new Path2D();
  for (let px = 0; px < o.w; px++) {
    const from = Math.floor(o.start / COLUMN + px * per);
    const to = Math.max(from + 1, Math.floor(o.start / COLUMN + (px + 1) * per));
    if (from >= n) break;
    if (to <= 0) continue;
    let lo = 0;
    let hi = 0;
    let loud = 0;
    for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
      lo = Math.min(lo, signed(peaks[i * 3] as number));
      hi = Math.max(hi, signed(peaks[i * 3 + 1] as number));
      loud = Math.max(loud, (peaks[i * 3 + 2] as number) / 255);
    }
    const a = mid - Math.min(1, hi) * half;
    const b = mid - Math.max(-1, lo) * half;
    outer.rect(o.x + px, a, 1, Math.max(1, b - a));
    const r = Math.min(loud * 1.15 * half, half);
    inner.rect(o.x + px, mid - r, 1, Math.max(1, r * 2));
  }
  c.fillStyle = o.color;
  c.globalAlpha = o.dim ? 0.14 : 0.42;
  c.fill(outer);
  c.globalAlpha = o.dim ? 0.18 : 1;
  c.fill(inner);
  c.globalAlpha = 1;
}
/** How much to enlarge a quiet recording so its shape is readable. */
export function gainFor(all: Uint8Array[]): number {
  let top = 1;
  for (const p of all)
    for (let i = 0; i < p.length; i += 3) {
      const a = p[i] as number;
      top = Math.max(top, a > 127 ? 256 - a : a, p[i + 1] as number);
    }
  return Math.min(8, 122 / top);
}

const TILE = 4096;
const hex = (c: string) =>
  [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
/** The note map as pictures, one pixel per semitone and twentieth of a second. */
export function paintNotes(map: Uint8Array, color: string): HTMLCanvasElement[] {
  const cols = Math.floor(map.length / NOTE_ROWS);
  const [r, g, b] = hex(color);
  const out: HTMLCanvasElement[] = [];
  for (let at = 0; at < cols; at += TILE) {
    const w = Math.min(TILE, cols - at);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = NOTE_ROWS;
    const ctx = cv.getContext("2d");
    if (!ctx) continue;
    const img = ctx.createImageData(w, NOTE_ROWS);
    for (let x = 0; x < w; x++)
      for (let row = 0; row < NOTE_ROWS; row++) {
        const v = (map[(at + x) * NOTE_ROWS + row] as number) / 255;
        const i = ((NOTE_ROWS - 1 - row) * w + x) * 4;
        // Strong notes go towards cream so they stand out from their own colour.
        const s = Math.max(0, v - 0.75) * 2.4;
        img.data[i] = r + (255 - r) * s;
        img.data[i + 1] = g + (246 - g) * s;
        img.data[i + 2] = b + (225 - b) * s;
        img.data[i + 3] = 255 * Math.min(1, v ** 1.9 * 1.15);
      }
    ctx.putImageData(img, 0, 0);
    out.push(cv);
  }
  return out;
}
export const TILE_SECONDS = TILE / NOTE_RATE;
