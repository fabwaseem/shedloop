// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "vitest";
import { ACTIONS } from "@/lib/actions";
import { rank } from "./Palette";

const i = (label: string, hint = "") => ({ label, hint });
test("every word must match, and a label that starts with it wins", () => {
  const all = [i("Slow the loop"), i("Loop on", "Loops"), i("Tuner", "App")];
  expect(rank(all, "loop").map((x) => x.label)).toEqual(["Loop on", "Slow the loop"]);
  expect(rank(all, "loop app")).toEqual([]);
  expect(rank(all, " ")).toEqual(all);
});
test("no two commands share a key", () => {
  const keys = ACTIONS.flatMap((a) => a.keys ?? []);
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
});
