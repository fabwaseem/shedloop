// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Working through a practice plan. Only time spent playing counts. */
import { create } from "zustand";
import { complain, say } from "@/components/ui/core";
import type { Plan, PlanItem } from "./ipc";
import { openSong, playLoop, setMix } from "./song";
import { heard, useSong } from "./state";

interface Session {
  plan: Plan | null;
  index: number;
  /** Seconds played on this step. */
  played: number;
}
export const useSession = create<Session>(() => ({ plan: null, index: 0, played: 0 }));

async function go(plan: Plan, index: number) {
  const item = plan.items[index] as PlanItem;
  useSession.setState({ plan, index, played: 0 });
  await openSong(item.songId);
  const s = useSong.getState();
  if (s.id !== item.songId || s.status !== "ready") return;
  const loop = item.loopId && s.doc?.loops.some((l) => l.id === item.loopId) ? item.loopId : null;
  playLoop(loop);
  setMix({ speed: item.speed });
}
export function startPlan(plan: Plan) {
  if (plan.items.length) go(plan, 0).catch(complain);
}
export function planStep(by: number) {
  const { plan, index } = useSession.getState();
  if (!plan) return;
  if (index + by >= plan.items.length) {
    useSession.setState({ plan: null });
    say(`Finished "${plan.name}". Well played.`);
  } else go(plan, Math.max(0, index + by)).catch(complain);
}
export const endPlan = () => useSession.setState({ plan: null });

let last = 0;
/** Called with every report from the player. */
export function countPractice() {
  const s = useSession.getState();
  const t = performance.now();
  const dt = (t - last) / 1000;
  last = t;
  const item = s.plan?.items[s.index];
  if (!item || !heard.playing || heard.countingIn || dt > 0.3 || useSong.getState().id !== item.songId)
    return;
  const goal = item.minutes * 60;
  if (s.played < goal && s.played + dt >= goal)
    say("Time for the next step of your plan.", { label: "Next", run: () => planStep(1) });
  useSession.setState({ played: s.played + dt });
}
