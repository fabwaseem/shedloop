// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, ErrorNote, Select } from "@/components/ui/core";
import { TypedValue } from "@/components/ui/panel";
import { savePatch } from "@/lib/actions";
import { NAMES, noteName } from "@/lib/grid";
import { ipc, toError } from "@/lib/ipc";
import { mac, windows } from "@/lib/os";
import { attempt } from "@/lib/song";
import { show, useLive, useSettings, useUi, useView } from "@/lib/state";

const SETS: Record<string, { name: string; strings: number[] }> = {
  any: { name: "Any note", strings: [] },
  guitar: { name: "Guitar", strings: [40, 45, 50, 55, 59, 64] },
  dropd: { name: "Guitar, drop D", strings: [38, 45, 50, 55, 59, 64] },
  bass: { name: "Bass", strings: [28, 33, 38, 43] },
  bass5: { name: "Bass, five strings", strings: [23, 28, 33, 38, 43] },
  ukulele: { name: "Ukulele", strings: [67, 60, 64, 69] },
  violin: { name: "Violin", strings: [55, 62, 69, 76] },
  mandolin: { name: "Mandolin", strings: [55, 62, 69, 76] },
  cello: { name: "Cello", strings: [36, 43, 50, 57] },
};
/** The string being tuned: the nearest one, or the nearest semitone. */
export function target(midi: number, strings: number[]): number {
  if (!strings.length) return Math.round(midi);
  return strings.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));
}

