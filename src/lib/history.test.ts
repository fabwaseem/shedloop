// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { beforeEach, expect, it } from "vitest";
import { change, clearHistory, record, redo, undo, useHistory } from "./history";

beforeEach(clearHistory);

it("undoes and redoes in order", async () => {
  let v = 0;
  const to = (n: number) => async () => {
    v = n;
  };
  await change("one", to(1), to(0));
  await change("two", to(2), to(1));
  expect(await undo()).toBe("two");
  expect(v).toBe(1);
  expect(await undo()).toBe("one");
  expect(v).toBe(0);
  expect(await undo()).toBeNull();
  await redo();
  await redo();
  expect(v).toBe(2);
});

it("keeps every step when undo is pressed quickly", async () => {
  let v = 0;
  const slowly = (n: number) => () =>
    new Promise<void>((r) =>
      setTimeout(() => {
        v = n;
        r();
      }, 5),
    );
  for (let i = 1; i <= 3; i++) await change(`${i}`, slowly(i), slowly(i - 1));
  await Promise.all([undo(), undo(), redo(), undo(), undo()]);
  expect(v).toBe(0);
});

it("forgets redo after a new change and drops steps that fail", async () => {
  const nothing = async () => {};
  await change("a", nothing, nothing);
  await undo();
  await change("b", nothing, nothing);
  expect(await redo()).toBeNull();
  record("broken", async () => {
    throw new Error("gone");
  });
  await expect(undo()).rejects.toThrow("gone");
  expect(useHistory.getState().past.map((p) => p.label)).toEqual(["b"]);
});

it("does not record a change that failed", async () => {
  await expect(
    change(
      "x",
      () => Promise.reject(new Error("no")),
      async () => {},
    ),
  ).rejects.toThrow("no");
  expect(useHistory.getState().past).toHaveLength(0);
});
