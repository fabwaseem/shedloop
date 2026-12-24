// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { IconButton, Keys } from "@/components/ui/core";
import { Rail, Search, Side } from "@/components/ui/icons";
import { NARROW, toggleRail, toggleSide } from "@/lib/actions";
import { ipc } from "@/lib/ipc";
import { mac } from "@/lib/os";
import { show, useNarrow, useSong, useUi, useView } from "@/lib/state";

const win = getCurrentWindow();
const CONTROL = "inline-flex h-9 w-[46px] items-center justify-center hover:bg-press";

/** Two plugs and one cable with a loop in it. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" className="pointer-events-none">
      <g fill="none" stroke="var(--brass)" strokeWidth="1.900">
        <path d="M4 7c0 11 9.500 11.800 9.500 6.200 0-2-1.700-3.200-3.500-3.200" />
        <path d="M16 7c0 11-9.500 11.800-9.500 6.200 0-2 1.700-3.200 3.500-3.200" />
      </g>
      <path
        d="M2.500 2.500h3V8h-3zM14.500 2.500h3V8h-3zM3.500.8h1v2h-1zM15.500.8h1v2h-1z"
        fill="var(--ink)"
      />
    </svg>
  );
}

export function TitleBar() {
  const [max, setMax] = useState(false);
  const [hover, setHover] = useState(false);
  const narrow = useNarrow(NARROW);
  const tight = useNarrow(1000);
  const drawer = useUi((s) => s.drawer);
  const page = useUi((s) => s.page);
  const view = useView();
  const song = useSong((s) => s.status === "ready");
  const maxRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    // The native overlay that shows Windows snap layouts must track our button.
    const place = () => {
      win
        .isMaximized()
        .then((m) => live && setMax(m))
        .catch(() => {});
      const r = maxRef.current?.getBoundingClientRect();
      if (r) ipc.placeMaxButton({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
    };
    place();
    window.addEventListener("resize", place);
    const off = listen<boolean>("max-hover", (e) => setHover(e.payload));
    return () => {
      live = false;
      window.removeEventListener("resize", place);
      off.then((f) => f()).catch(() => {});
    };
  }, []);
  const rail = narrow ? drawer === "library" : view.showRail;
  const side = tight ? drawer === "side" : view.showSide;
  return (
    <header
      data-tauri-drag-region
      className={`flex h-9 shrink-0 items-center ${mac ? "pr-2 pl-20" : "pl-3"}`}
    >
      <Mark />
      <span className="pointer-events-none mr-3 ml-2 font-semibold text-md">Shedloop</span>
      <IconButton
        label={rail ? "Hide the song list" : "Show the song list"}
        keys="Ctrl B"
        aria-pressed={rail}
        onClick={toggleRail}
      >
        <Rail />
      </IconButton>
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center justify-center self-stretch px-4"
      >
        <button
          type="button"
          onClick={() => show("palette")}
          className="flex h-6 w-[320px] min-w-0 items-center gap-2 rounded-ctl border border-edge bg-well px-2 text-dim hover:border-edge-strong"
        >
          <Search size={14} />
          <span className="flex-1 truncate text-left">Find a song or command</span>
          <Keys of="Ctrl K" />
        </button>
      </div>
      {page === "song" && song && (
        <IconButton
          label={side ? "Hide the side panel" : "Show the side panel"}
          keys="Ctrl J"
          aria-pressed={side}
          onClick={toggleSide}
          className="mr-1"
        >
          <Side />
        </IconButton>
      )}
      {/* A Mac draws its own window buttons, on the left. */}
      {!mac && (
        <>
          <button type="button" className={CONTROL} aria-label="Minimise" onClick={() => win.minimize()}>
            <svg width="10" height="10" aria-hidden="true">
              <path d="M0 5.500h10" stroke="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            ref={maxRef}
            className={`${CONTROL} ${hover ? "bg-press" : ""}`}
            aria-label={max ? "Restore" : "Maximise"}
            onClick={() => win.toggleMaximize()}
          >
            <svg width="10" height="10" fill="none" stroke="currentColor" aria-hidden="true">
              {max ? <path d="M.5 2.500h7v7h-7zM2.500 2.500v-2h7v7h-2" /> : <path d="M.5.5h9v9h-9z" />}
            </svg>
          </button>
          <button
            type="button"
            className={`${CONTROL} hover:!bg-[#c42b1c] hover:text-[#fff]`}
            aria-label="Close"
            onClick={() => win.close()}
          >
            <svg width="10" height="10" stroke="currentColor" aria-hidden="true">
              <path d="m0 0 10 10M10 0 0 10" />
            </svg>
          </button>
        </>
      )}
    </header>
  );
}
