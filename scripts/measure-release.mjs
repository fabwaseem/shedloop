// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Start time and memory of the release program, from an empty data folder and again with a song in it.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const root = resolve(import.meta.dirname, "..");
const exe = resolve(root, "src-tauri/target/release/shedloop.exe");
const data = resolve(root, ".fixtures/data/measure");
const webview = resolve(root, ".fixtures/webview/measure");
for (const d of [data, webview]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
mkdirSync(data, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Private memory of a process and everything it started. */
const memory = (pid) =>
  Number(
    execFileSync("powershell", [
      "-NoProfile",
      "-c",
      `$all=Get-CimInstance Win32_Process; function Kids($p){ $p; foreach($c in $all|?{$_.ParentProcessId -eq $p}){ Kids $c.ProcessId } }; $ids=Kids ${pid}; [long](Get-Process -Id $ids -EA SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum`,
    ]).toString(),
  );
/** From the key to the drawn result, the middle of nine. */
async function response(page) {
  await page.getByRole("navigation", { name: "Songs" }).getByRole("button", { name: /^Lamp Left On/ }).first().click();
  await page.getByTestId("waves").waitFor({ timeout: 40_000 });
  await sleep(1500);
  const time = (key, code, ctrlKey, want) =>
    page.evaluate(
      async ([key, code, ctrlKey, want]) => {
        const ok = {
          playing: () => !!document.querySelector("[data-testid=play][aria-label^=Pause]"),
          paused: () => !document.querySelector("[data-testid=play][aria-label^=Pause]"),
          open: () => !!document.querySelector("[role=dialog]"),
          closed: () => !document.querySelector("[role=dialog]"),
          notes: () => [...document.querySelectorAll("[aria-pressed=true]")].some((e) => e.textContent.includes("Notes")),
          waves: () => [...document.querySelectorAll("[aria-pressed=true]")].some((e) => e.textContent.includes("Wave")),
        }[want];
        const t = performance.now();
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key, code, ctrlKey, bubbles: true, cancelable: true }),
        );
        while (!ok() && performance.now() - t < 5000) await new Promise(requestAnimationFrame);
        return performance.now() - t;
      },
      [key, code, ctrlKey, want],
    );
  for (const [name, there, back] of [
    ["Play", [" ", "Space", false, "playing"], [" ", "Space", false, "paused"]],
    ["Command palette", ["k", "KeyK", true, "open"], ["Escape", "Escape", false, "closed"]],
    ["Switch view", ["v", "KeyV", false, "notes"], ["v", "KeyV", false, "waves"]],
  ]) {
    const all = [];
    for (let i = 0; i < 9; i++) {
      all.push(await time(...there));
      await sleep(300);
      await time(...back);
      await sleep(300);
    }
    all.sort((a, b) => a - b);
    console.log(`${name}: ${all[4].toFixed(0)} ms, worst ${all[8].toFixed(0)} ms`);
  }
}
async function run(label, sample) {
  const t = performance.now();
  const child = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      SHEDLOOP_DATA_DIR: data,
      SHEDLOOP_SILENT: "1",
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9345 --mute-audio",
    },
  });
  try {
    let page;
    let browser;
    while (!page) {
      if (performance.now() - t > 40_000) throw new Error("no window");
      browser ??= await chromium.connectOverCDP("http://127.0.0.1:9345").catch(() => undefined);
      page = browser?.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith("http://tauri.localhost"));
      if (!page) await sleep(20);
    }
    await page.waitForSelector("nav button, main button", { timeout: 20_000 });
    console.log(`${label}: ready to use after ${Math.round(performance.now() - t)} ms`);
    if (sample) {
      await page.getByRole("main").getByRole("button", { name: "Open the sample song" }).click();
      await page.getByTestId("waves").waitFor({ timeout: 40_000 });
    }
    if (!sample) await response(page);
    await sleep(8000);
    console.log(`${label}: ${Math.round(memory(child.pid) / 1e6)} MB of private memory when idle, all processes`);
    await page.getByRole("banner").getByRole("button", { name: "Close" }).click().catch(() => {});
    for (let i = 0; i < 50 && child.exitCode === null; i++) await sleep(100);
    console.log(`${label}: closed by itself: ${child.exitCode === 0}`);
  } finally {
    if (child.exitCode === null) execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
  }
  await sleep(1500);
}
await run("First start", true);
await run("Second start, song open", false);
console.log(`Program: ${(statSync(exe).size / 1e6).toFixed(0)} MB`, readFileSync(resolve(root, "package.json"), "utf8").match(/"version": "(.*?)"/)[1]);
