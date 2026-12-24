// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The patch bay: every loop is a cable plugged in at its start and its end. */
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { ContextMenu, type Entry } from "@/components/ui/menu";
import { depths, step, time } from "@/lib/grid";
import type { Doc, SavedLoop } from "@/lib/ipc";
import { attempt, changeLoop, deleteLoop, moveEnd, playLoop, train } from "@/lib/song";
import { everyFrame, now, useLive, useSong } from "@/lib/state";
import { showRange, useWin } from "./window";

/** Where a hanging cable is, for a part of its width from 0 to 1. */
export function onCable(f: number, x1: number, x2: number, sag: number): [number, number] {
  // Both handles sit straight below the plugs: x = 3t² − 2t³, y = 3t(1 − t)·sag.
  let t = f;
  for (let i = 0; i < 5; i++) {
    const d = 6 * t * (1 - t) || 0.01;
    t = Math.min(1, Math.max(0, t - (3 * t * t - 2 * t * t * t - f) / d));
  }
  return [x1 + (x2 - x1) * (3 * t * t - 2 * t * t * t), 3 * t * (1 - t) * sag];
}

const PLUG = 13;
function Plug({
  x,
  l,
  end,
  active,
  box,
}: {
  x: number;
  l: SavedLoop;
  end: "start" | "end";
  active: boolean;
  box: RefObject<HTMLDivElement | null>;
}) {
  const doc = useSong((s) => s.doc);
  const seconds = useSong((s) => s.song?.seconds ?? 0);
  const held = useRef(false);
  const grab = useRef<number | null>(null);
  if (!doc) return null;
  return (
    <button
      type="button"
      role="slider"
      aria-label={`${end === "start" ? "Start" : "End"} of ${l.name}`}
      aria-valuemin={0}
      aria-valuemax={Math.round(seconds)}
      aria-valuenow={Math.round(l[end] * 10) / 10}
      aria-valuetext={time(l[end], true)}
      title="Drag to move this end. Hold Alt to ignore the beats."
      className="absolute top-0 flex w-6 -translate-x-1/2 justify-center cursor-ew-resize touch-none rounded-[2px] hover:brightness-125"
      style={{ left: x, height: 24, zIndex: active ? 6 : 4 }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        grab.current = e.clientX;
        held.current = false;
      }}
      onPointerMove={(e) => {
        const b = box.current?.getBoundingClientRect();
        if (grab.current === null || !b) return;
        if (!held.current && Math.abs(e.clientX - grab.current) < 3) return;
        held.current = true;
        const w = useWin.getState();
        preview(l, end, w.start + (e.clientX - b.left) / w.pps, e.altKey);
      }}
      onPointerUp={() => {
        grab.current = null;
        if (held.current) commit();
        else playLoop(l.id);
      }}
      onPointerCancel={() => {
        grab.current = null;
        cancel();
      }}
      onKeyDown={(e) => {
        const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (e.key === "Enter") return playLoop(l.id);
        if (e.key === "Delete") return attempt(() => deleteLoop(l.id))();
        if (!d) return;
        e.preventDefault();
        attempt(() =>
          e.altKey
            ? moveEnd(l, end, l[end] + d * 0.01, true)
            : moveEnd(
                l,
                end,
                step(doc.analysis, l[end] + (d < 0 ? -0.001 : 0), d, e.shiftKey ? "bar" : "beat"),
              ),
        )();
      }}
    >
      <svg width="16" height="24" viewBox="0 0 16 24" aria-hidden="true">
        <path d="M6.500 0h3v4h-3z" fill="#cfc8ba" />
        <path
          d="M4 4h8v10l-1.500 3h-5L4 14z"
          fill={active ? "#2b2623" : "#1d1a18"}
          stroke={active ? `var(--cable-${l.color})` : "#655c4e"}
          strokeWidth="1.200"
        />
        <path d="M5 7h6M5 9.500h6M5 12h6" stroke="#7d7364" strokeWidth=".9" />
      </svg>
    </button>
  );
}

