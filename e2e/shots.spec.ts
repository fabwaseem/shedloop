// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/**
 * Pictures of every screen for review: SHOTS=1 npx playwright test shots. Also finds text that is cut off.
 * DOCS=1 makes the few light pictures in docs/screenshots instead, with invented songs only.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page, test } from "@playwright/test";
import { type App, answerOpen, launch, root } from "./app";

const docs = !!process.env.DOCS;
test.skip(!process.env.SHOTS && !docs, "only when asked for");
const out = resolve(root, docs ? "docs/screenshots" : ".fixtures/shots");
const songs = resolve(root, ".fixtures/songs");
const SIZES = {
  small: [1024, 700, 1],
  usual: [1440, 900, 1],
  large: [2560, 1440, 1],
  scaled: [1280, 800, 1.5],
} as const;
type Size = keyof typeof SIZES;
let app: App;
let page: Page;
const press = (k: string) => page.locator("body").press(k);
const tab = (t: string) => page.getByRole("tab", { name: new RegExp(`^${t}`) }).click();

async function size(s: Size) {
  const [width, height, deviceScaleFactor] = SIZES[s];
  const c = await page.context().newCDPSession(page);
  await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
  await page.waitForTimeout(400);
}
/** Text that does not fit and does not say so with an ellipsis, and controls outside the window. */
const cut = () =>
  page.evaluate(() => {
    const bad: string[] = [];
    if (
      document.documentElement.scrollLeft ||
      document.body.scrollLeft ||
      document.getElementById("root")?.scrollLeft
    )
      bad.push("the page slid sideways");
    const head = document.querySelector("[data-testid=head]")?.getBoundingClientRect();
    for (const e of document.querySelectorAll<HTMLElement>("[data-testid=head] button"))
      if (head && e.getBoundingClientRect().right > head.right + 1)
        bad.push(`over the edge: ${e.outerHTML.slice(0, 120)}`);
    for (const e of document.querySelectorAll<HTMLElement>("body *")) {
      const s = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      if (r.width < 2 || s.visibility === "hidden" || e.closest("svg,[aria-hidden=true]")) continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      if (
        own &&
        e.scrollWidth > e.clientWidth + 1 &&
        /hidden|clip/.test(s.overflowX) &&
        s.textOverflow !== "ellipsis"
      )
        bad.push(`cut: ${e.outerHTML.slice(0, 120)}`);
      if (
        e.matches("button,input,[role=slider],[role=switch]") &&
        !e.closest(".grille,.overflow-y-auto,.overflow-x-auto") &&
        (r.right > innerWidth + 1 || r.bottom > innerHeight + 1)
      )
        bad.push(`outside: ${e.outerHTML.slice(0, 120)}`);
    }
    return bad;
  });
async function shot(name: string) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
  await page.screenshot({ path: resolve(out, `${name}.png`) });
  const bad = await cut();
  if (bad.length) console.log(name, bad.slice(0, 5));
  expect.soft(bad, name).toEqual([]);
}
async function look(theme: "light" | "dark") {
  await press("Control+,");
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: theme === "light" ? "Blonde" : "Black panel" }).click();
  await press("Escape");
}

/** How many songs have been separated. */
const done = async () => {
  const w = window as unknown as {
    __TAURI_INTERNALS__: { invoke: (c: string) => Promise<{ stems: string }[]> };
  };
  return (await w.__TAURI_INTERNALS__.invoke("list_songs")).filter((s) => s.stems === "separated").length;
};

