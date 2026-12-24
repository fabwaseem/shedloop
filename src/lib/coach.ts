// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The practice coach as the window sees it: what it plans, says and is doing now. */
import { useQuery } from "@tanstack/react-query";
import { complain, say } from "@/components/ui/core";
import { barBeat } from "./grid";
import {
  type Analysis,
  type CoachOverview,
  type CoachStep,
  type CoachView,
  type Doc,
  ipc,
  type Part,
  type Song,
} from "./ipc";
import { attempt, endTake, saved } from "./song";
import { client, now, useLive, useSong, useView } from "./state";

/** The part being learned. A song that is still one recording only has "mix". */
export const partFor = (song: Song | null, chosen: Part): Part =>
  song?.stems === "none" ? "mix" : chosen === "mix" ? "other" : chosen;

export function useCoach(song: Song, doc: Doc) {
  const part = partFor(
    song,
    useView((v) => v.coachPart),
  );
  const a = doc.analysis;
  // Passages follow the bars and the sections, so a change there asks again.
  const shape = [a.beats.length, a.beats[0], a.beats.at(-1), a.firstDown, a.beatsPerBar, song.stems].join(
    " ",
  );
  const cuts = doc.sections.map((s) => s.start).join(" ");
  const q = useQuery({
    queryKey: ["coach", song.id, part, shape, cuts],
    queryFn: async () => {
      await saved();
      return ipc.coach(song.id, part);
    },
    placeholderData: (old, before) =>
      before?.queryKey[1] === song.id && before.queryKey[2] === part ? old : undefined,
  });
  return { part, q };
}
const again = () => client.invalidateQueries({ queryKey: ["coach"] });

export async function startCoach(range: [number, number] | null = null) {
  const { song } = useSong.getState();
  if (!song) return;
  const v = useView.getState();
  endTake();
  useSong.setState({ loopId: null });
  const part = partFor(song, v.coachPart);
  await ipc.startCoach({
    id: song.id,
    part,
    guide: v.coachGuide,
    listen: v.coachListen && part !== "mix",
    range,
  });
}
export const toggleCoach = attempt(async () => {
  if (useLive.getState().coach) return ipc.stopCoach();
  useView.setState({ sideTab: "coach", showSide: true });
  await startCoach();
});
/** "Clean": also the way on when the coach waits. */
export const markClean = attempt(async () => {
  const c = useLive.getState().coach;
  if (!c) return say("Start the coach first. Then mark each time through as clean or not.");
  await (c.phase === "between" || c.phase === "demo" ? ipc.nextCoach() : ipc.markCoach(true));
});
export const markAgain = attempt(async () => {
  if (!useLive.getState().coach)
    return say("Start the coach first. Then mark each time through as clean or not.");
  await ipc.markCoach(false);
});
export function onCoach(view: CoachView | null) {
  const was = useLive.getState().coach;
  useLive.setState({ coach: view, coachLevel: view ? useLive.getState().coachLevel : 0 });
  if (was?.last?.id !== view?.last?.id || was?.last?.clean !== view?.last?.clean || !view) again();
}
export const setGoal = (id: string, part: Part, goal: number) =>
  attempt(async () => {
    await ipc.setCoachGoal(id, part, goal);
    await again();
  })();
export const forget = (id: string, part: Part) => ipc.clearCoach(id, part).then(again).catch(complain);

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** "bars 9 to 12" */
export function bars(a: Analysis, start: number, end: number): string {
  const n = (t: number) => Number(barBeat(a, t).split(".")[0]) || 1;
  const [x, y] = [n(start + 0.05), n(end - 0.1)];
  return x === y ? `bar ${x}` : `bars ${x} to ${y}`;
}
export const barNumber = (a: Analysis, t: number) => Number(barBeat(a, t + 0.05).split(".")[0]) || 1;

const REASON: Record<string, string> = {
  fast: "many notes",
  changes: "many note changes",
  offbeat: "rhythm off the beat",
  leaps: "big jumps",
};
export const reason = (why: string | null) => (why ? (REASON[why] ?? null) : null);

