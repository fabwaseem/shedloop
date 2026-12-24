// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";

export const root = resolve(import.meta.dirname, "..");
const fixtures = resolve(root, ".fixtures");
export const dialogs = resolve(fixtures, "dialogs");
/** Set EMBEDDED=1 to test the page as shipped, with its security policy. */
const embedded = !!process.env.EMBEDDED;
const exe = resolve(root, "src-tauri/target/debug/shedloop.exe");
const home = embedded ? "http://tauri.localhost" : "http://localhost:1445";
const CDP = "http://127.0.0.1:9345";

export interface App {
  page: Page;
  data: string;
  pid: number;
  /** Ends the process at once, as a crash or power cut would. */
  kill: () => Promise<void>;
  /** Closes the window as a person would, then waits for the app to end. */
  quit: () => Promise<void>;
}

/** Starts the app with its own data folder and scripted dialogs. */
export async function launch(
  name: string,
  opt: { fresh?: boolean; env?: Record<string, string> } = {},
): Promise<App> {
  const data = resolve(fixtures, "data", name);
  const webview = resolve(fixtures, "webview", name);
  if (opt.fresh !== false)
    for (const d of [data, webview])
      rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  mkdirSync(data, { recursive: true });
  mkdirSync(dialogs, { recursive: true });
  const child: ChildProcess = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      SHEDLOOP_DATA_DIR: data,
      SHEDLOOP_DIALOG_DIR: dialogs,
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-port=9345 --autoplay-policy=no-user-gesture-required --mute-audio --disable-features=CalculateNativeWinOcclusion",
      ...opt.env,
    },
  });
  let browser: Browser | null = null;
  const end = Date.now() + 40_000;
  while (!browser) {
    if (child.exitCode !== null) throw new Error(`The app exited with code ${child.exitCode}`);
    if (Date.now() > end) throw new Error("The app did not open its debugging port");
    browser = await chromium.connectOverCDP(CDP).catch(() => null);
    if (!browser) await new Promise((r) => setTimeout(r, 200));
  }
  // The window starts on about:blank, so wait for the address, not for a new page.
  let page: Page | undefined;
  while (!page) {
    if (Date.now() > end) throw new Error("The app window did not load");
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith(home));
    if (!page) await new Promise((r) => setTimeout(r, 50));
  }
  await page.waitForSelector("header", { timeout: 15_000 });
  const kill = async () => {
    if (child.exitCode === null && child.pid) {
      const gone = new Promise((r) => child.once("exit", r));
      // Only this process and its own webview children.
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      await gone;
    }
    await browser?.close().catch(() => {});
    // The webview releases the port and profile a moment later.
    for (let i = 0; i < 50; i++) {
      if (
        !(await fetch(`${CDP}/json/version`).then(
          () => true,
          () => false,
        ))
      )
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const quit = async () => {
    const gone = new Promise<boolean>((r) => child.once("exit", () => r(true)));
    // The page can vanish before the click is answered.
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Close" })
      .click()
      .catch(() => {});
    const late = new Promise<boolean>((r) => setTimeout(() => r(false), 10_000));
    const ended = await Promise.race([gone, late]);
    await kill();
    if (!ended) throw new Error("The app did not end after its window was closed");
  };
  return { page, data, pid: child.pid ?? 0, kill, quit };
}

/** Answers the next "open file" dialog. */
export const answerOpen = (path: string) => writeFileSync(resolve(dialogs, "open.txt"), path);
export function saved(name: string): Buffer {
  const p = resolve(dialogs, name);
  if (!existsSync(p)) throw new Error(`${name} was not saved`);
  return readFileSync(p);
}
