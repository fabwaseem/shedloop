// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Which stretch of the song the stage shows. */
import { create } from "zustand";
import { now, useSong } from "@/lib/state";

interface Win {
  start: number;
  /** Pixels per second. */
  pps: number;
  width: number;
  follow: boolean;
}
export const useWin = create<Win>(() => ({ start: 0, pps: 20, width: 800, follow: true }));

const total = () => useSong.getState().song?.seconds ?? 1;
const fitted = (width: number) => width / total();
export function place(start: number, pps: number) {
  const { width } = useWin.getState();
  const p = Math.min(600, Math.max(fitted(width), pps));
  const most = Math.max(0, total() - width / p);
  useWin.setState({ pps: p, start: Math.min(most, Math.max(0, start)) });
}
export const fit = () => place(0, 0);
/** Zooms while the point under the pointer stays where it is. */
export function zoom(by: number, x = useWin.getState().width / 2) {
  const w = useWin.getState();
  const t = w.start + x / w.pps;
  const pps = Math.min(600, Math.max(fitted(w.width), w.pps * by));
  place(t - x / pps, pps);
}
export function showRange(a: number, b: number) {
  const { width } = useWin.getState();
  const pps = width / ((b - a) * 1.25);
  place(a - (b - a) * 0.125, pps);
}
export function resized(width: number) {
  const w = useWin.getState();
  if (width === w.width || width < 10) return;
  const whole = w.pps <= fitted(w.width) * 1.001;
  useWin.setState({ width });
  place(w.start, whole ? 0 : w.pps);
}
/** Turns the page when the playhead reaches the edge. */
export function followPlayhead() {
  const w = useWin.getState();
  if (!w.follow) return;
  const x = (now() - w.start) * w.pps;
  if (x < 0 || x > w.width * 0.94) place(now() - (w.width * 0.08) / w.pps, w.pps);
}
