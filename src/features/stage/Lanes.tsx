// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The strips above the sound: bars, sections on tape, chords. */
import { useState } from "react";
import { ContextMenu, type Entry } from "@/components/ui/menu";
import { barOf, barStarts, beatAfter, isDown, sectionEnd, snap, sureness, time, transpose } from "@/lib/grid";
import type { Doc, Section } from "@/lib/ipc";
import { useRove } from "@/lib/rove";
import { attempt, edit, joinChord, loopSection, seek, setChord, splitChord } from "@/lib/song";
import { now, useSong } from "@/lib/state";
import { useWin } from "./window";

export function Ruler({ doc }: { doc: Doc }) {
  const { start, pps, width } = useWin();
  const a = doc.analysis;
  const end = start + width / pps;
  const bars = barStarts(a);
  const barWidth = bars.length > 1 ? ((bars[1] as number) - (bars[0] as number)) * pps : 0;
  const every = [1, 2, 4, 8, 16, 32, 64].find((n) => n * barWidth > 34) ?? 128;
  const marks: { t: number; text: string }[] = [];
  if (bars.length > 1) {
    for (let i = Math.max(0, beatAfter(a.beats, start) - 1); i < a.beats.length; i++) {
      const t = a.beats[i] as number;
      if (t > end) break;
      const n = barOf(a, i);
      if (isDown(a, i) && (n - 1) % every === 0) marks.push({ t, text: String(n) });
    }
  } else {
    const gap = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps > 50) ?? 600;
    for (let t = Math.ceil(start / gap) * gap; t < end; t += gap) marks.push({ t, text: time(t) });
  }
  return (
    <div className="relative h-[18px] overflow-hidden font-mono text-chalk-dim text-xs" aria-hidden="true">
      {marks.map((m) => (
        <span
          key={m.t}
          className="absolute top-0 h-full border-chalk-dim/50 border-l pl-1 leading-[18px]"
          style={{ left: (m.t - start) * pps }}
        >
          {m.text}
        </span>
      ))}
    </div>
  );
}

function Tape({ s, end, doc, stop }: { s: Section; end: number; doc: Doc; stop: object }) {
  const { start, pps, width } = useWin();
  const [typing, setTyping] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const from = drag ?? s.start;
  const x = (from - start) * pps;
  const w = (end - from) * pps - 3;
  if (x > width || x + w < 0) return null;
  const change = (p: Partial<Section>, label: string) =>
    edit(label, (d) => ({
      ...d,
      sections: d.sections.map((o) => (o.id === s.id ? { ...o, ...p } : o)).sort((a, b) => a.start - b.start),
    }));
  const menu = (): Entry[] => [
    { label: "Loop this section", run: attempt(() => loopSection(s.id)) },
    { label: "Rename", run: () => setTyping(true) },
    {
      label: "Start it at the playhead",
      run: attempt(() => change({ start: snap(doc.analysis.beats, now()) }, "Move section")),
    },
    "line",
    {
      label: "Remove section",
      danger: true,
      run: attempt(() =>
        edit("Remove section", (d) => ({ ...d, sections: d.sections.filter((o) => o.id !== s.id) })),
      ),
    },
  ];
  const seen = Math.max(0, x);
  const room = Math.max(8, Math.min(width, x + w) - seen);
  return (
    <ContextMenu entries={menu}>
      <div className="absolute top-0 h-6" style={{ left: seen, width: room }}>
        {typing ? (
          <input
            // biome-ignore lint/a11y/noAutofocus: the player just asked to type here.
            autoFocus
            aria-label="Section name"
            className="field !h-5 !min-w-24 !px-1.5 relative z-10"
            defaultValue={s.name}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = s.name;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const name = e.target.value.trim();
              setTyping(false);
              if (name && name !== s.name) attempt(() => change({ name }, "Rename section"))();
            }}
          />
        ) : (
          <button
            type="button"
            {...stop}
            title={`${s.name}. Double-click to loop it.`}
            className="tape h-full w-full truncate px-2 text-left font-semibold text-sm leading-6 hover:brightness-110"
            onClick={() => seek(s.start)}
            onDoubleClick={attempt(() => loopSection(s.id))}
            onKeyDown={(e) => {
              if (e.key === "F2") setTyping(true);
              if (e.key === "Delete")
                attempt(() =>
                  edit("Remove section", (d) => ({
                    ...d,
                    sections: d.sections.filter((o) => o.id !== s.id),
                  })),
                )();
            }}
          >
            {s.name}
          </button>
        )}
        {x >= 0 && !typing && (
          <div
            className="absolute inset-y-0 -left-1 w-2.5 cursor-ew-resize touch-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag(s.start);
            }}
            onPointerMove={(e) => {
              if (drag === null) return;
              const box = e.currentTarget.closest("[data-lane]")?.getBoundingClientRect();
              if (box) setDrag(snap(doc.analysis.beats, start + (e.clientX - box.left) / pps));
            }}
            onPointerUp={() => {
              const to = drag;
              setDrag(null);
              if (to !== null && to >= 0 && to !== s.start)
                attempt(() => change({ start: to }, "Move section"))();
            }}
          />
        )}
      </div>
    </ContextMenu>
  );
}
export function Sections({ doc, seconds }: { doc: Doc; seconds: number }) {
  const { start, pps, width } = useWin();
  const seen = doc.sections
    .filter((s) => sectionEnd(doc, s.id, seconds) > start && s.start < start + width / pps)
    .map((s) => s.start);
  const rove = useRove(seen[0]);
  return (
    <div data-lane className="relative h-6 overflow-hidden" {...rove.lane}>
      {doc.sections.map((s) => (
        <Tape
          key={s.id}
          s={s}
          doc={doc}
          end={sectionEnd(doc, s.id, seconds)}
          stop={rove.item(s.start, seen)}
        />
      ))}
      {!doc.sections.length && (
        <p className="px-1 text-chalk-dim text-sm leading-6">
          No sections yet. Press S while the song plays to mark one.
        </p>
      )}
    </div>
  );
}

