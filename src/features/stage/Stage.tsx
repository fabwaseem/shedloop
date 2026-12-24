// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The grille: everything that shows the sound itself. */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, ErrorNote } from "@/components/ui/core";
import { NAMES, noteName, scale, snap, time } from "@/lib/grid";
import { type Doc, ipc, type LineNote, type Mix, type Part, type PartName, type Song } from "@/lib/ipc";
import {
  drawWave,
  gainFor,
  getLine,
  getNoteMap,
  getPeaks,
  NOTE_LOW,
  NOTE_ROWS,
  paintNotes,
  TILE_SECONDS,
  token,
} from "@/lib/pictures";
import { addLoop, attempt, seek } from "@/lib/song";
import { activeLoop, everyFrame, now, silentChannel, useLive, useSong, useView } from "@/lib/state";
import { Deck, Road } from "../coach/Coach";
import { Cables } from "./Cables";
import { Chords, Ruler, Sections } from "./Lanes";
import { followPlayhead, place, resized, useWin, zoom } from "./window";

export const PARTS: { id: PartName; name: string; color: string }[] = [
  { id: "vocals", name: "Voice", color: "--voice" },
  { id: "drums", name: "Drums", color: "--drums" },
  { id: "bass", name: "Bass", color: "--bass" },
  { id: "other", name: "Other", color: "--other" },
];
const RANGE: Record<Part, [number, number]> = {
  mix: [28, 96],
  vocals: [40, 88],
  bass: [28, 64],
  other: [36, 96],
  drums: [28, 96],
};

function usePeaks(song: Song, version: number) {
  const parts: Part[] = song.stems === "none" ? ["mix"] : PARTS.map((p) => p.id);
  return useQuery({
    queryKey: ["peaks", song.id, version, parts.length],
    queryFn: async () => {
      const list = await Promise.all(parts.map((p) => getPeaks(song.id, p, version)));
      return { list, gain: gainFor(list) };
    },
    placeholderData: (old, q) => (q?.queryKey[1] === song.id ? old : undefined),
    gcTime: 60_000,
  });
}

/** A canvas that follows its box and the screen's sharpness. */
function useCanvas(draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    const c = el?.getContext("2d");
    if (!el || !c || !size.w || !size.h) return;
    const s = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(size.w * s), Math.round(size.h * s)];
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    c.setTransform(s, 0, 0, s, 0, 0);
    c.clearRect(0, 0, size.w, size.h);
    draw(c, size.w, size.h);
  });
  return ref;
}
function beatLines(c: CanvasRenderingContext2D, doc: Doc, start: number, pps: number, w: number, h: number) {
  const a = doc.analysis;
  const per = Math.max(1, a.beatsPerBar);
  const gap = (60 / (a.bpm || 120)) * pps;
  a.beats.forEach((t, i) => {
    const x = (t - start) * pps;
    if (x < 0 || x > w) return;
    const down = (i - a.firstDown) % per === 0;
    if (!down && gap < 7) return;
    if (down && gap * per < 5) return;
    c.fillStyle = `rgba(239,231,211,${down ? 0.2 : 0.07})`;
    c.fillRect(Math.round(x), 0, 1, h);
  });
}

function Waves({ song, doc, mix }: { song: Song; doc: Doc; mix: Mix }) {
  const version = useSong((s) => s.version);
  const { start, pps } = useWin();
  const q = usePeaks(song, version);
  const lanes = song.stems === "none" ? 1 : 4;
  const ref = useCanvas((c, w, h) => {
    beatLines(c, doc, start, pps, w, h);
    if (!q.data) return;
    const lh = h / lanes;
    q.data.list.forEach((p, i) => {
      const color = lanes === 1 ? token("--chalk") : token(PARTS[i]?.color ?? "--chalk");
      drawWave(c, p, {
        x: 0,
        y: i * lh,
        w,
        h: lh,
        start,
        pps,
        color,
        dim: lanes > 1 && silentChannel(mix, i),
        gain: q.data.gain,
      });
      if (i) {
        c.fillStyle = "rgba(239,231,211,.1)";
        c.fillRect(0, Math.round(i * lh), w, 1);
      }
    });
  });
  return (
    <>
      <canvas
        ref={ref}
        className="absolute inset-0 h-full w-full"
        data-testid="waves"
        data-ready={!!q.data}
      />
      {lanes > 1 &&
        PARTS.map((p, i) => (
          <span
            key={p.id}
            className="pointer-events-none absolute left-1.5 rounded-[2px] bg-[rgb(10_9_8/0.72)] px-1 text-xs leading-4"
            style={{ top: `calc(${i * 25}% + 4px)`, color: `var(${p.color})` }}
          >
            {p.name}
          </span>
        ))}
      {q.isPending && (
        <p className="absolute inset-0 grid place-items-center text-chalk-dim">Drawing the waveform</p>
      )}
      {q.isError && (
        <div className="absolute inset-0 grid place-items-center text-ink">
          <ErrorNote error={q.error} onRetry={() => q.refetch()} />
        </div>
      )}
    </>
  );
}

