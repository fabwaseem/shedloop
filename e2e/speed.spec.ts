// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** How fast it feels with a big library and a long song: SPEED=1 npx playwright test speed. Numbers go into docs/PERFORMANCE.md. */
import { execFileSync } from "node:child_process";
import { closeSync, openSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page, test } from "@playwright/test";
import { type App, answerOpen, launch, root } from "./app";

test.skip(!process.env.SPEED, "only when asked for");
let app: App;
let page: Page;
const MINUTES = 10;
const BUDGET = 100;

/** A made-up band for ten minutes: chords, bass and drum hits. */
function longSong(path: string) {
  const f = openSync(path, "w");
  const [rate, n] = [44_100, 44_100 * 60 * MINUTES];
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + n * 4, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(n * 4, 40);
  writeSync(f, h);
  const roots = [98, 130.8, 146.8, 98];
  for (let from = 0; from < n; from += rate) {
    const b = Buffer.alloc(rate * 4);
    for (let i = 0; i < rate; i++) {
      const t = (from + i) / rate;
      const r = roots[Math.floor(t / 2) % 4] as number;
      const beat = t % 0.5;
      const v =
        0.12 *
          (Math.sin(6.2832 * r * 2 * t) + Math.sin(6.2832 * r * 2.52 * t) + Math.sin(6.2832 * r * 3 * t)) +
        0.2 * Math.sin(6.2832 * (r / 2) * t) +
        0.4 * Math.exp(-beat * 40) * Math.sin(6.2832 * 60 * beat);
      const s = Math.round(v * 20_000);
      b.writeInt16LE(s, i * 4);
      b.writeInt16LE(s, i * 4 + 2);
    }
    writeSync(f, b);
  }
  closeSync(f);
}
/** Milliseconds from the key until the page has drawn the result: the middle and the worst of several. */
async function press(key: string, code: string, ctrl: boolean, done: string) {
  return page.evaluate(
    async ([key, code, ctrl, done]) => {
      const ok = new Function(`return ${done}`) as () => boolean;
      const t = performance.now();
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: key as string,
          code: code as string,
          ctrlKey: !!ctrl,
          bubbles: true,
          cancelable: true,
        }),
      );
      while (!ok()) {
        if (performance.now() - t > 5000) return 5000;
        await new Promise(requestAnimationFrame);
      }
      return performance.now() - t;
    },
    [key, code, ctrl, done] as const,
  );
}
const rows: [string, number, number][] = [];
async function measure(name: string, go: () => Promise<number>, back: () => Promise<unknown>, times = 9) {
  const all: number[] = [];
  for (let i = 0; i < times; i++) {
    all.push(await go());
    await back();
    await page.waitForTimeout(250);
  }
  all.sort((a, b) => a - b);
  const mid = all[Math.floor(times / 2)] as number;
  rows.push([name, mid, all.at(-1) as number]);
  console.log(`${name}: ${mid.toFixed(0)} ms, worst ${all.at(-1)?.toFixed(0)} ms`);
  expect.soft(mid, name).toBeLessThan(BUDGET);
}
const memory = (pid: number) =>
  Number(
    execFileSync("powershell", [
      "-NoProfile",
      "-c",
      `(Get-Process -Id ${pid}).PrivateMemorySize64`,
    ]).toString(),
  ) / 1e6;

test("a long song and a big library", async () => {
  test.setTimeout(1_700_000);
  const file = resolve(root, ".fixtures/long.wav");
  longSong(file);
  app = await launch("speed");
  page = app.page;
  answerOpen(file);
  let t = Date.now();
  await page.keyboard.press("Control+o");
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
  console.log(`${MINUTES} minute song: open and drawn after ${((Date.now() - t) / 1000).toFixed(1)} s`);
  t = Date.now();
  let peak = 0;
  const pace: string[] = [];
  while (!(await page.getByRole("button", { name: "Mute Drums" }).count())) {
    peak = Math.max(peak, memory(app.pid));
    if (Date.now() - t > 1_400_000) throw new Error("separation took too long");
    const at = (await page.getByRole("main").textContent())?.match(/Separating (\d+)%/)?.[1];
    if (at && pace.length <= Number(at) / 10)
      pace.push(`${at}% at ${((Date.now() - t) / 1000).toFixed(0)} s`);
    await page.waitForTimeout(1500);
  }
  console.log(
    `separated ${((Date.now() - t) / 1000).toFixed(0)} s later, at most ${peak.toFixed(0)} MB. Pace: ${pace.join(", ")}`,
  );
  await app.quit();

  const db = new DatabaseSync(resolve(app.data, "library.db"));
  const cols = (db.prepare("PRAGMA table_info(songs)").all() as { name: string }[])
    .map((c) => c.name)
    .filter((c) => !["id", "title", "stems"].includes(c));
  db.exec("BEGIN");
  const add = db.prepare(
    `INSERT INTO songs (id, title, stems, ${cols}) SELECT ?, ?, 'none', ${cols} FROM songs LIMIT 1`,
  );
  for (let i = 0; i < 2000; i++) add.run(i.toString(16).padStart(32, "0"), `Song ${i} of a big library`);
  db.exec("COMMIT");
  db.close();
  t = Date.now();
  app = await launch("speed", { fresh: false });
  page = app.page;
  await page
    .getByRole("navigation", { name: "Songs" })
    .getByRole("button", { name: /^long/ })
    .first()
    .waitFor();
  console.log(`2,001 songs: listed ${Date.now() - t} ms after the start`);
  await page.getByRole("textbox", { name: "Search songs" }).fill("long");
  await page
    .getByRole("navigation", { name: "Songs" })
    .getByRole("button", { name: /^long/ })
    .first()
    .click();
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  await page.locator("body").press("Escape");
  const playing = "!!document.querySelector('[data-testid=play][aria-label^=Pause]')";
  await measure(
    "Play",
    () => press(" ", "Space", false, playing),
    () => press(" ", "Space", false, `!(${playing})`),
  );
  const dialog = "!!document.querySelector('[role=dialog]')";
  await measure(
    "Command palette, 2,001 songs",
    () => press("k", "KeyK", true, dialog),
    async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    },
  );
  const notes =
    "[...document.querySelectorAll('[aria-pressed=true]')].some(e => e.textContent.includes('Notes'))";
  await measure(
    "Switch view",
    () => press("v", "KeyV", false, notes),
    () => press("v", "KeyV", false, `!(${notes})`),
  );
  await measure(
    "Set a loop start",
    () => press("[", "BracketLeft", false, "document.body.textContent.includes('Loop start set')"),
    async () => {
      await page.getByRole("button", { name: "Dismiss" }).first().click();
      await expect(page.getByText("Loop start set")).toHaveCount(0);
    },
  );
  const frames = await page.evaluate(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }),
    );
    const gaps: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 300; i++) {
      await new Promise(requestAnimationFrame);
      gaps.push(performance.now() - last);
      last = performance.now();
    }
    gaps.sort((a, b) => a - b);
    return { mid: gaps[150] as number, p95: gaps[285] as number };
  });
  console.log(
    `While playing: a frame every ${frames.mid.toFixed(1)} ms, 95% under ${frames.p95.toFixed(1)} ms`,
  );
  console.log(`Program memory with the long song open: ${memory(app.pid).toFixed(0)} MB`);
  await app.quit();
});
