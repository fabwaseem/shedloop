// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The practice coach: its tab, the road to full speed under the waveform, and the deck while it runs. */
import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, ErrorNote, Select } from "@/components/ui/core";
import { Check, Close, Play, Undo } from "@/components/ui/icons";
import { percent, TypedValue } from "@/components/ui/panel";
import {
  barNumber,
  bars,
  forget,
  hardest,
  inside,
  markAgain,
  markClean,
  plan,
  progress,
  reason,
  setGoal,
  startCoach,
  timing,
  toggleCoach,
  useCoach,
  verdict,
} from "@/lib/coach";
import { barStarts, howLong } from "@/lib/grid";
import {
  type CoachOverview,
  type CoachStretch,
  type CoachView,
  type Doc,
  type Guide,
  ipc,
  type Part,
  type Song,
} from "@/lib/ipc";
import { useRove } from "@/lib/rove";
import { attempt } from "@/lib/song";
import { useHeard, useLive, useView } from "@/lib/state";
import { PARTS } from "../stage/Stage";
import { showRange, useWin } from "../stage/window";

const pct = (v: number) => `${Math.round(v * 100)}%`;
function status(s: CoachStretch, goal: number): string {
  if (s.rest) return "your part rests";
  if (s.due) return "learned, due for a check";
  if (s.learned) return `learned at ${pct(goal)}`;
  if (s.best > 0) return `clean at ${pct(s.best)}`;
  return s.tries ? "new, not clean yet" : "new";
}

/** Each passage under its own piece of the waveform, filled as far as it is learned. */
export function Road({ song, doc }: { song: Song; doc: Doc }) {
  const { q } = useCoach(song, doc);
  const { start, pps, width } = useWin();
  const view = useLive((s) => s.coach);
  const seen =
    q.data?.road
      .filter((s) => !s.rest && s.end > start && s.start < start + width / pps)
      .map((s) => s.start) ?? [];
  const rove = useRove(seen[0]);
  if (!q.data) return <div className="h-7" />;
  const { road, goal } = q.data;
  const hard = hardest(q.data);
  return (
    <div
      data-testid="road"
      className="relative h-7 overflow-hidden border-chalk-dim/30 border-b"
      {...rove.lane}
    >
      {road.map((s) => {
        const x = Math.max(0, (s.start - start) * pps);
        const w = Math.min(width, (s.end - start) * pps) - x - 2;
        if (w < 3) return null;
        if (s.rest)
          return (
            <span
              key={s.start}
              className="absolute top-[13px] h-px bg-chalk-dim/40"
              style={{ left: x, width: w }}
            />
          );
        const on = view && s.start >= view.passage[0] - 0.05 && s.end <= view.passage[1] + 0.05;
        const why = reason(s.why);
        const text = s.learned
          ? ""
          : s.best > 0
            ? pct(s.best)
            : !hard.has(s.start)
              ? "new"
              : why && w > 130
                ? `hard: ${why}`
                : "hard";
        return (
          <button
            key={s.start}
            type="button"
            {...rove.item(s.start, seen)}
            title={`${bars(doc.analysis, s.start, s.end)}: ${status(s, goal)}. Click to practise.`}
            aria-label={`Practise ${bars(doc.analysis, s.start, s.end)}, ${status(s, goal)}${hard.has(s.start) && !s.best ? `, hard${why ? `: ${why}` : ""}` : ""}`}
            onClick={attempt(() => startCoach([s.start, s.end]))}
            className={`absolute top-px h-6 overflow-hidden rounded-[2px] border text-left hover:border-chalk ${on ? "border-[#e9bb66]" : "border-chalk-dim/50"}`}
            style={{ left: x, width: w }}
          >
            <span
              className="absolute inset-y-0 left-0 bg-[#e9bb66]"
              style={{
                width: `${s.learned ? 100 : Math.min(100, (s.best / goal) * 100)}%`,
                opacity: s.learned ? 0.9 : 0.45,
              }}
            />
            {s.learned ? (
              <span className="absolute inset-0 flex items-center gap-1 pl-1 text-[#1a1307]">
                <Check size={12} />
                {s.due && w > 70 && <span className="font-semibold text-xs">check again</span>}
              </span>
            ) : (
              w > text.length * 6.5 + 8 && (
                <span className="absolute inset-0 truncate pl-1.5 text-chalk text-xs leading-[22px]">
                  {text}
                </span>
              )
            )}
          </button>
        );
      })}
    </div>
  );
}

