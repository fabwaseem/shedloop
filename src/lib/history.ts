// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { create } from "zustand";

/** Undoes something and returns the way to do it again. */
export type Reversal = () => Promise<Reversal>;
interface Entry {
  label: string;
  run: Reversal;
}
interface History {
  past: Entry[];
  future: Entry[];
}
const LIMIT = 200;

export const useHistory = create<History>(() => ({ past: [], future: [] }));

export function record(label: string, run: Reversal) {
  useHistory.setState((s) => ({ past: [...s.past, { label, run }].slice(-LIMIT), future: [] }));
}

/** Undo steps belong to one meeting at a time. */
export const clearHistory = () => useHistory.setState({ past: [], future: [] });

async function step(from: "past" | "future", to: "past" | "future"): Promise<string | null> {
  const entry = useHistory.getState()[from].at(-1);
  if (!entry) return null;
  try {
    const back = await entry.run();
    useHistory.setState((h) => ({
      [from]: h[from].filter((e) => e !== entry),
      [to]: [...h[to], { label: entry.label, run: back }],
    }));
    return entry.label;
  } catch (e) {
    // The step no longer applies. Drop it so older steps stay reachable.
    useHistory.setState((h) => ({ [from]: h[from].filter((x) => x !== entry) }));
    throw e;
  }
}

/** Fast repeated presses wait their turn, so none is lost. */
let last: Promise<unknown> = Promise.resolve();
function queue<T>(f: () => Promise<T>): Promise<T> {
  const next = last.then(f, f);
  last = next.catch(() => {});
  return next;
}
export const undo = () => queue(() => step("past", "future"));
export const redo = () => queue(() => step("future", "past"));

/** Runs a change that has a plain opposite, and records it. */
export async function change(label: string, act: () => Promise<unknown>, back: () => Promise<unknown>) {
  const flip =
    (a: () => Promise<unknown>, b: () => Promise<unknown>): Reversal =>
    async () => {
      await a();
      return flip(b, a);
    };
  await act();
  record(label, flip(back, act));
}