test("every screen", async () => {
  test.setTimeout(500_000);
  mkdirSync(out, { recursive: true });
  app = await launch("shots", {
    env: { SHEDLOOP_MIC_FILE: resolve(songs, "The Fixtures - Four Chords.wav") },
  });
  page = app.page;
  await page.emulateMedia({ colorScheme: "light" });
  await size("usual");
  await shot("light-welcome");
  await page.getByRole("main").getByRole("button", { name: "Open the sample song" }).click();
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await expect(page.getByTestId("coach-next")).toBeVisible({ timeout: 20_000 });
  const added = ["The Fixtures - Four Chords.wav", ...(docs ? [] : ["Slow Motion Dream.mp3"])];
  answerOpen(added.map((f) => resolve(songs, f)).join("\n"));
  await press("Control+o");
  await expect.poll(() => page.evaluate(done), { timeout: 240_000 }).toBe(added.length);
  // Some weeks of practice, so that progress has something to show.
  await app.quit();
  const db = new DatabaseSync(resolve(app.data, "library.db"));
  const row = db.prepare("SELECT song_id, part, passages FROM coach").get() as {
    song_id: string;
    part: string;
    passages: string;
  };
  const own = (JSON.parse(row.passages) as { start: number; end: number; sameAs: number | null }[]).filter(
    (p) => p.sameAs === null,
  );
  const put = db.prepare("INSERT INTO attempts (id, song_id, part, at, doc) VALUES (?, ?, ?, ?, ?)");
  let n = 0;
  for (const [daysAgo, list] of [
    [
      9,
      [
        [0, 0.55],
        [0, 0.6],
      ],
    ],
    [
      8,
      [
        [0, 0.7],
        [1, 0.6],
      ],
    ],
    [
      6,
      [
        [0, 0.8],
        [1, 0.75],
        [2, 0.6],
      ],
    ],
    [
      5,
      [
        [0, 0.95],
        [1, 0.8],
        [3, 0.7],
      ],
    ],
    [
      3,
      [
        [0, 1],
        [0, 1],
        [2, 0.8],
        [3, 0.85],
      ],
    ],
    [
      1,
      [
        [1, 1],
        [1, 1],
        [2, 0.9],
        [4, 0.75],
      ],
    ],
  ] as [number, [number, number][]][])
    for (const [i, speed] of list) {
      const p = own[i];
      if (!p) continue;
      const at = Date.now() - daysAgo * 86_400_000 + n++ * 60_000;
      const id = String(n).padStart(32, "0");
      put.run(
        id,
        row.song_id,
        row.part,
        at,
        JSON.stringify({ id, start: p.start, end: p.end, speed, clean: true, score: 0.9, bars: [], at }),
      );
    }
  db.close();
  app = await launch("shots", {
    fresh: false,
    env: { SHEDLOOP_MIC_FILE: resolve(songs, "The Fixtures - Four Chords.wav") },
  });
  page = app.page;
  await size("usual");
  await page
    .getByRole("navigation", { name: "Songs" })
    .getByRole("button", { name: /^Lamp Left On/ })
    .first()
    .click();
  await expect(page.getByTestId("progress")).toBeVisible({ timeout: 20_000 });

  // A plan and a little history.
  await press("Control+Shift+P");
  await page.getByRole("button", { name: "Make a daily plan" }).click();
  await page.getByRole("button", { name: "Add a step" }).click();
  await press("Escape");
  await press("Space");
  await page.waitForTimeout(6000);
  await press("Space");
  await press("r");
  await page.waitForTimeout(2500);
  await press("r");
  await expect(page.getByRole("contentinfo")).toContainText("Saved Take 1");

  if (docs) {
    await look("light");
    await tab("Coach");
    await page.addStyleTag({ content: "[data-testid=test-mode]{visibility:hidden}" });
    await page.getByRole("contentinfo").getByRole("button", { name: "Dismiss" }).click();
    await size("scaled");
    await shot("song");
    await press("v");
    await expect(page.getByText("Listening for notes")).toHaveCount(0, { timeout: 40_000 });
    await shot("notes");
    await press("v");
    await press("p");
    await expect(page.getByTestId("deck")).toBeVisible();
    await page.waitForTimeout(4500);
    await shot("coach");
    await press("Space");
    await press("Control+Shift+P");
    await shot("practice");
    await press("Escape");
    await press("t");
    await page.waitForTimeout(800);
    await shot("tuner");
    await press("Escape");
    return app.quit();
  }
  for (const theme of ["light", "dark"] as const) {
    await look(theme);
    await size("usual");
    for (const t of ["Loops", "Notes", "Takes", "Song", "Coach"]) {
      await tab(t);
      await shot(`${theme}-song-${t.toLowerCase()}`);
    }
    await press("v");
    await expect(page.getByText("Listening for notes")).toHaveCount(0, { timeout: 40_000 });
    await shot(`${theme}-notes-view`);
    await press("v");
    await tab("Loops");
    await press("l");
    await press("Shift+t");
    await page.waitForTimeout(3000);
    await shot(`${theme}-trainer`);
    await press("Space");
    await press("l");
    await tab("Coach");
    await press("p");
    await expect(page.getByTestId("deck")).toBeVisible();
    await page.waitForTimeout(4500);
    await shot(`${theme}-coach-running`);
    await size("small");
    await shot(`${theme}-coach-running-1024x700`);
    await size("usual");
    await press("Space");
    await press("Control+Shift+P");
    await shot(`${theme}-practice`);
    await press("Control+,");
    for (const t of await page.getByRole("tab").allTextContents()) {
      await page.getByRole("tab", { name: t, exact: true }).click();
      await shot(`${theme}-settings-${t.toLowerCase().replaceAll(" ", "-")}`);
    }
    await press("Escape");
    for (const [k, name] of [
      ["Control+k", "palette"],
      ["Control+/", "shortcuts"],
      ["Control+e", "export"],
      ["Control+p", "sheet"],
      ["t", "tuner"],
    ] as const) {
      await press(k);
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(300);
      await shot(`${theme}-${name}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    for (const s of ["small", "large", "scaled"] as const) {
      await size(s);
      const [w, h, d] = SIZES[s];
      const label = `${w}x${h}${d > 1 ? "-150pct" : ""}`;
      await shot(`${theme}-song-${label}`);
      await press("v");
      await shot(`${theme}-notes-${label}`);
      await press("v");
      await press("Control+Shift+P");
      await shot(`${theme}-practice-${label}`);
      await press("Control+,");
      await shot(`${theme}-settings-${label}`);
      await press("Escape");
    }
  }
  await app.quit();
});
