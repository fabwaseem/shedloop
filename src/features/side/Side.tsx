// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The panel beside the grille: loops, notes, takes and what was measured. */
import { type ReactNode, useRef, useState } from "react";
import { Button, Checkbox, Dialog, IconButton, Select, say } from "@/components/ui/core";
import { Bin, Close, More, Out, Play, Plus } from "@/components/ui/icons";
import { ContextMenu, Menu } from "@/components/ui/menu";
import { percent, TypedValue } from "@/components/ui/panel";
import * as g from "@/lib/grid";
import { type Analysis, type Doc, ipc, type SavedLoop, type Song, type Take, type Trainer } from "@/lib/ipc";
import * as s from "@/lib/song";
import { now, type SideTab, useLive, useSong, useUi, useView } from "@/lib/state";
import { CoachTab } from "../coach/Coach";
import { loopMenu } from "../stage/Cables";

const small = { height: 24 };

/* ---- Loops ---- */
function TrainerPanel({ l }: { l: SavedLoop }) {
  const active = useSong((x) => x.loopId === l.id);
  const { training, speed, passes } = useLive();
  const t = l.trainer ?? s.DEFAULT_TRAINER;
  const on = training && active;
  const set = (p: Partial<Trainer>) =>
    s.attempt(async () => {
      const next = { ...t, ...p };
      await s.changeLoop(l.id, "Change trainer", { trainer: next });
      if (on) await ipc.setTrainer(next);
    })();
  const steps = Math.ceil(Math.abs(t.to - t.from) / t.step - 1e-6);
  const field = (label: string, key: "from" | "to" | "step", min: number, max: number) => (
    <label className="flex items-center justify-between gap-2">
      {label}
      <TypedValue
        label={`Trainer ${label.toLowerCase()}`}
        width={62}
        value={t[key]}
        format={percent.format}
        parse={(x) => {
          const v = percent.parse(x);
          return v === null ? null : Math.min(max, Math.max(min, v));
        }}
        onChange={(v) => v !== t[key] && set({ [key]: v })}
      />
    </label>
  );
  return (
    <div className="grid gap-1.5 border-edge border-t pt-2">
      <div className="flex items-center justify-between">
        <span className="font-semibold">Speed trainer</span>
        <Button
          style={small}
          tone={on ? "plain" : "primary"}
          onClick={s.attempt(() => s.train(l, on ? null : t))}
        >
          {on ? "Stop" : "Start"}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        {field("From", "from", 0.25, 2)}
        {field("To", "to", 0.25, 2)}
        {field("Step", "step", 0.005, 0.5)}
        <label className="flex items-center justify-between gap-2">
          Repeats
          <TypedValue
            label="Repeats at each speed"
            width={62}
            value={t.every}
            format={(v) => String(v)}
            parse={(x) =>
              Number.isFinite(Number.parseInt(x, 10))
                ? Math.min(32, Math.max(1, Number.parseInt(x, 10)))
                : null
            }
            onChange={(every) => every !== t.every && set({ every })}
          />
        </label>
      </div>
      <p className="text-dim text-sm" role={on ? "status" : undefined}>
        {on
          ? speed === t.to
            ? `At the goal of ${percent.format(t.to)}. ${passes} times through.`
            : `Now ${percent.format(speed)}, goal ${percent.format(t.to)}. ${passes} times through.`
          : `${(steps + 1) * t.every} times through to reach ${percent.format(t.to)}.`}
      </p>
    </div>
  );
}

function TimeField({ l, end }: { l: SavedLoop; end: "start" | "end" }) {
  return (
    <TypedValue
      label={`${end === "start" ? "Start" : "End"} of ${l.name}, typed`}
      width={62}
      value={l[end]}
      format={(v) => `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, "0")}`}
      parse={g.readTime}
      onChange={(v) => Math.abs(v - l[end]) > 0.004 && s.attempt(() => s.moveEnd(l, end, v, true))()}
    />
  );
}

