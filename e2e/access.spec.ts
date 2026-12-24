// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Can everyone use it: automated WCAG checks on every screen, the main job by keyboard alone, contrast mode. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, test } from "@playwright/test";
import { type App, launch } from "./app";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
let app: App;
let page: Page;
const press = (k: string) => page.locator("body").press(k);

async function check(screen: string) {
  // Fades are over before colours are measured.
  await page.waitForTimeout(350);
  await page.evaluate(axe);
  const found = await page.evaluate(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: axe adds itself to the window.
    const r = await (window as any).axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    });
    // Plugs sit where the music puts them, so two can be close together. Their times can also be typed
    // in full-size fields, and zooming moves them apart: both are exceptions named in WCAG 2.5.8.
    for (const v of r.violations)
      if (v.id === "target-size")
        v.nodes = v.nodes.filter((x: { html: string }) => !/aria-label="(Start|End) of /.test(x.html));
    return r.violations
      .filter((v: { nodes: unknown[] }) => v.nodes.length)
      .map((v: { id: string; nodes: { html: string; failureSummary: string }[] }) => ({
        id: v.id,
        n: v.nodes.length,
        first: v.nodes.slice(0, 3).map((x) => `${x.html.slice(0, 160)} :: ${x.failureSummary.slice(0, 260)}`),
      }));
  });
  if (found.length) console.log(screen, JSON.stringify(found, null, 1));
  expect
    .soft(
      found.map((f: { id: string }) => f.id),
      screen,
    )
    .toEqual([]);
}

test.describe.configure({ mode: "default" });
test.beforeAll(async () => {
  app = await launch("access");
  page = app.page;
});
test.afterAll(async () => app?.quit());

test("the first song is opened with the keyboard alone", async () => {
  await check("welcome");
  const sample = page.getByRole("main").getByRole("button", { name: "Open the sample song" });
  for (let i = 0; i < 25 && !(await sample.evaluate((e) => e === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(sample).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("waves")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
});

for (const theme of ["light", "dark"] as const)
  test(`every screen passes the automated checks, ${theme}`, async () => {
    test.setTimeout(150_000);
    const looks = { light: "Blonde", dark: "Black panel" };
    await press("Control+,");
    await page.getByRole("tab", { name: "Appearance" }).click();
    await page.getByRole("radio", { name: looks[theme] }).click();
    for (const t of await page.getByRole("tab").allTextContents()) {
      await page.getByRole("tab", { name: t, exact: true }).click();
      await check(`${theme} settings ${t}`);
    }
    await press("Escape");
    for (const t of ["Coach", "Loops", "Notes", "Takes", "Song"]) {
      await page.getByRole("tab", { name: new RegExp(`^${t}`) }).click();
      await check(`${theme} song ${t}`);
    }
    await press("v");
    await check(`${theme} notes view`);
    await press("v");
    await page.getByRole("tab", { name: "Coach" }).click();
    await press("p");
    await expect(page.getByTestId("deck")).toBeVisible();
    await check(`${theme} coach running`);
    await press("Space");
    await press("Control+Shift+P");
    await check(`${theme} practice`);
    await press("Escape");
    for (const [k, name] of [
      ["Control+k", "palette"],
      ["Control+/", "shortcuts"],
      ["Control+e", "export"],
      ["Control+p", "chord sheet"],
      ["t", "tuner"],
    ] as const) {
      await press(k);
      await expect(page.getByRole("dialog")).toBeVisible();
      await check(`${theme} ${name}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });

test("dialogs hold the focus and give it back", async () => {
  const b = page.getByRole("button", { name: "Export", exact: true });
  await b.focus();
  await page.keyboard.press("Enter");
  const d = page.getByRole("dialog");
  await expect(d).toBeVisible();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    expect(await d.evaluate((e) => e.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(b).toBeFocused();
});

test("a loop is made, moved, named and trained by keyboard", async () => {
  await press("Home");
  await press("[");
  for (let i = 0; i < 2; i++) await press("ArrowRight");
  await press("]");
  const start = page.getByRole("slider", { name: /^Start of Intro, bars|^Start of .*1/ }).first();
  await start.focus();
  const was = await start.getAttribute("aria-valuetext");
  await page.keyboard.press("ArrowRight");
  await expect(start).not.toHaveAttribute("aria-valuetext", was ?? "");
  await expect(start).toBeFocused();
  await press("Shift+t");
  await expect(page.getByRole("complementary")).toContainText(/Now \d+%/);
  await press("Space");
  await press("l");
});

test("everything reachable by Tab shows where it is and has a name", async () => {
  await page.getByRole("tab", { name: "Coach" }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const seen: string[] = [];
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      if (!e || e === document.body) return null;
      const s = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      const name =
        e.getAttribute("aria-label") ||
        e.textContent?.trim() ||
        e.title ||
        (e as HTMLInputElement).labels?.[0]?.textContent ||
        e.getAttribute("aria-labelledby");
      const marked =
        s.outlineStyle !== "none" || s.boxShadow !== "none" || e.matches(".value,[role=separator]");
      return { html: e.outerHTML.slice(0, 120), name, marked, seen: r.width > 0 && r.height > 0 };
    });
    if (!at) continue;
    if (seen.includes(at.html) && i > 40) break;
    seen.push(at.html);
    expect.soft(at.name, at.html).toBeTruthy();
    expect.soft(at.marked, `no focus mark: ${at.html}`).toBe(true);
    expect.soft(at.seen, `not visible: ${at.html}`).toBe(true);
  }
  console.log(`${seen.length} stops`);
  expect(seen.length).toBeGreaterThan(40);
});

test("Windows contrast themes and reduced motion", async () => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: ".fixtures/contrast.png" });
  const moving = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && Number(a.effect?.getTiming().duration) > 20).length,
  );
  expect(moving).toBe(0);
  await page.emulateMedia({ forcedColors: null, reducedMotion: null });
});

test("text can be enlarged to 200% and stays usable", async () => {
  const s = await page.context().newCDPSession(page);
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await s.send("Emulation.setDeviceMetricsOverride", {
    width: Math.round(width / 2),
    height: Math.round(height / 2),
    deviceScaleFactor: 0,
    mobile: false,
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: ".fixtures/zoom200.png" });
  await expect(page.getByTestId("play")).toBeInViewport();
  expect((await page.getByTestId("waves").boundingBox())?.height).toBeGreaterThan(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await s.send("Emulation.clearDeviceMetricsOverride");
});