export function Chords({ doc }: { doc: Doc }) {
  const { start, pps, width } = useWin();
  const semis = useSong((s) => s.mix?.semitones ?? 0);
  const [typing, setTyping] = useState<number | null>(null);
  const [bad, setBad] = useState(false);
  const end = start + width / pps;
  const list = doc.analysis.chords;
  const seen = list.filter((c) => c.end >= start && c.start <= end).map((c) => c.start);
  const rove = useRove(seen[0]);
  if (!list.length)
    return (
      <p className="h-6 px-1 text-chalk-dim text-sm leading-6">
        No chords found. Songs without harmony, such as drums alone, have none.
      </p>
    );
  return (
    <div className="relative h-6 overflow-hidden" {...rove.lane}>
      {list.map((c, i) => {
        if (c.end < start || c.start > end) return null;
        const x = Math.max(0, (c.start - start) * pps);
        const w = Math.min(width, (c.end - start) * pps) - x;
        const name = c.name === "N" ? "" : transpose(c.name, semis);
        const sure = sureness(c.confidence);
        const text = `${name}${sure === "a guess" && name ? "?" : ""}`;
        // Too narrow to read: a dot says that a chord is here, so the one before does not seem to go on.
        const room = w - (w < 30 ? 3 : 7);
        const small = room < text.length * 8.6;
        const shown = room >= text.length * (small ? 6.8 : 8.6) ? text : name && w > 5 ? "·" : "";
        const menu = (): Entry[] => [
          { label: "Change chord", run: () => setTyping(i) },
          { label: "Split at the playhead", run: attempt(() => splitChord(i, now())) },
          {
            label: "Join with the next chord",
            disabled: i === list.length - 1,
            run: attempt(() => joinChord(i)),
          },
        ];
        if (typing === i)
          return (
            <input
              // biome-ignore lint/a11y/noAutofocus: the player just asked to type here.
              autoFocus
              key={c.start}
              aria-label="Chord name"
              aria-invalid={bad}
              className="field !absolute !h-[22px] !w-20 !px-1.5 top-px z-10"
              style={{ left: Math.min(x, width - 80) }}
              defaultValue={c.name === "N" ? "" : transpose(c.name, semis)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setTyping(null);
                } else if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  setChord(i, e.currentTarget.value || "N", -semis).then((ok) => {
                    setBad(!ok);
                    if (ok) setTyping(e.key === "Tab" && list[i + 1] ? i + 1 : null);
                  });
                }
              }}
              onBlur={() => setTyping((t) => (t === i ? null : t))}
            />
          );
        return (
          <ContextMenu key={c.start} entries={menu}>
            <button
              type="button"
              {...rove.item(c.start, seen)}
              title={`${name || "No chord"}, ${sure}. Double-click to change it.`}
              aria-label={`${name || "No chord"} at ${time(c.start)}, ${sure}`}
              className={`absolute top-0 h-full overflow-hidden whitespace-nowrap border-chalk-dim/40 border-l ${w < 30 ? "pl-0.5" : "pl-1.5"} text-left font-semibold ${small ? "text-xs" : "text-base"} leading-6 hover:bg-chalk/10 ${sure === "sure" ? "text-chalk" : "font-normal text-chalk-dim"} ${sure === "a guess" ? "italic" : ""}`}
              style={{ left: x, width: Math.max(1, w) }}
              onClick={() => seek(c.start)}
              onDoubleClick={() => setTyping(i)}
              onKeyDown={(e) => e.key === "F2" && setTyping(i)}
            >
              {shown}
            </button>
          </ContextMenu>
        );
      })}
    </div>
  );
}