function LoopRow({ l, doc }: { l: SavedLoop; doc: Doc }) {
  const active = useSong((x) => x.loopId === l.id);
  const picked = useSong((x) => x.picked === l.id);
  const name = useRef<HTMLInputElement>(null);
  const a = doc.analysis;
  const bars = g.barStarts(a).filter((t) => t >= l.start - 0.03 && t < l.end - 0.1).length;
  return (
    <ContextMenu entries={() => loopMenu(l, active)}>
      <div className={`rounded-ctl border ${picked ? "border-edge bg-plate" : "border-transparent"}`}>
        <div className="flex h-9 items-center gap-1 pr-1 pl-1">
          <button
            type="button"
            aria-label={active ? `Unplug ${l.name}` : `Loop ${l.name}`}
            aria-pressed={active}
            title={active ? "Stop looping" : "Loop this"}
            onClick={() => s.playLoop(active ? null : l.id)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-ctl hover:bg-hover"
          >
            <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden="true">
              <circle
                cx="10"
                cy="9"
                r="7.500"
                fill="#1c1917"
                stroke={active ? `var(--cable-${l.color})` : "var(--edge-strong)"}
                strokeWidth={active ? 3 : 1.5}
              />
              <circle cx="10" cy="9" r="3" fill={active ? "#fff3d6" : `var(--cable-${l.color})`} />
            </svg>
          </button>
          {picked ? (
            <input
              ref={name}
              key={l.name}
              aria-label="Loop name"
              defaultValue={l.name}
              className="field !h-6 !border-transparent !bg-transparent !px-1 min-w-0 flex-1 hover:!border-edge-strong focus:!bg-well"
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.currentTarget.value = l.name;
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== l.name) s.attempt(() => s.changeLoop(l.id, "Rename loop", { name: v }))();
                else e.target.value = l.name;
              }}
            />
          ) : (
            <button
              type="button"
              className="h-7 min-w-0 flex-1 truncate rounded-ctl px-1 text-left hover:bg-hover"
              onClick={() => useSong.setState({ picked: l.id })}
              onDoubleClick={() => s.playLoop(l.id)}
            >
              {l.name}
            </button>
          )}
          <span className="shrink-0 font-mono text-dim text-xs">
            {bars ? `${bars} bar${bars > 1 ? "s" : ""}` : `${(l.end - l.start).toFixed(1)} s`}
          </span>
          <Menu
            trigger={
              <button
                type="button"
                aria-label={`Actions for ${l.name}`}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-ctl hover:bg-press"
              >
                <More size={14} />
              </button>
            }
            entries={loopMenu(l, active)}
          />
        </div>
        {picked && (
          <div className="grid gap-2 px-3 pb-2.5">
            <div className="flex items-center gap-1">
              <TimeField l={l} end="start" />
              <span className="text-dim">to</span>
              <TimeField l={l} end="end" />
              <Button
                tone="quiet"
                style={small}
                className="ml-auto"
                title="Move both ends to the nearest beat"
                onClick={s.attempt(() =>
                  s.changeLoop(l.id, "Snap to beats", {
                    start: g.snap(a.beats, l.start),
                    end: g.snap(a.beats, l.end),
                  }),
                )}
              >
                Snap
              </Button>
            </div>
            <TrainerPanel l={l} />
          </div>
        )}
      </div>
    </ContextMenu>
  );
}
function Loops({ doc }: { doc: Doc }) {
  const list = [...doc.loops].sort((a, b) => a.start - b.start || b.end - a.end);
  return (
    <Pane
      head={
        <Button
          style={small}
          onClick={s.attempt(async () => {
            const i = g.beatAfter(g.barStarts(doc.analysis), now() + 0.03) - 1;
            const from = g.barStarts(doc.analysis)[i] ?? now();
            await s.addLoop(from, g.step(doc.analysis, from, 4, "bar"));
          })}
        >
          <Plus size={14} /> 4 bars from here
        </Button>
      }
    >
      {list.map((l) => (
        <LoopRow key={l.id} l={l} doc={doc} />
      ))}
      {!list.length && (
        <Empty>
          Drag across the waveform, or press [ where a hard part starts and ] where it ends. Loops can sit
          inside other loops.
        </Empty>
      )}
    </Pane>
  );
}