export function Tuner() {
  const open = useUi((s) => s.dialog === "tuner");
  return (
    <Dialog
      open={open}
      onClose={() => show(null)}
      title="Tuner"
      description="The microphone is on only while this is open. Nothing is recorded."
      width={460}
    >
      {open && <Needle />}
    </Dialog>
  );
}
function Needle() {
  const t = useLive((s) => s.tuner);
  const a4 = useSettings((s) => s.s?.a4 ?? 440);
  const set = useView((v) => v.tuner);
  const [error, setError] = useState<unknown>(null);
  const [tone, setTone] = useState<number | null>(null);
  const [round, again] = useState(0);
  const last = useRef<{ midi: number; at: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: "Try again" opens the microphone once more.
  useEffect(() => {
    useLive.setState({ tuner: null });
    setError(null);
    ipc.startTuner().catch(setError);
    return () => {
      ipc.stopTuner().catch(() => {});
      ipc.setTone(null).catch(() => {});
    };
  }, [round, a4]);
  if (t?.midi != null) last.current = { midi: t.midi, at: performance.now() };
  // Holds the last note a moment while the string fades.
  const midi =
    t?.midi ?? (last.current && performance.now() - last.current.at < 900 ? last.current.midi : null);
  const strings = SETS[set]?.strings ?? [];
  const goal = midi === null ? null : target(midi, strings);
  const cents = midi === null || goal === null ? 0 : (midi - goal) * 100;
  const near = Math.abs(cents) < 4;
  // More than a semitone away, cents say little: name the note that sounds.
  const far =
    midi !== null && goal !== null && Math.abs(cents) > 100
      ? `That is ${noteName(Math.round(midi))}, ${cents < 0 ? "tighten" : "loosen"} to ${noteName(goal)}`
      : null;
  const shown = Math.min(50, Math.max(-50, cents));
  const hum = (m: number) =>
    attempt(async () => {
      const next = tone === m ? null : m;
      await ipc.setTone(next === null ? null : a4 * 2 ** ((next - 69) / 12));
      setTone(next);
    });
  if (error)
    return (
      <ErrorNote error={error} onRetry={() => again((n) => n + 1)}>
        {(mac || windows) && toError(error).code.includes("mic") && (
          <Button onClick={attempt(() => ipc.openPlace("micPrivacy"))}>Microphone privacy</Button>
        )}
      </ErrorNote>
    );
  return (
    <div className="grid gap-4">
      <div
        className="relative overflow-hidden rounded-ctl border-2 border-edge-strong bg-[#f3e4b8] text-[#2a2118]"
        role="img"
        aria-label={
          goal === null
            ? "Waiting for a note"
            : far
              ? far
              : `${noteName(goal)}, ${near ? "in tune" : `${Math.abs(Math.round(cents))} cents ${cents < 0 ? "flat" : "sharp"}`}`
        }
      >
        <svg viewBox="0 0 400 170" className="block w-full" aria-hidden="true">
          {Array.from({ length: 21 }, (_, i) => {
            const c = i * 5 - 50;
            const a = ((c * 0.9 - 90) * Math.PI) / 180;
            const long = i % 5 === 0;
            const p = (r: number) => `${200 + Math.cos(a) * r} ${190 + Math.sin(a) * r}`;
            return (
              <g key={c}>
                <path
                  d={`M${p(152)}L${p(long ? 168 : 161)}`}
                  stroke={Math.abs(c) < 5 ? "#a21d16" : "#2a2118"}
                  strokeWidth={long ? 2 : 1}
                />
                {long && (
                  <text
                    x={200 + Math.cos(a) * 181}
                    y={194 + Math.sin(a) * 178}
                    textAnchor="middle"
                    fontSize="11"
                    fontFamily="Red Hat Mono Variable"
                    fill="#2a2118"
                  >
                    {c > 0 ? `+${c}` : c}
                  </text>
                )}
              </g>
            );
          })}
          <g
            style={{
              transform: `rotate(${(midi === null ? -52 : shown) * 0.9}deg)`,
              transformOrigin: "200px 190px",
              transition: "transform 90ms linear",
            }}
            opacity={midi === null ? 0.35 : 1}
          >
            <path d="M200 185V28" stroke="#1c1512" strokeWidth="2.200" />
          </g>
          <text
            x="200"
            y="142"
            textAnchor="middle"
            fontSize="46"
            fontWeight="650"
            fontFamily="Red Hat Text Variable"
            fill="#2a2118"
            stroke="#f3e4b8"
            strokeWidth="8"
            paintOrder="stroke"
          >
            {goal === null ? "" : NAMES[((goal % 12) + 12) % 12]}
          </text>
        </svg>
        <div className="flex h-7 items-center justify-between border-[#2a2118]/25 border-t px-3 font-mono text-sm">
          <span>{t && midi !== null ? `${t.hz.toFixed(1)} Hz` : "Play one string"}</span>
          <span className="font-semibold font-sans">
            {midi === null
              ? ""
              : far
                ? far
                : near
                  ? "In tune"
                  : cents < 0
                    ? `${Math.round(-cents)} cents flat, tighten`
                    : `${Math.round(cents)} cents sharp, loosen`}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2" title="Microphone level">
        <span className="text-dim">Microphone</span>
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-well outline outline-edge">
          <span
            className="block h-full origin-left bg-ink"
            style={{ transform: `scaleX(${Math.min(1, (t?.level ?? 0) ** 0.5)})` }}
          />
        </span>
      </div>
      <div className="flex items-center gap-3">
        <Select
          label="Instrument"
          className="!w-48"
          value={set}
          onChange={(tuner) => useView.setState({ tuner })}
          options={Object.entries(SETS).map(([value, s]) => ({ value, label: s.name }))}
        />
        <span className="ml-auto flex items-center gap-1">
          A4 is
          <TypedValue
            label="Concert pitch"
            width={70}
            value={a4}
            format={(v) => `${v} Hz`}
            parse={(x) => {
              const v = Number.parseFloat(x);
              return v >= 400 && v <= 480 ? Math.round(v * 10) / 10 : null;
            }}
            onChange={(v) => v !== a4 && savePatch({ a4: v })}
          />
        </span>
      </div>
      {strings.length > 0 && (
        <div className="grid gap-1.5">
          <div className="flex gap-1.5">
            {strings.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={tone === m}
                onClick={hum(m)}
                className={`h-10 flex-1 rounded-ctl border bg-well font-semibold hover:bg-hover aria-pressed:border-brass aria-pressed:bg-brass-wash ${goal === m ? "border-ink" : "border-edge-strong"}`}
              >
                {noteName(m)}
              </button>
            ))}
          </div>
          <p className="text-dim text-sm">Press a string to hear its note. Press again to stop.</p>
        </div>
      )}
    </div>
  );
}