function BarLamp({ n, bar, v, played }: { n: number; bar: [number, number]; v: CoachView; played: boolean }) {
  const now = useHeard(() => v.phase !== "between" && inside({ start: bar[0], end: bar[1] }));
  const got = v.last?.bars.find((b) => Math.abs(b.start - bar[0]) < 0.06);
  const good = got ? got.score >= 0.55 : null;
  const off = got?.lateMs && Math.abs(got.lateMs) >= 30 ? got.lateMs : null;
  const word = got ? (good ? "right" : "slipped") : "not judged";
  return (
    <li
      data-now={now || undefined}
      aria-label={`Bar ${n}: ${word}${off ? `, ${Math.abs(Math.round(off))} ms ${off > 0 ? "late" : "early"}` : ""}`}
      className={`relative flex h-9 min-w-0 max-w-32 flex-1 flex-col items-center justify-center border ${played ? "" : "opacity-40"} ${now ? "border-[#fff3d6] bg-chalk/20" : "border-chalk-dim/50"}`}
    >
      <span className="flex items-center gap-1 font-mono text-sm leading-4">
        {n}
        {good !== null &&
          (good ? (
            <Check size={12} className="text-[#b9d99a]" />
          ) : (
            <Close size={12} className="text-[#ffa79c]" />
          ))}
      </span>
      {off && <span className="truncate text-chalk-dim text-xs leading-3">{off > 0 ? "late" : "early"}</span>}
    </li>
  );
}