/* ---- Notes ---- */
function Notes({ doc }: { doc: Doc }) {
  const list = [...doc.notes].sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
  const add = (at: number | null) => s.attempt(() => s.addNote("", at));
  return (
    <Pane
      head={
        <>
          <Button style={small} onClick={() => add(now())()}>
            <Plus size={14} /> At this moment
          </Button>
          <Button style={small} tone="quiet" onClick={add(null)}>
            About the song
          </Button>
        </>
      }
    >
      {list.map((n) => (
        <div key={n.id} className="group mb-2 pl-1">
          <div className="flex h-6 items-center">
            {n.at === null ? (
              <span className="px-1 text-dim text-sm">Whole song</span>
            ) : (
              <button
                type="button"
                className="rounded-ctl px-1 font-mono text-sm hover:bg-hover"
                title="Go there"
                onClick={() => s.seek(n.at as number)}
              >
                {g.time(n.at)}
                {doc.analysis.beats.length > 0 && (
                  <span className="text-dim"> bar {g.barBeat(doc.analysis, n.at).split(".")[0]}</span>
                )}
              </button>
            )}
            <IconButton
              label="Delete note"
              className="!size-6 ml-auto"
              onClick={s.attempt(async () => {
                await s.edit("Delete note", (d) => ({ ...d, notes: d.notes.filter((x) => x.id !== n.id) }));
                say("Deleted the note", { label: "Undo", run: s.undo });
              })}
            >
              <Close size={12} />
            </IconButton>
          </div>
          <textarea
            key={n.text}
            ref={(el) => {
              if (!el) return;
              el.style.height = "0";
              el.style.height = `${Math.min(260, el.scrollHeight + 2)}px`;
              if (useUi.getState().freshNote === n.id) {
                el.focus();
                useUi.setState({ freshNote: null });
              }
            }}
            aria-label="Note"
            placeholder="Fingering, feel, what to listen for"
            className="field"
            defaultValue={n.text}
            onInput={(e) => {
              e.currentTarget.style.height = "0";
              e.currentTarget.style.height = `${Math.min(260, e.currentTarget.scrollHeight + 2)}px`;
            }}
            onBlur={(e) => {
              const text = e.target.value;
              if (text !== n.text)
                s.attempt(() =>
                  s.edit("Edit note", (d) => ({
                    ...d,
                    notes: d.notes.map((x) => (x.id === n.id ? { ...x, text } : x)),
                  })),
                )();
            }}
          />
        </div>
      ))}
      {!list.length && <Empty>Notes stay with the song. Press N to write one at the playhead.</Empty>}
    </Pane>
  );
}

