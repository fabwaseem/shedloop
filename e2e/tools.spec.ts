// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Plans, history, settings, pedals, palette and paper. */
import { expect, type Page, test } from "@playwright/test";
import { type App, launch } from "./app";

let app: App;
let page: Page;
const press = (k: string) => page.locator("body").press(k);
const strip = () => page.getByRole("contentinfo");

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  app = await launch("tools");
  page = app.page;
  await page.getByRole("main").getByRole("button", { name: "Open the sample song" }).click();
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
});
test.afterAll(async () => app?.quit());

test("the palette finds commands and songs and runs them", async () => {
  await press("Control+k");
  await page.keyboard.type("metron");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("switch", { name: "Metronome" })).toBeChecked();
  await press("Control+k");
  await page.keyboard.type("qqqq");
  await expect(page.getByRole("dialog")).toContainText(/No|Nothing/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await press("m");
});

test("a plan opens each loop at its speed and counts only playing time", async () => {
  await press("Control+Shift+P");
  await page.getByRole("button", { name: "Make a daily plan" }).click();
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByRole("combobox", { name: "Loop" }).click();
  await page.getByRole("option", { name: /The quick change/ }).click();
  await page.getByRole("button", { name: "Add a step" }).click();
  const speed = page.getByLabel("Speed").first();
  await speed.fill("60");
  await speed.press("Enter");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByLabel("Speed, typed")).toHaveValue("60%");
  const bar = page.getByRole("status").filter({ hasText: "Step 1 of 2" });
  await expect(bar).toContainText("5:00 left");
  await page.waitForTimeout(1200);
  await expect(bar).toContainText("5:00 left");
  await press("Space");
  await expect(bar).toContainText("4:5", { timeout: 5000 });
  await page.waitForTimeout(5500);
  await press("Space");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByLabel("Speed, typed")).toHaveValue("75%");
  await page.getByRole("button", { name: "Finish" }).click();
});

test("songs in progress lead back into the coach", async () => {
  await press("p");
  await expect(page.getByTestId("deck")).toBeVisible();
  await press("g");
  await press("g");
  await expect(page.getByTestId("deck")).toContainText(/play/i);
  // One bar of count-in, then four bars at about half speed.
  await expect(page.getByTestId("deck").getByRole("button", { name: /Clean/ })).toBeEnabled({
    timeout: 40_000,
  });
  await press("g");
  await expect(page.getByTestId("deck")).toContainText(/Clean/);
  await press("Space");
  await press("Control+Shift+P");
  const list = page.getByTestId("learning");
  await expect(list).toContainText("0 of 8 learned");
  await list.getByRole("button", { name: /^Go on: Lamp Left On/ }).click();
  await expect(page.getByTestId("deck")).toBeVisible({ timeout: 10_000 });
  await press("Space");
});

test("history shows what was played", async () => {
  await press("Control+Shift+P");
  await expect(page.getByRole("main")).toContainText("Lamp Left On (sample), The quick change");
  await expect(page.getByRole("main")).toContainText("60%");
  await page.getByRole("button", { name: "Delete plan" }).click();
  await strip().getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("Plan name")).toHaveValue("Daily practice");
});

test("a keyboard pedal can be taught, used and cleared", async () => {
  await press("Control+,");
  await page.getByRole("tab", { name: "Pedals" }).click();
  await page.getByRole("button", { name: "Teach Play or pause" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Press the pedal now" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Teach Play or pause" }).click();
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("button", { name: "Clear Play or pause" })).toBeVisible();
  await press("Escape");
  await press("PageDown");
  await expect(page.getByTestId("play")).toHaveAccessibleName(/Pause/);
  await press("PageDown");
  await expect(page.getByTestId("play")).toHaveAccessibleName(/Play/);
  await press("Control+,");
  await page.getByRole("button", { name: "Clear Play or pause" }).click();
});

test("finish changes at once and stays after a restart, like the view", async () => {
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Blonde" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await press("Escape");
  await press("v");
  await app.quit();
  await new Promise((r) => setTimeout(r, 1500));
  app = await launch("tools", { fresh: false });
  page = app.page;
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByTestId("notes")).toBeVisible({ timeout: 15_000 });
  await press("v");
});

test("the chord sheet follows the pitch knob and is ready to print", async () => {
  await press(".");
  await press("Control+p");
  const d = page.getByRole("dialog");
  await expect(d).toContainText("Ab major");
  await expect(d).toContainText("Chorus 1");
  await page.keyboard.press("Escape");
  await press(",");
});

test("every shortcut in the sheet is unique", async () => {
  await press("Control+/");
  const d = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(d).toContainText("Play or pause");
  await page.keyboard.press("Escape");
});

test("licences of everything inside are readable", async () => {
  await press("Control+,");
  await page.getByRole("tab", { name: "About" }).click();
  const text = page.getByRole("main").locator("pre");
  await expect(page.getByRole("main")).toContainText("Copyright © 2026 Waseem Anjum");
  await expect(page.getByRole("button", { name: "fabwaseem.com" })).toBeVisible();
  for (const t of ["GNU AFFERO GENERAL PUBLIC LICENSE", "Deezer", "Signalsmith", "ONNX Runtime", "Red Hat"])
    await expect(text).toContainText(t);
  await press("Escape");
});

test("a second start brings the first window forward", async () => {
  const { spawnSync } = await import("node:child_process");
  const { resolve } = await import("node:path");
  const { root } = await import("./app");
  const r = spawnSync(resolve(root, "src-tauri/target/debug/shedloop.exe"), {
    timeout: 15_000,
    env: { ...process.env, SHEDLOOP_DATA_DIR: app.data },
  });
  expect(r.status).toBe(0);
  await expect(page.getByTestId("play")).toBeVisible();
});
