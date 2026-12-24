// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Bringing songs in, separating them, and what happens when things go wrong. */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type App, answerOpen, launch, root } from "./app";

const songs = resolve(root, ".fixtures/songs");
const file = (n: string) => resolve(songs, n);
const FOUR = "The Fixtures - Four Chords.wav";
let app: App;
let page: Page;
const list = () => page.getByRole("navigation", { name: "Songs" });
const row = (t: string | RegExp) => list().getByRole("button", { name: t }).first();
const strip = () => page.getByRole("contentinfo");
const press = (k: string) => page.locator("body").press(k);
const add = async (...names: string[]) => {
  answerOpen(names.map(file).join("\n"));
  await press("Control+o");
};
const menu = async (title: string, item: string | RegExp) => {
  await list()
    .getByRole("button", { name: `Actions for ${title}` })
    .click({ force: true });
  await page.getByRole("menuitem", { name: item }).last().click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  app = await launch("library");
  page = app.page;
});
test.afterAll(async () => app?.quit());

test("a file opens as soon as it is read, with its beats and chords", async () => {
  await add(FOUR);
  await expect(page.getByRole("heading", { name: "Four Chords" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("main")).toContainText(/\d+\.\d bpm/, { timeout: 30_000 });
});

test("separating starts by itself until that is turned off", async () => {
  await expect(strip()).toContainText("Separating Four Chords", { timeout: 15_000 });
  await strip().getByRole("button", { name: "Cancel separating Four Chords" }).click();
  await expect(strip()).not.toContainText("Separating", { timeout: 20_000 });
  await press("Control+,");
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("checkbox", { name: "Separate when I add a song" }).click();
  await press("Escape");
});

test("broken, empty and unsupported files are explained", async () => {
  await add("Broken.mp3", "Empty.wav", "Notes.txt");
  for (const n of ["Broken.mp3", "Empty.wav", "Notes.txt"])
    await expect(strip()).toContainText(n, { timeout: 20_000 });
  const alerts = strip().getByRole("alert");
  await expect(alerts.first()).toBeVisible();
  for (const t of await alerts.allTextContents()) {
    console.log("message:", t);
    expect(t).not.toMatch(/Error|undefined|os error|panick/);
  }
  while (await strip().getByRole("button", { name: "Dismiss" }).count())
    await strip().getByRole("button", { name: "Dismiss" }).first().click();
});

test("several files at once, one very long name, one long song", async () => {
  const names = readdirSync(songs).filter(
    (n) => /\.(wav|mp3)$/.test(n) && !/Broken|Empty|Four Chords/.test(n),
  );
  await add(...names);
  await expect(row(/Long Jam/)).toBeVisible({ timeout: 60_000 });
  await expect(row(/Slow Motion Dream/)).toBeVisible();
  await expect(strip()).not.toContainText("Reading", { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("separating shows progress, queues, and can be cancelled", async () => {
  // Separation steps aside for other programs, so a busy PC makes it slow.
  test.setTimeout(400_000);
  await menu("Long Jam", "Separate the parts");
  await menu("Four Chords", "Separate the parts");
  await expect(strip()).toContainText(/Separating Long Jam/, { timeout: 15_000 });
  await expect(strip()).toContainText("1 waiting");
  await expect(strip()).toContainText(/[1-9]%/, { timeout: 40_000 });
  await strip().getByRole("button", { name: "Cancel separating Long Jam" }).click();
  await expect(strip()).toContainText(/Separating Four Chords/, { timeout: 20_000 });
  const t = Date.now();
  await expect(strip()).not.toContainText("Separating", { timeout: 300_000 });
  console.log(`24 s of music separated in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  await row(/^Four Chords/).click();
  await expect(page.getByRole("button", { name: "Mute Drums" })).toBeVisible();
  // The cancelled song kept no half-made parts.
  const dirs = readdirSync(resolve(app.data, "songs"));
  for (const d of dirs)
    expect(readdirSync(resolve(app.data, "songs", d)).filter((n) => /part|tmp/i.test(n))).toEqual([]);
});

test("a song in the middle of separating continues after the program is killed", async () => {
  await menu("Long Jam", "Separate the parts");
  await expect(strip()).toContainText(/Separating Long Jam/, { timeout: 15_000 });
  await app.kill();
  await new Promise((r) => setTimeout(r, 1500));
  app = await launch("library", { fresh: false });
  page = app.page;
  await expect(strip()).toContainText(/Separating Long Jam|1 waiting/, { timeout: 20_000 });
  // The last song and its parts are back too.
  await expect(page.getByRole("heading", { name: "Four Chords" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mute Drums" })).toBeVisible();
  await strip()
    .getByRole("button", { name: /^Cancel separating/ })
    .click();
});

test("rename, search, sort, bin, undo and delete for good", async () => {
  await menu("Four Chords", "Rename");
  await page.getByRole("textbox", { name: "Title" }).fill("Four Chords, live");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row(/^Four Chords, live/)).toBeVisible();
  await press("Control+f");
  await page.getByLabel("Search songs").fill("jam");
  await expect(row(/^Four Chords, live/)).toBeHidden();
  await expect(row(/^Long Jam/)).toBeVisible();
  await page.getByLabel("Search songs").fill("zzz");
  await expect(list()).toContainText('No song matches "zzz"');
  await page.getByRole("button", { name: "Clear search" }).click();
  await menu("Slow Motion Dream", "Move to the bin");
  await strip().getByRole("button", { name: "Undo" }).click();
  await expect(row(/^Slow Motion Dream/)).toBeVisible();
  await menu("Slow Motion Dream", "Move to the bin");
  await list().getByRole("button", { name: /^Bin/ }).click();
  await menu("Slow Motion Dream", "Delete for good");
  await page.getByRole("dialog").getByRole("button", { name: "Delete for good" }).click();
  await expect(list()).toContainText("The bin is empty.");
  await list().getByRole("button", { name: "Leave the bin" }).click();
  expect(existsSync(file("Slow Motion Dream.mp3"))).toBe(true);
});

test("exports everything as a zip", async () => {
  rmSync(resolve(root, ".fixtures/dialogs"), { recursive: true, force: true });
  await press("Control+,");
  await page.getByRole("tab", { name: "Library and data" }).click();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(resolve(root, ".fixtures/dialogs"), { recursive: true });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(strip()).toContainText(/Saved .*\.zip/, { timeout: 20_000 });
});

test("moves the library to another folder, whole and readable", async () => {
  const { existsSync, readFileSync, rmSync: remove } = await import("node:fs");
  const target = resolve(root, ".fixtures/dialogs/moved");
  remove(target, { recursive: true, force: true });
  const songs = await page.getByRole("navigation", { name: "Songs" }).textContent();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 60_000 });
  const now = resolve(target, "Shedloop");
  expect(JSON.parse(readFileSync(resolve(app.data, "location.json"), "utf8")).path).toBe(now);
  expect(existsSync(resolve(app.data, "library.db")), "the old copy stays").toBe(true);
  await app.kill();
  app = await launch("library", { fresh: false, env: { SHEDLOOP_DATA_DIR: now } });
  page = app.page;
  await expect(page.getByRole("navigation", { name: "Songs" })).toHaveText(songs ?? "", { timeout: 20_000 });
  await page.getByRole("navigation", { name: "Songs" }).locator("[aria-current],button").nth(3).click();
  await page.locator("body").press("Escape");
});
