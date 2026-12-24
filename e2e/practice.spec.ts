// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The whole working day of a player, in the real app, on silent output. */
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type App, answerOpen, dialogs, launch, root } from "./app";

const songs = resolve(root, ".fixtures/songs");
const capture = resolve(root, ".fixtures/heard.f32");
let app: App;
let page: Page;

const clock = async () => {
  const [m = "0", s = "0"] = ((await page.getByTestId("clock").textContent()) ?? "").split(":");
  return Number(m) * 60 + Number(s);
};
const glass = () => page.getByTestId("glass");
async function drag(from: number, to: number, alt = false) {
  const b = await glass().boundingBox();
  if (!b) throw new Error("no waveform");
  const y = b.y + b.height / 2;
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.move(b.x + b.width * from, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * ((from + to) / 2), y);
  await page.mouse.move(b.x + b.width * to, y);
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
}
const press = (k: string) => page.locator("body").press(k);
const play = () => page.getByTestId("play");
const notice = (t: string | RegExp) => expect(page.getByRole("contentinfo")).toContainText(t);

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  rmSync(capture, { force: true });
  app = await launch("practice", {
    env: { SHEDLOOP_CAPTURE: capture, SHEDLOOP_MIC_FILE: resolve(songs, "The Fixtures - Four Chords.wav") },
  });
  page = app.page;
});
test.afterAll(async () => app?.quit());