/* While an end is dragged, only the drawing moves. The loop is saved on release. */
let draft: { l: SavedLoop; end: "start" | "end"; to: number; free: boolean } | null = null;
let redraw: (n: number) => void = () => {};
let tick = 0;
function preview(l: SavedLoop, end: "start" | "end", to: number, free: boolean) {
  draft = {
    l,
    end,
    to: Math.max(0, end === "start" ? Math.min(to, l.end - 0.05) : Math.max(to, l.start + 0.05)),
    free,
  };
  redraw(++tick);
}
function cancel() {
  draft = null;
  redraw(++tick);
}
function commit() {
  const d = draft;
  if (!d) return;
  attempt(() => moveEnd(d.l, d.end, d.to, d.free))();
  cancel();
}

export function loopMenu(l: SavedLoop, active: boolean): Entry[] {
  return [
    {
      label: active ? "Unplug (stop looping)" : "Loop this",
      keys: "L",
      run: () => playLoop(active ? null : l.id),
    },
    { label: "Zoom to this loop", run: () => showRange(l.start, l.end) },
    {
      label: useLive.getState().training && active ? "Stop the trainer" : "Start the speed trainer",
      run: attempt(() =>
        useLive.getState().training && active
          ? train(l, null)
          : import("@/lib/song").then((m) => m.train(l, l.trainer ?? m.DEFAULT_TRAINER)),
      ),
    },
    {
      label: "Cable colour",
      items: ["Orange", "Teal", "Cream", "Moss", "Blue", "Rose"].map((label, color) => ({
        label,
        checked: l.color === color,
        run: attempt(() => changeLoop(l.id, "Change cable colour", { color })),
      })),
    },
    "line",
    { label: "Delete loop", danger: true, keys: "Del", run: attempt(() => deleteLoop(l.id)) },
  ];
}