const KEYS_WIDTH = 46;
function Notes({
  song,
  doc,
  mix,
  onHover,
}: {
  song: Song;
  doc: Doc;
  mix: Mix;
  onHover: (s: string) => void;
}) {
  const version = useSong((s) => s.version);
  const wanted = useView((v) => v.notePart);
  const guide = useView((v) => v.guide);
  const part: Part = song.stems === "none" ? "mix" : wanted;
  const { start, pps } = useWin();
  const color = part === "mix" ? "--chalk" : (PARTS.find((p) => p.id === part)?.color ?? "--chalk");
  const q = useQuery({
    queryKey: ["notes", song.id, part, version],
    queryFn: async () => paintNotes(await getNoteMap(song.id, part, version), token(color)),
    gcTime: 60_000,
  });
  const sings = part === "vocals" || part === "bass";
  const line = useQuery({
    queryKey: ["line", song.id, part, version],
    queryFn: () => getLine(song.id, part as "vocals" | "bass", version),
    enabled: sings && guide,
    gcTime: 60_000,
  });
  const [lo, hi] = RANGE[part];
  const rows = hi - lo;
  const by = mix.semitones;
  const inKey = scale(doc.analysis.key);
  const ref = useCanvas((c, w, h) => {
    const rh = h / rows;
    if (guide)
      for (let m = lo; m < hi; m++) {
        const pc = m % 12;
        c.fillStyle = inKey[pc] ? "rgba(239,231,211,.055)" : "transparent";
        c.fillRect(0, h - (m - lo + 1) * rh, w, rh);
      }
    beatLines(c, doc, start, pps, w, h);
    if (q.data) {
      c.imageSmoothingEnabled = true;
      const sy = NOTE_ROWS - (hi - NOTE_LOW);
      q.data.forEach((tile, i) => {
        const x = (i * TILE_SECONDS - start) * pps;
        const tw = (tile.width / 20) * pps;
        if (x > w || x + tw < 0) return;
        c.drawImage(tile, 0, sy, tile.width, rows, x, 0, tw, h);
      });
    }
    if (guide && line.data) {
      c.font = "600 11px 'Red Hat Text Variable'";
      c.textBaseline = "middle";
      for (const n of line.data as LineNote[]) {
        const x = (n.start - start) * pps;
        const nw = Math.max(3, (n.end - n.start) * pps - 1);
        if (x > w || x + nw < 0 || n.midi < lo || n.midi >= hi) continue;
        const y = h - (n.midi - lo + 1) * rh;
        c.strokeStyle = "#000";
        c.lineWidth = 3;
        c.strokeRect(x + 0.5, y + 0.5, nw, Math.max(4, rh - 1));
        c.strokeStyle = "#fff6df";
        c.lineWidth = 1.3;
        c.strokeRect(x + 0.5, y + 0.5, nw, Math.max(4, rh - 1));
        if (nw > 24) {
          c.fillStyle = "#fff6df";
          c.strokeStyle = "rgba(0,0,0,.85)";
          c.lineWidth = 3;
          const at = y - 8 < 6 ? y + rh + 8 : y - 7;
          c.strokeText(noteName(n.midi + by), x + 1, at);
          c.fillText(noteName(n.midi + by), x + 1, at);
        }
      }
    }
  });
  return (
    <>
      <div
        className="absolute inset-0"
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          onHover(noteName(lo + Math.floor((1 - (e.clientY - b.top) / b.height) * rows) + by));
        }}
        onPointerLeave={() => onHover("")}
      >
        <canvas ref={ref} className="h-full w-full" data-testid="notes" data-ready={!!q.data} />
      </div>
      <svg
        className="pointer-events-none absolute inset-y-0 left-0 h-full"
        width={KEYS_WIDTH}
        viewBox={`0 0 ${KEYS_WIDTH} ${rows * 10}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {Array.from({ length: rows }, (_, i) => {
          const black = (NAMES[(((lo + i + by) % 12) + 12) % 12] as string).length > 1;
          return (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: keys never move.
              key={lo + i}
              x="0"
              y={(rows - 1 - i) * 10}
              width={black ? 26 : 34}
              height="10"
              fill={black ? "#1a1715" : "#e8dfc9"}
              stroke="#4a4238"
              strokeWidth=".6"
            />
          );
        })}
      </svg>
      {Array.from({ length: rows }, (_, i) => lo + i)
        .filter((m) => (((m + by) % 12) + 12) % 12 === 0)
        .map((m) => (
          <span
            key={m}
            className="pointer-events-none absolute left-9 -translate-y-1/2 font-mono text-chalk text-xs"
            style={{ top: `${(1 - (m - lo + 0.5) / rows) * 100}%` }}
          >
            {noteName(m + by)}
          </span>
        ))}
      {q.isPending && (
        <p className="absolute inset-0 grid place-items-center text-chalk-dim">
          Listening for notes. This takes a few seconds the first time.
        </p>
      )}
      {q.isError && (
        <div className="absolute inset-0 grid place-items-center text-ink">
          <ErrorNote error={q.error} onRetry={() => q.refetch()} />
        </div>
      )}
      {sings && guide && line.isFetching && !q.isPending && (
        <p className="absolute top-1 right-2 text-chalk-dim text-sm">Reading the melody</p>
      )}
    </>
  );
}

/** Playhead, loop shading and dragging. Shared by both pictures. */
function Glass({ doc, seconds }: { doc: Doc; seconds: number }) {
  const { start, pps, width } = useWin();
  const loop = useSong(activeLoop);
  const line = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; t: number } | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(null);
  useEffect(
    () =>
      everyFrame(() => {
        if (!from.current && useLive.getState().playing) followPlayhead();
        const w = useWin.getState();
        const x = (now() - w.start) * w.pps;
        if (line.current) {
          line.current.style.transform = `translateX(${x.toFixed(1)}px)`;
          line.current.style.opacity = x < -1 || x > w.width + 1 ? "0" : "1";
        }
      }),
    [],
  );
  // Also after zooming, when no report comes from the player.
  useLayoutEffect(() => {
    const x = (now() - start) * pps;
    if (line.current) {
      line.current.style.transform = `translateX(${x.toFixed(1)}px)`;
      line.current.style.opacity = x < -1 || x > width + 1 ? "0" : "1";
    }
  }, [start, pps, width]);
  const at = (e: React.PointerEvent) =>
    Math.min(seconds, Math.max(0, start + (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps));
  const toBeat = (t: number, free: boolean) => (free ? t : snap(doc.analysis.beats, t));
  const shade = "pointer-events-none absolute inset-y-0 bg-[rgb(8_6_5/0.5)]";
  const x1 = loop ? (loop.start - start) * pps : 0;
  const x2 = loop ? (loop.end - start) * pps : 0;
  return (
    <div
      data-testid="glass"
      className="absolute inset-0 cursor-text touch-none overflow-hidden"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, t: at(e) };
      }}
      onPointerMove={(e) => {
        if (!from.current || (!sel && Math.abs(e.clientX - from.current.x) < 5)) return;
        const [a, b] = [toBeat(from.current.t, e.altKey), toBeat(at(e), e.altKey)];
        setSel(a < b ? [a, b] : [b, a]);
      }}
      onPointerUp={(e) => {
        const f = from.current;
        from.current = null;
        if (!f) return;
        if (sel) attempt(() => addLoop(f.t, at(e), e.altKey))();
        else seek(f.t);
        setSel(null);
      }}
      onPointerCancel={() => {
        from.current = null;
        setSel(null);
      }}
    >
      {loop && !sel && (
        <>
          <div className={shade} style={{ left: 0, width: Math.max(0, Math.min(width, x1)) }} />
          <div className={shade} style={{ left: Math.max(0, x2), right: 0 }} />
        </>
      )}
      {sel && (
        <div
          className="pointer-events-none absolute inset-y-0 border-[#fff3d6] border-x bg-[rgb(255_243_214/0.16)]"
          style={{ left: (sel[0] - start) * pps, width: (sel[1] - sel[0]) * pps }}
        >
          <span className="absolute top-1 left-1 whitespace-nowrap rounded-[2px] bg-[rgb(10_9_8/0.8)] px-1 font-mono text-xs">
            {(sel[1] - sel[0]).toFixed(2)} s
          </span>
        </div>
      )}
      <div ref={line} className="pointer-events-none absolute inset-y-0 left-0 w-0">
        <div className="absolute inset-y-0 -left-px w-0.5 bg-[#fff6df] shadow-[0_0_0_1px_rgb(0_0_0/0.55)]" />
      </div>
    </div>
  );
}

function Scroll({ seconds }: { seconds: number }) {
  const { start, pps, width } = useWin();
  const drag = useRef<{ x: number; s: number } | null>(null);
  const share = Math.min(1, width / (seconds * pps));
  if (share > 0.999) return <div className="h-2.5" />;
  return (
    <div className="relative h-2.5">
      <div
        role="scrollbar"
        aria-label="Scroll through the song"
        aria-controls="stage"
        aria-valuemin={0}
        aria-valuemax={Math.round(seconds)}
        aria-valuenow={Math.round(start)}
        tabIndex={-1}
        className="absolute top-0.5 h-1.5 touch-none rounded-full bg-chalk/30 hover:bg-chalk/50"
        style={{ left: `${(start / seconds) * 100}%`, width: `max(24px, ${share * 100}%)` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, s: start };
          useWin.setState({ follow: false });
        }}
        onPointerMove={(e) => {
          if (drag.current) place(drag.current.s + ((e.clientX - drag.current.x) / width) * seconds, pps);
        }}
        onPointerUp={() => {
          drag.current = null;
          useWin.setState({ follow: true });
        }}
      />
    </div>
  );
}

export function Stage({
  song,
  doc,
  mix,
  onHover,
}: {
  song: Song;
  doc: Doc;
  mix: Mix;
  onHover: (s: string) => void;
}) {
  const lens = useView((v) => v.lens);
  const planning = useView((v) => v.showSide && v.sideTab === "coach");
  const coach = useLive((s) => s.coach);
  const box = useRef<HTMLElement>(null);
  const [tall, setTall] = useState(500);
  const jobs = useLive((s) => s.jobs);
  const busy = jobs.some((j) => j.songId === song.id && j.kind === "separate");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      resized(el.clientWidth);
      setTall(el.clientHeight);
    });
    ro.observe(el);
    resized(el.clientWidth);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const w = useWin.getState();
      if (e.ctrlKey || e.metaKey)
        zoom(Math.exp(-e.deltaY / 400), e.clientX - el.getBoundingClientRect().left);
      else place(w.start + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / w.pps, w.pps);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new song starts zoomed out.
  useLayoutEffect(() => {
    place(0, 0);
  }, [song.id]);
  return (
    <section
      ref={box}
      id="stage"
      aria-label="Song"
      className="grille piping-t piping-b flex min-h-0 flex-1 flex-col"
    >
      <Sections doc={doc} seconds={song.seconds} />
      {/* In a very small window, or with very large text, the sound itself comes first. */}
      {tall > 190 && <Chords doc={doc} />}
      <Ruler doc={doc} />
      <div className="relative min-h-0 flex-1 border-chalk-dim/30 border-y">
        {lens === "waves" ? (
          <Waves song={song} doc={doc} mix={mix} />
        ) : (
          <Notes song={song} doc={doc} mix={mix} onHover={onHover} />
        )}
        <Glass doc={doc} seconds={song.seconds} />
        {song.stems === "none" && !busy && (
          <div className="absolute top-2 left-2 z-10 text-ink">
            <Button onClick={attempt(() => ipc.separate(song.id))}>
              Separate voice, drums, bass and other
            </Button>
          </div>
        )}
      </div>
      {(planning || coach) && tall > 220 && <Road song={song} doc={doc} />}
      {coach ? (
        <Deck v={coach} doc={doc} height={Math.min(132, Math.max(96, tall * 0.5))} />
      ) : (
        <Cables doc={doc} height={tall < 220 ? 40 : Math.max(74, Math.min(132, tall * 0.24))} />
      )}
      <Scroll seconds={song.seconds} />
    </section>
  );
}
export const stageTime = (t: number) => time(t, true);