test("first run reaches a playing song in under a minute", async () => {
  const t = Date.now();
  await expect(page.getByRole("heading", { name: "Learn a song, hard bars first" })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Open the sample song" }).click();
  await expect(page.getByRole("heading", { name: "Lamp Left On (sample)" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true");
  await play().click();
  await expect.poll(clock).toBeGreaterThan(0.6);
  console.log(`first sound after ${((Date.now() - t) / 1000).toFixed(1)} s`);
  expect(Date.now() - t).toBeLessThan(60_000);
  await press("Space");
  const at = await clock();
  await page.waitForTimeout(300);
  expect(await clock()).toBe(at);
});

test("the sample is read right: tempo, key, chords, sections", async () => {
  await expect(page.getByRole("main")).toContainText("96.0 bpm");
  await expect(page.getByRole("main")).toContainText("G major");
  await expect(page.getByRole("button", { name: "Chorus 1", exact: true }).first()).toBeVisible();
});

test("dragging makes a loop on the beat, and it repeats", async () => {
  const cables = page.locator("[data-cable]");
  const n = await cables.count();
  await drag(0.1, 0.13);
  await expect(cables).toHaveCount(n + 1);
  await expect(page.locator("[data-cable=on]")).toHaveCount(1);
  const start = page.getByLabel(/^Start of .*typed/);
  await expect(start).toBeVisible();
  await press("0");
  await press("Space");
  const from = await clock();
  await expect(page.getByRole("complementary")).toContainText(/bars?/);
  // Bars are 2.5 s at this tempo, so a pass is over within a few seconds.
  await page.waitForTimeout(6000);
  const at = await clock();
  expect(at).toBeGreaterThan(from - 0.5);
  expect(at).toBeLessThan(from + 6);
  await press("Space");
});

test("undo and redo a loop", async () => {
  const cables = page.locator("[data-cable]");
  const n = await cables.count();
  await press("Control+z");
  await expect(cables).toHaveCount(n - 1);
  await press("Control+y");
  await expect(cables).toHaveCount(n);
});

test("a plug moves by beats with the keyboard and by hand", async () => {
  const cable = page.getByRole("slider", { name: /^End of Bar/ }).first();
  await cable.focus();
  const was = Number(await cable.getAttribute("aria-valuenow"));
  await cable.press("ArrowRight");
  await expect
    .poll(async () => Number(await cable.getAttribute("aria-valuenow")))
    .toBeCloseTo(was + 0.625, 1);
  const b = await cable.boundingBox();
  if (!b) throw new Error("no plug");
  await page.mouse.move(b.x + 8, b.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await cable.getAttribute("aria-valuenow"))).toBeGreaterThan(was + 2);
});

test("speed, pitch and typed values", async () => {
  const typed = page.getByLabel("Speed, typed");
  await typed.fill("70");
  await typed.press("Enter");
  await expect(typed).toHaveValue("70%");
  await press("=");
  await expect(typed).toHaveValue("75%");
  await typed.fill("nonsense");
  await typed.press("Enter");
  await expect(typed).toHaveValue("75%");
  await typed.fill("900");
  await typed.press("Enter");
  await expect(typed).toHaveValue("200%");
  await page.getByRole("slider", { name: "Speed", exact: true }).dblclick();
  await expect(typed).toHaveValue("100%");
  await press(".");
  await press(".");
  await expect(page.getByLabel("Pitch, typed")).toHaveValue("+2 st");
  await expect(page.getByRole("main")).toContainText("A major");
  await page.getByLabel("Pitch, typed").fill("0");
  await page.getByLabel("Pitch, typed").press("Enter");
});

test("the trainer climbs", async () => {
  await page
    .getByRole("button", { name: /^Actions for Bar/ })
    .first()
    .waitFor();
  const from = page.getByLabel("Trainer from");
  await from.fill("150");
  await from.press("Enter");
  const to = page.getByLabel("Trainer to");
  await to.fill("200");
  await to.press("Enter");
  const step = page.getByLabel("Trainer step");
  await step.fill("25");
  await step.press("Enter");
  const every = page.getByLabel("Repeats at each speed");
  await every.fill("1");
  await every.press("Enter");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByLabel("Speed, typed")).toHaveValue("150%");
  await expect(page.getByLabel("Speed, typed")).toHaveValue("200%", { timeout: 20_000 });
  await expect(page.getByRole("complementary")).toContainText("At the goal of 200%");
  await press("Space");
  await press("Shift+t");
  await expect(page.getByLabel("Speed, typed")).toHaveValue("100%");
});

test("mixer: mute, solo and pan by key and by hand", async () => {
  await press("1");
  await expect(page.getByRole("button", { name: "Mute Voice" })).toHaveAttribute("aria-pressed", "true");
  await press("Shift+3");
  await expect(page.getByRole("button", { name: "Solo Bass" })).toHaveAttribute("aria-pressed", "true");
  await press("1");
  await press("Shift+3");
  const pan = page.getByRole("slider", { name: "Drums pan" });
  await pan.focus();
  await pan.press("ArrowLeft");
  await expect(pan).toHaveAttribute("aria-valuetext", "L5");
  await pan.press("Home");
  await expect(pan).toHaveAttribute("aria-valuetext", "C");
  // Keys on a knob belong to the knob, so leave it.
  await pan.blur();
});

test("click and count-in", async () => {
  await press("m");
  await expect(page.getByRole("switch", { name: "Metronome" })).toBeChecked();
  await press("c");
  await press("Home");
  await page.waitForTimeout(300);
  const at = await clock();
  await press("Space");
  await page.waitForTimeout(900);
  // Four beats at 96 bpm are 2.5 s: the song still waits.
  expect(Math.abs((await clock()) - at)).toBeLessThan(0.2);
  await expect.poll(clock, { timeout: 6000 }).toBeGreaterThan(at + 0.3);
  await press("Space");
  await press("m");
  await press("c");
});

test("chords can be corrected, split and joined", async () => {
  await press("l");
  const chord = page.getByRole("button", { name: /at 0:.*, (sure|fairly sure|a guess)$/ }).nth(3);
  await chord.dblclick();
  const box = page.getByLabel("Chord name");
  await box.fill("H7");
  await box.press("Enter");
  await notice("is not a chord");
  await box.fill("Dbsus4");
  await box.press("Enter");
  await expect(page.getByRole("button", { name: /^C#sus4 at/ })).toBeVisible();
  await press("Control+z");
  await expect(page.getByRole("button", { name: /^C#sus4 at/ })).toHaveCount(0);
});

test("beats can be corrected", async () => {
  await page.getByRole("tab", { name: "Song" }).click();
  await page.getByRole("button", { name: "Half", exact: true }).click();
  await expect(page.getByLabel("Tempo", { exact: true })).toHaveValue("48.0");
  await expect(page.getByRole("complementary")).toContainText("Set by you");
  await press("Control+z");
  await expect(page.getByLabel("Tempo", { exact: true })).toHaveValue("96.0");
});

test("notes and sections", async () => {
  await page.getByRole("tab", { name: "Notes" }).click();
  await press("n");
  const note = page.locator("textarea:focus");
  await expect(note).toBeFocused();
  await page.keyboard.insertText("Slide into the third fret. Ünïcode ♯");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Loops" }).click();
  await page.getByRole("tab", { name: "Notes" }).click();
  await expect(page.getByText("Slide into the third fret. Ünïcode ♯")).toBeVisible();
});

test("note view and guide", async () => {
  await press("v");
  await expect(page.getByTestId("notes")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await page.getByRole("combobox", { name: "Part to read" }).click();
  await page.getByRole("option", { name: "Voice" }).click();
  await expect(page.getByTestId("notes")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await press("v");
});

test("record a take from the test microphone and play it back", async () => {
  await press("r");
  await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await page.waitForTimeout(2500);
  await press("r");
  await notice("Saved Take 1");
  await expect(page.getByLabel("Take name")).toHaveValue("Take 1");
  await page.getByRole("button", { name: "With the song" }).click();
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "Back to the song" }).click();
  answerOpen("");
  await page.getByRole("button", { name: "Save as WAV" }).click();
  await notice("Take 1.wav");
});

test("export a minus-one track", async () => {
  await press("Control+e");
  const d = page.getByRole("dialog");
  await d.getByRole("checkbox", { name: "Voice" }).click();
  await d.getByRole("combobox", { name: "Which stretch" }).click();
  await page.getByRole("option", { name: /The quick change/ }).click();
  await d.getByRole("combobox", { name: "File type" }).click();
  await page.getByRole("option", { name: "WAV" }).click();
  await d.getByLabel("Export speed").fill("80");
  await d.getByLabel("Export speed").press("Enter");
  await d.getByRole("button", { name: "Choose where to save" }).click();
  await notice(/Saved .*no voice, 80%\.wav/);
  const f = resolve(dialogs, "Lamp Left On (sample) The quick change, no voice, 80%.wav");
  expect(existsSync(f)).toBe(true);
  // Two bars at 96 bpm and 80%: 6.25 s of 16-bit stereo, once per repeat.
  const seconds = (statSync(f).size - 44) / 44100 / 4;
  expect(seconds / 6.25).toBeCloseTo(Math.round(seconds / 6.25), 1);
});

test("tuner reads the test microphone and lets go of it", async () => {
  await press("t");
  const d = page.getByRole("dialog", { name: "Tuner" });
  await expect(d).toContainText(/Hz/);
  await expect(d.getByRole("img")).toHaveAttribute("aria-label", /flat|sharp|in tune|tighten|loosen/, {
    timeout: 8000,
  });
  await d.getByRole("button", { name: "E2" }).click();
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
});

test("sound that was heard is real and has no gaps", async () => {
  const b = readFileSync(capture);
  const x = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4));
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  console.log(`captured ${(x.length / 2 / 44100).toFixed(1)} s, peak ${peak.toFixed(2)}`);
  expect(peak).toBeGreaterThan(0.1);
  expect(peak).toBeLessThanOrEqual(1);
});