/** The places that will probably take the longest. */
export function hardest(o: CoachOverview): Set<number> {
  const own = o.road.filter((r) => !r.rest && r.sameAs === null);
  const mean = own.reduce((s, r) => s + r.load, 0) / Math.max(1, own.length);
  return new Set(
    own
      .filter((r) => r.load > mean * 1.08)
      .sort((a, b) => b.load - a.load)
      .slice(0, 3)
      .map((r) => r.start),
  );
}

/** What happens next, and why. */
export function plan(a: Analysis, s: CoachStep, o: CoachOverview): string {
  const where = bars(a, s.start, s.end);
  const p = o.road.find((r) => Math.abs(r.start - s.start) < 0.06 && Math.abs(r.end - s.end) < 0.06);
  const speed = pct(s.speed);
  switch (s.kind) {
    case "review":
      return `Check that ${where} still sit at ${speed}.`;
    case "join":
      return `Play ${where} in one go, from ${speed}.`;
    case "whole":
      return `Play the whole song, from ${speed}.`;
    default: {
      if (p && p.tries > 0) return `Go on with ${where} at ${speed}.`;
      const why = reason(p?.why ?? null);
      return `Start ${where} at ${speed}.${why ? ` Likely the hardest place left: ${why}.` : ""}`;
    }
  }
}

/** One sentence about the last time through. */
export function verdict(a: Analysis, v: CoachView): string {
  const slipped = v.last?.bars.filter((b) => b.score < 0.55) ?? [];
  const which =
    slipped.length === 1
      ? `Bar ${barNumber(a, slipped[0]?.start ?? 0)} slipped.`
      : slipped.length > 1
        ? `${slipped.length} bars slipped.`
        : "";
  switch (v.verdict) {
    case "faster":
      return `Clean. Up to ${pct(v.speed)}.`;
    case "sure":
      return "Clean. Once more to be sure.";
    case "learned":
      return v.kind === "review" ? "Still there." : `Learned at ${pct(v.goal)}.`;
    case "again":
      return `${which} Same speed again.`.trim();
    case "slower":
      return `${which} Down to ${pct(v.speed)} for now.`.trim();
    case "focus":
      return `Bar ${barNumber(a, v.start)} went wrong twice. Just that place now.`;
    case "back":
      return "That place is right. Back to the whole passage.";
    default:
      return "";
  }
}
/** Early or late over the whole time through, when it is more than a feeling. */
export function timing(a: Analysis, v: CoachView): string | null {
  const all = v.last?.bars.flatMap((b) => (b.lateMs === null ? [] : [b.lateMs])) ?? [];
  if (all.length < 2) return null;
  const spread = all.map((x, i) => [i, x] as const).filter(([, x]) => Math.abs(x) >= 30);
  const [i, x] = spread.sort((p, q) => Math.abs(q[1]) - Math.abs(p[1]))[0] ?? [];
  if (i === undefined || x === undefined) return null;
  const b = v.last?.bars.filter((h) => h.lateMs !== null)[i];
  return `Bar ${barNumber(a, b?.start ?? 0)} came ${Math.abs(Math.round(x))} ms ${x > 0 ? "late" : "early"}.`;
}
export const inside = (s: { start: number; end: number }) => now() >= s.start - 0.02 && now() < s.end - 0.02;

/** How close the song is to full speed after each day of practice, 0 to 1. */
export function progress(o: CoachOverview): { day: string; share: number }[] {
  const mine = o.road.map((r, i) => ({ r, i })).filter(({ r }) => !r.rest && r.sameAs === null);
  if (!mine.length || !o.attempts.length) return [];
  const best = new Map<number, number>();
  const days = new Map<string, number>();
  for (const x of o.attempts) {
    if (x.clean)
      for (const { i } of mine)
        if (
          o.road.some(
            (q, j) => (j === i || q.sameAs === i) && x.start <= q.start + 0.06 && x.end >= q.end - 0.06,
          )
        )
          best.set(i, Math.max(best.get(i) ?? 0, Math.min(1, x.speed / o.goal)));
    const share = [...best.values()].reduce((s, v) => s + v, 0) / mine.length;
    const d = new Date(x.at);
    days.set(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      share,
    );
  }
  return [...days].map(([day, share]) => ({ day, share }));
}