/* ---- Takes ---- */
function Takes({ takes }: { takes: Take[] }) {
  const playing = useSong((x) => x.takeId);
  const [doomed, setDoomed] = useState<Take | null>(null);
  const patch = (t: Take, p: { name?: string; lateMs?: number }) =>
    s.attempt(async () => {
      const name = p.name ?? t.name;
      const lateMs = p.lateMs ?? t.setup.lateMs;
      await ipc.updateTake({ id: t.id, name, lateMs });
      useSong.setState((x) => ({
        takes: x.takes.map((o) => (o.id === t.id ? { ...o, name, setup: { ...o.setup, lateMs } } : o)),
      }));
      if (playing === t.id) s.playTake(t, false);
    })();
  return (
    <Pane
      head={
        <Button style={small} onClick={s.toggleRecording}>
          <span className="size-2.5 rounded-full bg-ruby" /> Record a take
        </Button>
      }
    >
      {takes.map((t) => (
        <div
          key={t.id}
          className={`mb-1 rounded-ctl border px-1 pb-1.5 ${playing === t.id ? "border-edge bg-plate" : "border-transparent"}`}
        >
          <div className="flex h-8 items-center gap-1">
            <input
              key={t.name}
              aria-label="Take name"
              defaultValue={t.name}
              className="field !h-6 !border-transparent !bg-transparent !px-1 min-w-0 flex-1 font-semibold hover:!border-edge-strong focus:!bg-well"
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== t.name) patch(t, { name: v });
                else e.target.value = t.name;
              }}
            />
            <span className="font-mono text-dim text-xs">{g.time(t.seconds)}</span>
            <IconButton
              label="Save as WAV"
              className="!size-6"
              onClick={s.attempt(async () => {
                const p = await ipc.exportTake(t.id);
                if (p) say(`Saved ${p}`);
              })}
            >
              <Out size={14} />
            </IconButton>
            <IconButton label="Delete take" className="!size-6" onClick={() => setDoomed(t)}>
              <Bin size={14} />
            </IconButton>
          </div>
          <div className="flex items-center gap-1.5 pl-1">
            {playing === t.id ? (
              <Button style={small} onClick={s.endTake}>
                Back to the song
              </Button>
            ) : (
              <>
                <Button style={small} onClick={() => s.playTake(t, false)}>
                  <Play size={12} /> With the song
                </Button>
                <Button style={small} tone="quiet" onClick={() => s.playTake(t, true)}>
                  Alone
                </Button>
              </>
            )}
            <span
              className="ml-auto flex items-center text-dim text-sm"
              title="If you hear yourself late, raise this until you line up with the song."
            >
              Late by
              <TypedValue
                label="Late by, in milliseconds"
                width={56}
                value={t.setup.lateMs}
                format={(v) => `${Math.round(v)} ms`}
                parse={(x) => {
                  const v = Number.parseFloat(x.replace("−", "-"));
                  return Number.isFinite(v) ? Math.min(1000, Math.max(-500, v)) : null;
                }}
                onChange={(v) => v !== t.setup.lateMs && patch(t, { lateMs: v })}
              />
            </span>
          </div>
        </div>
      ))}
      {!takes.length && (
        <Empty>
          Record yourself over the song, then listen back with it or alone. Use headphones, so the song does
          not leak into the microphone. The microphone is only on while you record.
        </Empty>
      )}
      <Dialog
        open={!!doomed}
        onClose={() => setDoomed(null)}
        title={`Delete "${doomed?.name}"?`}
        description="The recording is removed from this computer. This cannot be undone."
        footer={
          <>
            <Button data-focus onClick={() => setDoomed(null)}>
              Keep it
            </Button>
            <Button
              tone="danger"
              onClick={s.attempt(async () => {
                if (!doomed) return;
                s.endTake();
                await ipc.deleteTake(doomed.id);
                useSong.setState((x) => ({ takes: x.takes.filter((o) => o.id !== doomed.id) }));
                setDoomed(null);
              })}
            >
              Delete take
            </Button>
          </>
        }
      />
    </Pane>
  );
}