export function Cables({ doc, height }: { doc: Doc; height: number }) {
  const { start, pps, width } = useWin();
  const loopId = useSong((s) => s.loopId);
  const picked = useSong((s) => s.picked);
  const mark = useSong((s) => s.mark);
  const [, set] = useState(0);
  redraw = set;
  const box = useRef<HTMLDivElement>(null);
  const bead = useRef<SVGGElement>(null);
  const loops = doc.loops.map((l) => (draft?.l.id === l.id ? { ...l, [draft.end]: draft.to } : l));
  const deep = useMemo(() => depths(doc.loops), [doc.loops]);
  const deepest = Math.max(0, ...deep.values());
  const room = height - 42;
  const gap = Math.min(23, room / Math.max(1, deepest + 1));
  const sagOf = (l: SavedLoop) => ((16 + (deep.get(l.id) ?? 0) * gap + 6) * 4) / 3;
  const seen = loops
    .map((l) => ({ l, x1: (l.start - start) * pps, x2: (l.end - start) * pps, sag: sagOf(l) }))
    .filter((c) => c.x2 > -40 && c.x1 < width + 40)
    // The active cable lies on top.
    .sort((a, b) => Number(a.l.id === loopId) - Number(b.l.id === loopId) || b.sag - a.sag);
  const live = seen.find((c) => c.l.id === loopId);
  const at = useRef(live);
  at.current = live;
  useEffect(
    () =>
      everyFrame(() => {
        const c = at.current;
        const g = bead.current;
        if (!g) return;
        const f = c ? (now() - c.l.start) / (c.l.end - c.l.start) : -1;
        const shown = c && f >= 0 && f <= 1;
        g.style.opacity = shown ? "1" : "0";
        if (shown) {
          const [x, y] = onCable(f, c.x1, c.x2, c.sag);
          g.setAttribute("transform", `translate(${x.toFixed(1)} ${(y + PLUG + 3).toFixed(1)})`);
        }
      }),
    [],
  );
  return (
    <div ref={box} data-testid="cables" className="relative overflow-hidden" style={{ height }}>
      <svg width={width} height={height} className="absolute inset-0" aria-hidden="true">
        {seen.map(({ l, x1, x2, sag }) => {
          const on = l.id === loopId;
          const d = `M${x1} ${PLUG}C${x1} ${sag + PLUG} ${x2} ${sag + PLUG} ${x2} ${PLUG}`;
          return (
            <g
              key={l.id}
              data-cable={on ? "on" : "off"}
              style={{ color: `var(--cable-${l.color})`, animation: "plug 200ms cubic-bezier(.2,.8,.3,1)" }}
              opacity={on || l.id === picked ? 1 : 0.6}
            >
              <path
                d={d}
                fill="none"
                stroke="#000"
                strokeOpacity=".5"
                strokeWidth={on ? 8 : 5}
                transform="translate(0 2)"
              />
              <path d={d} fill="none" stroke="currentColor" strokeWidth={on ? 5.5 : 3} />
              <path
                d={d}
                fill="none"
                stroke="#fff"
                strokeOpacity={on ? 0.45 : 0.2}
                strokeWidth={on ? 1.3 : 0.8}
                transform="translate(0 -1.300)"
              />
              {/* A wide unseen line, so a thin cable is easy to hit. */}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: the plugs and the loop list do the same by keyboard. */}
              <path
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth="14"
                style={{ pointerEvents: "stroke" }}
                onClick={() => playLoop(on ? null : l.id)}
              />
            </g>
          );
        })}
        <g ref={bead} style={{ opacity: 0 }}>
          <circle r="7" fill="#fff3d6" opacity=".28" />
          <circle r="4" fill="#fff8e6" />
        </g>
        {mark !== null && (
          <path
            d={`M${(mark - start) * pps} ${PLUG}q 4 ${height - 40} 46 ${height - 34}`}
            fill="none"
            stroke="var(--cable-2)"
            strokeWidth="3"
            strokeDasharray="1 6"
            strokeLinecap="round"
          />
        )}
      </svg>
      {seen.map(({ l, x1, x2, sag }) => {
        const on = l.id === loopId;
        const a = Math.max(6, x1 + 6);
        const b = Math.min(width - 6, x2 - 6);
        const mid = Math.min(Math.max((x1 + x2) / 2, a), b);
        return (
          <div key={l.id}>
            <Plug x={x1} l={l} end="start" active={on} box={box} />
            <Plug x={x2} l={l} end="end" active={on} box={box} />
            {b - a > 26 && (
              <ContextMenu entries={() => loopMenu(l, on)}>
                <button
                  type="button"
                  aria-pressed={on}
                  title={`${l.name}. Click to ${on ? "unplug" : "loop"}, double-click to zoom in.`}
                  onClick={() => playLoop(on ? null : l.id)}
                  onDoubleClick={() => {
                    playLoop(l.id);
                    showRange(l.start, l.end);
                  }}
                  onKeyDown={(e) => e.key === "Delete" && attempt(() => deleteLoop(l.id))()}
                  className="absolute flex h-6 -translate-x-1/2 -translate-y-1/2 items-center hover:brightness-110 aria-pressed:font-semibold"
                  style={{ left: mid, top: sag * 0.75 + PLUG + 1, maxWidth: b - a, zIndex: on ? 5 : 3 }}
                >
                  <span className="tape block h-[17px] min-w-6 truncate px-1.5 text-center text-xs leading-[17px]">
                    {l.name}
                  </span>
                </button>
              </ContextMenu>
            )}
          </div>
        );
      })}
      {!loops.length && mark === null && (
        <p className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-4 text-center text-chalk-dim">
          Drag across the waveform to plug in a loop. It snaps to the beat.
        </p>
      )}
    </div>
  );
}
