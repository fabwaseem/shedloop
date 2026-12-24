// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Starts the debug app by hand for looking around: node scripts/drive.mjs <name> [keep]. Prints what the page logs.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
const root = resolve(import.meta.dirname, "..");
const name = process.argv[2] ?? "drive";
const dir = (d) => resolve(root, ".fixtures", d, name);
mkdirSync(dir("data"), { recursive: true });
const child = spawn(resolve(root, "src-tauri/target/debug/shedloop.exe"), [], {
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env,
    SHEDLOOP_DATA_DIR: dir("data"),
    SHEDLOOP_DIALOG_DIR: resolve(root, ".fixtures/dialogs"),
    WEBVIEW2_USER_DATA_FOLDER: dir("webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9345 --mute-audio --disable-features=CalculateNativeWinOcclusion",
  },
});
console.log("pid", child.pid);
child.once("exit", (c) => console.log("app ended", c));
let b;
for (let i = 0; i < 100 && !b; i++) {
  b = await chromium.connectOverCDP("http://127.0.0.1:9345").catch(() => null);
  if (!b) await new Promise((r) => setTimeout(r, 200));
}
const page = b?.contexts()[0]?.pages()[0];
if (page) {
  page.on("console", (m) => console.log("page:", m.text()));
  page.on("crash", () => console.log("page crashed"));
  page.on("framenavigated", (f) => console.log("went to", f.url()));
  page.on("pageerror", (e) => console.log("page error:", e.message));
  try {
    await page.waitForSelector("header", { timeout: 30000 });
    await page.waitForTimeout(2000);
    console.log(page.url(), (await page.evaluate(() => document.body.innerText)).slice(0, 600));
    await page.screenshot({ path: resolve(root, ".fixtures/drive.png") });
  } catch (e) {
    console.log(String(e).slice(0, 300));
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (process.argv[3] !== "keep") {
  child.kill();
  process.exit(0);
}