/* ---- What was measured ---- */
export function Sure({ c, edited }: { c: number; edited?: boolean }) {
  const k = g.sureness(c);
  const bars = k === "sure" ? 3 : k === "fairly sure" ? 2 : 1;
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className="flex items-end gap-px" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            data-ink
            className={`w-1 ${n <= bars ? "bg-ink" : "bg-edge"}`}
            style={{ height: 3 + n * 3 }}
          />
        ))}
      </span>
      <span className={k === "a guess" && !edited ? "font-semibold" : "text-dim"}>
        {edited ? "Set by you" : k.replace(/^./, (x) => x.toUpperCase())}
      </span>
    </span>
  );
}
function Facts({ song, doc }: { song: Song; doc: Doc }) {
  const a = doc.analysis;
  const busy = useLive((x) => x.jobs.some((j) => j.songId === song.id));
  const split = useSong((x) => x.mix?.clickSplit ?? 1);
  const bars = useSong((x) => x.mix?.countInBars ?? 1);
  const keepDrums = useSong((x) => x.mix?.drumsKeepPitch ?? false);
  const taps = useRef<number[]>([]);
  const [tapped, setTapped] = useState("");
  const beats = (label: string, f: (x: Analysis) => Analysis) =>
    s.attempt(() =>
      s.edit(label, (d) => ({
        ...d,
        beatsEdited: true,
        analysis: { ...f(d.analysis), beatConfidence: 1, barConfidence: 1 },
      })),
    );
  const tap = () => {
    const t = performance.now();
    if (t - (taps.current.at(-1) ?? 0) > 2200) taps.current = [];
    taps.current.push(t);
    const n = taps.current.length;
    if (n < 4) return setTapped(`${4 - n} more`);
    const bpm =
      (60_000 * (n - 1)) /
      (t - (taps.current[0] as number)) /
      (useLive.getState().playing ? useLive.getState().speed : 1);
    setTapped(bpm.toFixed(1));
  };
  const row = "flex items-center justify-between gap-2";
  return (
    <Pane>
      <div className="grid gap-4 px-1 pt-1">
        <section className="grid gap-1.5">
          <div className={row}>
            <h3 className="font-semibold">Beat and tempo</h3>
            <Sure c={a.beatConfidence} edited={doc.beatsEdited} />
          </div>
          <div className={row}>
            Beats per minute
            <TypedValue
              label="Tempo"
              width={66}
              value={a.bpm}
              format={(v) => v.toFixed(1)}
              parse={(x) => {
                const v = Number.parseFloat(x.replace(",", "."));
                return v >= 20 && v <= 400 ? v : null;
              }}
              onChange={(v) =>
                Math.abs(v - a.bpm) > 0.04 &&
                beats("Set tempo", (x) => g.setTempo(x, v, now(), song.seconds))()
              }
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button style={small} disabled={a.beats.length < 4} onClick={beats("Half the tempo", g.halve)}>
              Half
            </Button>
            <Button
              style={small}
              disabled={!a.beats.length || a.bpm > 200}
              onClick={beats("Double the tempo", g.double)}
            >
              Double
            </Button>
            <Button style={small} onClick={tap} title="Tap along four times or more">
              Tap{tapped && `: ${tapped}`}
            </Button>
            {Number(tapped) > 0 && (
              <Button
                style={small}
                tone="primary"
                onClick={() => {
                  beats("Tap tempo", (x) =>
                    g.setTempo(x, Math.round(Number(tapped) * 10) / 10, now(), song.seconds),
                  )();
                  setTapped("");
                  taps.current = [];
                }}
              >
                Use it
              </Button>
            )}
          </div>
          <div className={row}>
            Beats in a bar
            <Select
              label="Beats in a bar"
              className="!h-6 !w-20"
              value={String(a.beatsPerBar || 4)}
              onChange={(v) =>
                beats("Beats in a bar", (x) => ({
                  ...x,
                  beatsPerBar: Number(v),
                  firstDown: x.firstDown % Number(v),
                }))()
              }
              options={[2, 3, 4, 5, 6, 7, 8, 9, 12].map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>
          <div className={row}>
            <Button
              style={small}
              disabled={!a.beats.length}
              title="The beat nearest the playhead becomes beat 1"
              onClick={beats("Move bar line", (x) => g.barStartsHere(x, now()))}
            >
              Bar starts at playhead
            </Button>
            <span className="flex">
              <Button
                style={small}
                tone="quiet"
                aria-label="−10 ms: move all beats earlier"
                title="Move all beats earlier"
                onClick={beats("Shift beats", (x) => g.shiftGrid(x, -0.01))}
              >
                −10 ms
              </Button>
              <Button
                style={small}
                tone="quiet"
                aria-label="+10 ms: move all beats later"
                title="Move all beats later"
                onClick={beats("Shift beats", (x) => g.shiftGrid(x, 0.01))}
              >
                +10
              </Button>
            </span>
          </div>
          {!doc.beatsEdited && a.beats.length > 0 && a.barConfidence < 0.4 && (
            <p className="text-dim text-sm">
              Where each bar starts is a guess. If the 1 is wrong, stop on a real one and set it here.
            </p>
          )}
        </section>
        <section className="grid gap-1.5">
          <div className={row}>
            <h3 className="font-semibold">Key</h3>
            <Sure c={a.keyConfidence} edited={doc.keyEdited} />
          </div>
          <Select
            label="Key"
            value={a.key || "C major"}
            onChange={(key) =>
              s.attempt(() =>
                s.edit("Set key", (d) => ({
                  ...d,
                  keyEdited: true,
                  analysis: { ...d.analysis, key, keyConfidence: 1 },
                })),
              )()
            }
            options={g.KEYS.map((k) => ({ value: k, label: k }))}
          />
          {Math.abs(a.tuningCents) >= 4 && (
            <p className="text-dim text-sm">
              The recording sits {Math.abs(Math.round(a.tuningCents))} cents{" "}
              {a.tuningCents < 0 ? "flat" : "sharp"}. Turn Fine to {a.tuningCents < 0 ? "+" : "−"}
              {Math.abs(Math.round(a.tuningCents))} to play along in standard tuning.
            </p>
          )}
        </section>
        <section className="grid gap-1.5">
          <div className={row}>
            <h3 className="font-semibold">Chords</h3>
            {doc.chordsEdited ? (
              <Sure c={1} edited />
            ) : (
              <Sure
                c={
                  a.chords.length
                    ? a.chords.reduce((n, c) => n + c.confidence * (c.end - c.start), 0) /
                      a.chords.reduce((n, c) => n + c.end - c.start, 0.001)
                    : 0
                }
              />
            )}
          </div>
          <p className="text-dim text-sm">
            Double-click a chord above the waveform to change it. Unsure chords are pale, with a question
            mark.
          </p>
        </section>
        <section className="grid gap-1.5">
          <h3 className="font-semibold">Practice sound</h3>
          <div className={row}>
            Clicks per beat
            <Select
              label="Clicks per beat"
              className="!h-6 !w-20"
              value={String(split)}
              onChange={(v) => s.setMix({ clickSplit: Number(v) })}
              options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
            />
          </div>
          <div className={row}>
            Count-in bars
            <Select
              label="Count-in bars"
              className="!h-6 !w-20"
              value={String(bars)}
              onChange={(v) => s.setMix({ countInBars: Number(v) })}
              options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
            />
          </div>
          {song.stems !== "none" && (
            <Checkbox checked={keepDrums} onChange={(v) => s.setMix({ drumsKeepPitch: v })}>
              Keep the drums at their own pitch
            </Checkbox>
          )}
        </section>
        <Button
          disabled={busy}
          className="justify-self-start"
          onClick={s.attempt(() => ipc.measure(song.id, true))}
          title="Measures everything from the sound and drops your corrections"
        >
          Measure again from scratch
        </Button>
      </div>
    </Pane>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-2 py-1 text-dim">{children}</p>;
function Pane({ head, children }: { head?: ReactNode; children: ReactNode }) {
  return (
    <>
      {head && <div className="flex shrink-0 gap-1 px-2 pt-2">{head}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
    </>
  );
}
const TABS: { id: SideTab; label: string }[] = [
  { id: "coach", label: "Coach" },
  { id: "loops", label: "Loops" },
  { id: "notes", label: "Notes" },
  { id: "takes", label: "Takes" },
  { id: "song", label: "Song" },
];
export function SidePanel({ song, doc, takes }: { song: Song; doc: Doc; takes: Take[] }) {
  const tab = useView((v) => v.sideTab);
  const n: Record<SideTab, number> = {
    coach: 0,
    loops: doc.loops.length,
    notes: doc.notes.length,
    takes: takes.length,
    song: 0,
  };
  return (
    <aside aria-label="Side panel" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div role="tablist" className="flex shrink-0 justify-between border-edge border-b px-1.5">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => useView.setState({ sideTab: t.id })}
            onKeyDown={(e) => {
              const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              const next = TABS[(i + d + TABS.length) % TABS.length] as (typeof TABS)[number];
              useView.setState({ sideTab: next.id });
              const tabs = e.currentTarget.parentElement?.children;
              (tabs?.[(i + d + TABS.length) % TABS.length] as HTMLElement | undefined)?.focus();
            }}
            className="-mb-px h-8 border-transparent whitespace-nowrap border-b-2 px-1.5 text-dim hover:text-ink aria-selected:border-brass aria-selected:font-semibold aria-selected:text-ink"
          >
            {t.label}
            {n[t.id] > 0 && <span className="ml-1 font-mono font-normal text-dim text-xs">{n[t.id]}</span>}
          </button>
        ))}
      </div>
      {tab === "coach" && <CoachTab song={song} doc={doc} />}
      {tab === "loops" && <Loops doc={doc} />}
      {tab === "notes" && <Notes doc={doc} />}
      {tab === "takes" && <Takes takes={takes} />}
      {tab === "song" && <Facts song={song} doc={doc} />}
    </aside>
  );
}
