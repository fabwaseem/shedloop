// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The practice coach, run as a player would, on silent output. The "player" is the app hearing its own part. */
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type App, launch, root } from "./app";

const capture = resolve(root, ".fixtures/coach.f32");
let app: App;
let page: Page;
const press = (k: string) => page.locator("body").press(k);
const deck = () => page.getByTestId("deck");
const phase = (p: string, timeout = 20_000) => expect(deck()).toHaveAttribute("data-phase", p, { timeout });
const speed = () => page.getByTestId("coach-speed");
const shot = (n: string) => page.screenshot({ path: resolve(root, `.fixtures/coach-${n}.png`) });

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  writeFileSync(capture, "");
  app = await launch("coach", { env: { SHEDLOOP_CAPTURE: capture, SHEDLOOP_MIC_FILE: "output" } });
  page = app.page;
  await page.getByRole("main").getByRole("button", { name: "Open the sample song" }).click();
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
});
test.afterAll(async () => {
  await app?.quit();
  rmSync(capture, { force: true });
});

test("plans the song around the chosen part", async () => {
  await expect(page.getByTestId("coach-next")).toContainText(/Start bars \d+ to \d+ at \d+%/, {
    timeout: 15_000,
  });
  await expect(page.getByTestId("road").getByRole("button").first()).toBeVisible();
  await expect(page.getByRole("complementary")).toContainText(/0 of \d+ passages learned/);
  await shot("plan");
});

test("plays the part first, then waits for the player's verdict and climbs", async () => {
  await press("p");
  await phase("demo");
  await shot("demo");
  const from = await speed().textContent();
  await press("g");
  await phase("playing");
  // A false start goes back to the beginning without counting.
  await page.waitForTimeout(800);
  await press("x");
  await phase("playing");
  await phase("asking", 40_000);
  await shot("asking");
  await press("g");
  await phase("playing");
  await expect(deck()).toContainText("Clean. Up to");
  expect(Number.parseInt((await speed().textContent()) ?? "", 10)).toBe(Number.parseInt(from ?? "", 10) + 5);
  await expect(page.getByTestId("road")).toContainText(from ?? "?");
});

test("two misses in a row slow it down", async () => {
  test.setTimeout(120_000);
  const at = Number.parseInt((await speed().textContent()) ?? "", 10);
  await phase("asking", 40_000);
  await press("x");
  await phase("playing");
  await expect(deck()).toContainText("Same speed again.");
  await phase("asking", 40_000);
  await press("x");
  await phase("playing");
  await expect(deck()).toContainText("for now");
  expect(Number.parseInt((await speed().textContent()) ?? "", 10)).toBe(at - 10);
});

test("Space stops it and the player's own settings return", async () => {
  await press("Space");
  await expect(deck()).toHaveCount(0);
  await expect(page.getByLabel("Speed, typed")).toHaveValue("100%");
  await expect(page.getByTestId("play")).toHaveAttribute("aria-label", "Play");
});

test("listens, hears clean playing and finds a wrong bar", async () => {
  test.setTimeout(240_000);
  // Only the part is heard, so the microphone gets a player who copies it exactly.
  for (const k of ["1", "2", "3"]) await press(k);
  await page.getByRole("combobox", { name: "My part in the mix" }).click();
  await page.getByRole("option", { name: "Full" }).click();
  await page.getByRole("checkbox", { name: /Listen to me/ }).click();
  await page.getByLabel("Goal speed").fill("70");
  await page.getByLabel("Goal speed").press("Enter");
  await press("p");
  await expect(deck()).toBeVisible();
  if ((await deck().getAttribute("data-phase")) === "demo") await press("g");
  await phase("playing");
  await page.waitForTimeout(3000);
  await shot("listening");
  await expect(deck().getByRole("listitem", { name: /right/ })).toHaveCount(4, { timeout: 60_000 });
  await expect(deck()).toContainText("Clean.");
  await shot("heard");
  // Two semitones off for the third bar.
  const lamp = (n: number) => deck().getByRole("listitem").nth(n);
  await expect(lamp(2)).toHaveAttribute("data-now", "true", { timeout: 30_000 });
  await press(".");
  await press(".");
  await expect(lamp(3)).toHaveAttribute("data-now", "true", { timeout: 30_000 });
  await press(",");
  await press(",");
  await expect(
    deck()
      .getByRole("listitem", { name: /slipped/ })
      .first(),
  ).toBeVisible({ timeout: 40_000 });
  await expect(deck()).toContainText(/slipped/);
  await shot("slipped");
  // The player disagrees.
  await deck().getByRole("button", { name: "That was clean" }).click();
  await expect(deck()).toContainText("Clean.");
  await press("Space");
  await expect(deck()).toHaveCount(0);
});

test("progress survives a crash", async () => {
  await app.kill();
  app = await launch("coach", { fresh: false });
  page = app.page;
  await expect(page.getByTestId("progress")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Go on" })).toBeVisible();
});