/** Takes the place of the cables while the coach runs. Readable from a music stand away. */
export function Deck({ v, doc, height }: { v: CoachView; doc: Doc; height: number }) {
  const a = doc.analysis;
  const level = useLive((s) => s.coachLevel);
  const counting = useLive((s) => s.countingIn);
  const [from, to] = v.passage;
  const all = barStarts(a);
  const list = all
    .map((t, i) => [t, all[i + 1] ?? t + (t - (all[i - 1] ?? t - 2))] as [number, number])
    .filter((b) => b[0] > from - 0.05 && b[0] < to - 0.1);
  // A new stretch is shown at once, large enough to follow.
  useEffect(() => showRange(v.start, v.end), [v.start, v.end]);
  const said = v.verdict ? verdict(a, v) : "";
  const late = timing(a, v);
  const line =
    v.phase === "demo"
      ? "Listen first. Your part is up front."
      : v.phase === "asking"
        ? v.silent
          ? "Nothing was heard. Check the microphone, or say yourself: was it clean?"
          : "Was it clean?"
        : v.phase === "checking"
          ? "Comparing"
          : v.phase === "between"
            ? said
            : said || (v.listen ? "Play along. The coach listens." : "Play along.");
  const small =
    v.phase === "between"
      ? v.next
        ? `Next: ${bars(a, v.next.start, v.next.end)} at ${pct(v.next.speed)}`
        : "The whole song is at your goal."
      : v.bleed
        ? "The song itself reaches the microphone. With headphones the verdicts get much better."
        : late && v.phase === "playing"
          ? late
          : `${bars(a, v.start, v.end)}${v.tries ? `, ${v.tries} time${v.tries > 1 ? "s" : ""} through` : ""}`;
  const slip = v.last && v.last.score !== null && !v.last.clean;
  return (
    <section
      aria-label="Coach"
      data-testid="deck"
      data-phase={v.phase}
      className="flex items-center gap-5 overflow-hidden px-4"
      style={{ height }}
    >
      <div className="shrink-0 text-center">
        <p className="font-medium font-mono text-[40px] leading-10" data-testid="coach-speed">
          {pct(v.speed)}
        </p>
        <p className="text-chalk-dim text-sm">goal {pct(v.goal)}</p>
        <div className="mx-auto mt-1 h-1 w-20 bg-chalk/20" aria-hidden="true">
          <div
            className="h-full bg-[#e9bb66]"
            style={{ width: `${Math.min(100, (v.speed / v.goal) * 100)}%` }}
          />
        </div>
      </div>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <div role="status" aria-live="polite">
          <p className="truncate font-semibold text-lg leading-6">{line}</p>
          <p className="truncate text-chalk-dim">
            {counting && v.phase === "playing" ? `Counting in, ${small}` : small}
          </p>
        </div>
        {list.length <= 16 && (
          <ol className="flex gap-1">
            {list.map((b) => (
              <BarLamp
                key={b[0]}
                n={barNumber(a, b[0])}
                bar={b}
                v={v}
                played={b[0] > v.start - 0.05 && b[0] < v.end - 0.1}
              />
            ))}
          </ol>
        )}
      </div>
      <div className="grid w-[132px] shrink-0 gap-1 text-ink">
        {v.phase === "between" ? (
          <Button big tone="primary" onClick={markClean}>
            {v.next ? "Go on" : "Finish"}
          </Button>
        ) : v.phase === "demo" ? (
          <Button big tone="primary" onClick={markClean}>
            I know it
          </Button>
        ) : (
          <>
            {(!v.listen || v.phase === "asking") && (
              <Button
                tone={v.phase === "asking" ? "primary" : "plain"}
                disabled={v.phase !== "asking"}
                onClick={markClean}
              >
                <Check size={14} /> Clean
              </Button>
            )}
            {v.listen && v.phase !== "asking" && slip && (
              <Button onClick={markClean} title="Counts the last time through as clean instead">
                That was clean
              </Button>
            )}
            <Button onClick={markAgain}>
              <Undo size={14} /> Again
            </Button>
          </>
        )}
        <Button
          tone="quiet"
          className="!text-chalk hover:!bg-chalk/10"
          onClick={attempt(() => ipc.stopCoach())}
        >
          Stop
        </Button>
        {v.listen && (
          <div className="h-1 bg-chalk/20" role="img" aria-label="The microphone is on">
            <div
              className="h-full origin-left bg-ruby"
              style={{ transform: `scaleX(${Math.min(1, level ** 0.6)})` }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function Progress({ o }: { o: CoachOverview }) {
  const days = progress(o).slice(-14);
  if (!days.length) return null;
  const last = days.at(-1) as (typeof days)[number];
  const first = days[0] as (typeof days)[number];
  return (
    <section className="grid gap-1" data-testid="progress">
      <h3 className="font-semibold">Road to {pct(o.goal)}</h3>
      <div
        className="relative mt-3 flex h-12 items-end gap-0.5 border-edge-strong border-y"
        aria-hidden="true"
      >
        <span className="absolute -top-4 right-0 text-dim text-xs">{pct(o.goal)}</span>
        {days.map((d) => (
          <div
            key={d.day}
            title={`${d.day}: ${pct(d.share)}`}
            data-ink
            className="max-w-6 flex-1 bg-brass"
            style={{ height: `${Math.max(3, d.share * 100)}%` }}
          />
        ))}
      </div>
      <p className="text-dim text-sm">
        {days.length > 1
          ? `From ${pct(first.share)} to ${pct(last.share)} in ${days.length} days of practice.`
          : `${pct(last.share)} of the way after the first day.`}
      </p>
    </section>
  );
}

/** What the player calls each part. */
export const partName = (p: Part) =>
  p === "mix" ? "Whole song" : p === "other" ? "Guitar or keys" : (PARTS.find((x) => x.id === p)?.name ?? p);

const GUIDES: { value: Guide; label: string }[] = [
  { value: "quiet", label: "Quiet" },
  { value: "off", label: "Off" },
  { value: "full", label: "Full" },
];
export function CoachTab({ song, doc }: { song: Song; doc: Doc }) {
  const { part, q } = useCoach(song, doc);
  const running = useLive((s) => s.coach);
  const guide = useView((v) => v.coachGuide);
  const listen = useView((v) => v.coachListen);
  const [sure, setSure] = useState(false);
  const o = q.data;
  const a = doc.analysis;
  const row = "flex items-center justify-between gap-2";
  const mine = o?.road.filter((r) => !r.rest && r.sameAs === null) ?? [];
  const done = mine.filter((r) => r.learned).length;
  const setup = (
    <section className="grid gap-1.5 border-edge border-y py-3">
      {part === "mix" ? (
        <div className="grid gap-1.5">
          <p>Separate the parts first, and the coach plans around the part you play and can listen to you.</p>
          <Button className="justify-self-start" onClick={attempt(() => ipc.separate(song.id))}>
            Separate the parts
          </Button>
        </div>
      ) : (
        <>
          <div className={row}>
            I play
            <Select<Part>
              label="The part I play"
              className="!w-[132px]"
              value={part}
              disabled={!!running}
              onChange={(coachPart) => useView.setState({ coachPart })}
              options={PARTS.map((p) => ({
                value: p.id as Part,
                label: partName(p.id),
              }))}
            />
          </div>
          <div className={row}>
            That part in the mix
            <Select<Guide>
              label="My part in the mix"
              className="!w-[132px]"
              value={guide}
              disabled={!!running}
              onChange={(coachGuide) => useView.setState({ coachGuide })}
              options={GUIDES}
            />
          </div>
        </>
      )}
      <label className={row}>
        Goal speed
        <TypedValue
          label="Goal speed"
          width={62}
          value={o?.goal ?? 1}
          disabled={!!running}
          format={percent.format}
          parse={(x) => {
            const v = percent.parse(x);
            return v === null ? null : Math.min(2, Math.max(0.4, Math.round(v * 20) / 20));
          }}
          onChange={(v) => v !== o?.goal && setGoal(song.id, part, v)}
        />
      </label>
      {part !== "mix" && (
        <Checkbox
          checked={listen}
          disabled={!!running}
          onChange={(coachListen) => useView.setState({ coachListen })}
        >
          Listen to me and judge each bar
          <span className="block text-dim text-sm">
            {listen
              ? "The microphone is on only while the coach runs, and nothing is saved. Wear headphones, or plug in directly."
              : "Off: you say after each time whether it was clean."}
          </span>
        </Checkbox>
      )}
    </section>
  );
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-3">
      {part === "mix" && setup}
      {q.isPending && (
        <p className="text-dim" role="status">
          Reading your part
        </p>
      )}
      {q.isError && <ErrorNote error={q.error} onRetry={() => q.refetch()} />}
      {!o && part !== "mix" && setup}
      {o && (
        <>
          <section className="grid gap-2">
            <p className="text-md leading-5" data-testid="coach-next">
              {running
                ? `Working on ${bars(a, running.passage[0], running.passage[1])}.`
                : o.next
                  ? plan(a, o.next, o)
                  : "The whole song is clean at your goal. It comes back for a check in a few days."}
            </p>
            {(running || o.next) && (
              <Button big tone={running ? "plain" : "primary"} onClick={toggleCoach}>
                {running ? "Stop the coach" : o.attempts.length ? "Go on" : "Start with the coach"}
              </Button>
            )}
            <p className="text-dim text-sm">
              {done} of {mine.length} passages learned.
              {o.leastSeconds > 0 && ` At least ${howLong(o.leastSeconds)} of clean playing to go.`}
            </p>
          </section>
          {part !== "mix" && setup}
          <Progress o={o} />
          <section className="grid gap-0.5">
            <h3 className="mb-0.5 font-semibold">Passages</h3>
            {mine.map((s) => (
              <button
                key={s.start}
                type="button"
                onClick={attempt(() => startCoach([s.start, s.end]))}
                className="group -mx-1 flex h-7 items-center gap-2 rounded-ctl px-1 text-left hover:bg-hover"
              >
                <Play size={12} className="text-dim group-hover:text-ink" />
                <span className="min-w-0 flex-1 truncate">
                  {bars(a, s.start, s.end).replace(/^b/, "B")}
                  {reason(s.why) && !s.learned && <span className="text-dim">, {reason(s.why)}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-dim text-sm">
                  {s.learned && <Check size={12} />}
                  {s.due
                    ? "check"
                    : s.learned
                      ? "learned"
                      : s.best > 0
                        ? pct(s.best)
                        : s.tries
                          ? "not clean"
                          : "new"}
                </span>
              </button>
            ))}
          </section>
          {o.attempts.length > 0 && !running && (
            <Button tone="quiet" className="justify-self-start" onClick={() => setSure(true)}>
              Start this part from zero
            </Button>
          )}
        </>
      )}
      <Dialog
        open={sure}
        onClose={() => setSure(false)}
        title="Forget the progress on this part?"
        width={400}
        footer={
          <>
            <Button data-focus onClick={() => setSure(false)}>
              Keep it
            </Button>
            <Button
              tone="danger"
              onClick={() => {
                setSure(false);
                forget(song.id, part);
              }}
            >
              Forget progress
            </Button>
          </>
        }
      >
        <p>Every speed the coach has noted for this part of this song is removed. This cannot be undone.</p>
      </Dialog>
    </div>
  );
}
