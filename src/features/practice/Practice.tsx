// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button, complain, Dialog, ErrorNote, IconButton, Select, say } from "@/components/ui/core";
import { Close, Down, Play, Plus } from "@/components/ui/icons";
import { percent, TypedValue } from "@/components/ui/panel";
import { startCoach } from "@/lib/coach";
import { howLong } from "@/lib/grid";
import { change } from "@/lib/history";
import { type Practice as Entry, ipc, type Plan, type PlanItem } from "@/lib/ipc";
import { endPlan, planStep, startPlan, useSession } from "@/lib/plan";
import { attempt, openSong, playLoop, uid, undo } from "@/lib/song";
import { client, useLive, usePlans, useSong, useSongs, useView } from "@/lib/state";

import { partName } from "../coach/Coach";

async function save(label: string, next: Plan[]) {
  const before = client.getQueryData<Plan[]>(["plans"]) ?? [];
  const put = (p: Plan[]) => async () => {
    client.setQueryData(["plans"], p);
    try {
      await ipc.savePlans(p);
    } catch (e) {
      client.setQueryData(["plans"], before);
      throw e;
    }
  };
  await change(label, put(next), put(before));
}

function Item({ plan, i, all }: { plan: Plan; i: number; all: Plan[] }) {
  const it = plan.items[i] as PlanItem;
  const songs = (useSongs().data ?? []).filter((s) => !s.trashed || s.id === it.songId);
  const song = songs.find((s) => s.id === it.songId);
  const full = useQuery({
    queryKey: ["loops", it.songId],
    queryFn: () => ipc.song(it.songId),
    enabled: !!song,
    staleTime: 0,
  });
  const loops = full.data?.doc.loops ?? [];
  const put = (label: string, items: PlanItem[]) =>
    save(
      label,
      all.map((p) => (p.id === plan.id ? { ...p, items } : p)),
    ).catch(complain);
  const patch = (p: Partial<PlanItem>) =>
    put(
      "Change plan step",
      plan.items.map((x) => (x.id === it.id ? { ...x, ...p } : x)),
    );
  const move = (by: number) => {
    const items = plan.items.filter((x) => x.id !== it.id);
    items.splice(i + by, 0, it);
    put("Reorder plan", items);
  };
  const now = useSession((s) => s.plan?.id === plan.id && s.index === i);
  return (
    <tr className={`border-edge border-t ${now ? "bg-brass-wash" : ""}`}>
      <td className="w-8 py-1 text-center font-mono text-dim">{i + 1}</td>
      <td className="py-1 pr-2">
        <Select
          label="Song"
          value={it.songId}
          onChange={(songId) => patch({ songId, loopId: null })}
          options={[
            ...(song ? [] : [{ value: it.songId, label: "Deleted song", disabled: true }]),
            ...songs.map((s) => ({ value: s.id, label: s.title })),
          ]}
        />
      </td>
      <td className="py-1 pr-2">
        <Select
          label="Loop"
          value={it.loopId && loops.some((l) => l.id === it.loopId) ? it.loopId : "all"}
          onChange={(v) => patch({ loopId: v === "all" ? null : v })}
          options={[
            { value: "all", label: "Whole song" },
            ...loops.map((l) => ({ value: l.id, label: l.name })),
          ]}
        />
      </td>
      <td className="w-16 py-1 text-center">
        <TypedValue
          label="Minutes"
          width={58}
          value={it.minutes}
          format={(v) => `${v} min`}
          parse={(x) => {
            const v = Number.parseFloat(x.replace(",", "."));
            return Number.isFinite(v) ? Math.min(240, Math.max(0.5, v)) : null;
          }}
          onChange={(minutes) => minutes !== it.minutes && patch({ minutes })}
        />
      </td>
      <td className="w-16 py-1 text-center">
        <TypedValue
          label="Speed"
          width={58}
          value={it.speed}
          {...percent}
          onChange={(v) => {
            const speed = Math.min(2, Math.max(0.25, v));
            if (speed !== it.speed) patch({ speed });
          }}
        />
      </td>
      <td className="w-[84px] whitespace-nowrap py-1 text-right">
        <IconButton label="Move up" className="!size-6" disabled={!i} onClick={() => move(-1)}>
          <Down size={14} className="rotate-180" />
        </IconButton>
        <IconButton
          label="Move down"
          className="!size-6"
          disabled={i === plan.items.length - 1}
          onClick={() => move(1)}
        >
          <Down size={14} />
        </IconButton>
        <IconButton
          label="Remove step"
          className="!size-6"
          onClick={() =>
            put(
              "Remove plan step",
              plan.items.filter((x) => x.id !== it.id),
            ).then(() => say("Removed the step", { label: "Undo", run: undo }))
          }
        >
          <Close size={12} />
        </IconButton>
      </td>
    </tr>
  );
}

function PlanSheet({ plan, all }: { plan: Plan; all: Plan[] }) {
  const songs = (useSongs().data ?? []).filter((s) => !s.trashed);
  const open = useSong();
  const total = plan.items.reduce((n, i) => n + i.minutes, 0);
  const add = () => {
    const loop = open.doc?.loops.find((l) => l.id === (open.loopId ?? open.picked));
    const songId = open.id ?? songs[0]?.id;
    if (!songId) return say("Add a song first, then build the plan around it.");
    const item: PlanItem = { id: uid(), songId, loopId: loop?.id ?? null, minutes: 5, speed: 0.75, note: "" };
    save(
      "Add plan step",
      all.map((p) => (p.id === plan.id ? { ...p, items: [...p.items, item] } : p)),
    ).catch(complain);
  };
  return (
    <section className="rounded-float border border-edge bg-plate">
      <div className="flex items-center gap-2 px-3 py-2">
        <input
          key={plan.name}
          aria-label="Plan name"
          defaultValue={plan.name}
          maxLength={200}
          className="field !border-transparent !bg-transparent !px-1 min-w-0 flex-1 font-semibold text-md hover:!border-edge-strong focus:!bg-well"
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== plan.name)
              save(
                "Rename plan",
                all.map((p) => (p.id === plan.id ? { ...p, name } : p)),
              ).catch(complain);
            else e.target.value = plan.name;
          }}
        />
        <span className="shrink-0 text-dim">{total ? `${total} min` : ""}</span>
        <Button tone="primary" disabled={!plan.items.length} onClick={() => startPlan(plan)}>
          <Play size={12} /> Start
        </Button>
        <IconButton
          label="Delete plan"
          onClick={attempt(async () => {
            await save(
              `Delete "${plan.name}"`,
              all.filter((p) => p.id !== plan.id),
            );
            say(`Deleted "${plan.name}"`, { label: "Undo", run: undo });
          })}
        >
          <Close size={14} />
        </IconButton>
      </div>
      {plan.items.length > 0 && (
        <table className="w-full table-fixed">
          <thead>
            <tr className="text-left text-dim text-sm">
              <th className="w-8" aria-label="Step" />
              <th className="pb-1 pl-2 font-normal">Song</th>
              <th className="pb-1 pl-2 font-normal">Loop</th>
              <th className="w-16 pb-1 text-center font-normal">Time</th>
              <th className="w-16 pb-1 text-center font-normal">Speed</th>
              <th className="w-[84px]" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {plan.items.map((x, i) => (
              <Item key={x.id} plan={plan} i={i} all={all} />
            ))}
          </tbody>
        </table>
      )}
      <div className="border-edge border-t px-2 py-1.5">
        <Button tone="quiet" onClick={add}>
          <Plus size={14} /> Add a step
        </Button>
      </div>
    </section>
  );
}

export const dayOf = (t: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
/** Seconds practised on each of the last days, oldest first. */
export function perDay(list: Pick<Entry, "started" | "seconds">[], days: number, today = Date.now()) {
  const d = new Date(today);
  return Array.from({ length: days }, (_, i) => {
    // By calendar date, so a clock change does not lose a day.
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (days - 1 - i)).getTime();
    return { day, seconds: list.filter((p) => dayOf(p.started) === day).reduce((n, p) => n + p.seconds, 0) };
  });
}
const DAY = 86_400_000;

function History() {
  const playing = useLive((s) => s.playing);
  const q = useQuery({
    queryKey: ["history", playing],
    queryFn: () => ipc.history(0),
    staleTime: 0,
    placeholderData: (o) => o,
  });
  const [clear, setClear] = useState(false);
  const songs = useSongs().data ?? [];
  const list = q.data ?? [];
  const days = useMemo(() => perDay(list, 28), [list]);
  const top = Math.max(600, ...days.map((d) => d.seconds));
  const sum = (from: number) => list.filter((p) => p.started >= from).reduce((n, p) => n + p.seconds, 0);
  const groups = useMemo(() => {
    const m = new Map<number, Entry[]>();
    for (const p of list.slice(0, 400)) m.set(dayOf(p.started), [...(m.get(dayOf(p.started)) ?? []), p]);
    return [...m];
  }, [list]);
  if (q.isError) return <ErrorNote error={q.error} onRetry={() => q.refetch()} />;
  if (!list.length)
    return (
      <p className="text-dim">
        {q.isPending
          ? "Opening your history"
          : "Nothing yet. Shedloop writes down what you played, how fast and for how long, on this computer only. Play anything for a few seconds and it shows up here."}
      </p>
    );
  return (
    <div className="grid gap-4">
      <div className="flex gap-6">
        {[
          ["Today", sum(dayOf(Date.now()))],
          ["Last 7 days", sum(dayOf(Date.now() - 6 * DAY))],
          ["Last 28 days", sum(days[0]?.day ?? 0)],
        ].map(([l, v]) => (
          <div key={l}>
            <div className="text-dim text-sm">{l}</div>
            <div className="font-medium text-md tabular-nums">{v ? howLong(v as number) : "0 min"}</div>
          </div>
        ))}
      </div>
      {/* One day alone makes no picture. */}
      <div hidden={days.filter((d) => d.seconds).length < 2}>
        <div
          className="flex h-24 items-end gap-[3px] border-edge-strong border-b"
          role="img"
          aria-label="Practice on each of the last 28 days"
        >
          {days.map((d) => (
            <div
              key={d.day}
              title={`${new Date(d.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}: ${d.seconds ? howLong(d.seconds) : "none"}`}
              className="flex h-full flex-1 items-end hover:bg-hover"
            >
              <div
                className="w-full bg-brass"
                style={{ height: d.seconds ? `max(2px, ${(d.seconds / top) * 100}%)` : 0 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-dim text-sm">
          <span>
            {new Date(days[0]?.day ?? 0).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
          </span>
          <span>Today</span>
        </div>
      </div>
      {groups.map(([day, g]) => (
        <section key={day}>
          <h3 className="flex justify-between border-edge border-b pb-1 font-semibold">
            {day === dayOf(Date.now())
              ? "Today"
              : new Date(day).toLocaleDateString(undefined, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })}
            <span className="font-normal text-dim tabular-nums">
              {howLong(g.reduce((n, p) => n + p.seconds, 0))}
            </span>
          </h3>
          {g.map((p) => {
            const there = songs.some((s) => s.id === p.songId && !s.trashed);
            return (
              <button
                key={p.started}
                type="button"
                disabled={!there}
                title={there ? "Open it again" : "This song is no longer in your library"}
                onClick={attempt(async () => {
                  await openSong(p.songId);
                  if (p.loopId && useSong.getState().doc?.loops.some((l) => l.id === p.loopId))
                    playLoop(p.loopId);
                })}
                className="grid w-full grid-cols-[1fr_auto_64px] items-center gap-3 rounded-ctl px-1 py-1 text-left enabled:hover:bg-hover disabled:text-dim"
              >
                <span className="min-w-0 truncate">
                  {p.title}
                  {p.loopName && <span className="text-dim">, {p.loopName}</span>}
                </span>
                <span className="font-mono text-dim text-sm">
                  {percent.format(p.speedFrom)}
                  {Math.abs(p.speedTo - p.speedFrom) > 0.004 && ` to ${percent.format(p.speedTo)}`}
                  {p.passes > 0 && `, ${p.passes}×`}
                </span>
                <span className="text-right text-sm tabular-nums">{howLong(p.seconds)}</span>
              </button>
            );
          })}
        </section>
      ))}
      <Button tone="quiet" className="justify-self-start" onClick={() => setClear(true)}>
        Clear history
      </Button>
      <Dialog
        open={clear}
        onClose={() => setClear(false)}
        title="Clear your practice history?"
        description="Removes every entry on this page. Songs, loops and plans stay. This cannot be undone."
        footer={
          <>
            <Button data-focus onClick={() => setClear(false)}>
              Keep it
            </Button>
            <Button
              tone="danger"
              onClick={attempt(async () => {
                await ipc.clearHistory();
                await q.refetch();
                client.invalidateQueries({ queryKey: ["songs"] });
                setClear(false);
              })}
            >
              Clear history
            </Button>
          </>
        }
      />
    </div>
  );
}

/** Songs in progress with the coach: what to check today, and how far each one is. */
function InProgress() {
  const q = useQuery({ queryKey: ["coach", "learning"], queryFn: ipc.learning, staleTime: 0 });
  if (q.isError) return <ErrorNote error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return null;
  const due = q.data.reduce((n, l) => n + l.due, 0);
  return (
    <section className="grid gap-2" data-testid="learning">
      <h1 className="font-semibold text-lg">Songs in progress</h1>
      <p className="text-dim">
        {due
          ? `${due === 1 ? "One passage is" : `${due} passages are`} due for a check today. The gap grows each time it is still there.`
          : "Nothing to check today. Go on where you stopped."}
      </p>
      <ul>
        {q.data.map((l) => {
          const done = l.passages > 0 && l.learned === l.passages && !l.due;
          return (
            <li
              key={l.songId + l.part}
              className="grid grid-cols-[minmax(0,1fr)_120px_92px] items-center gap-3 border-edge border-t py-2"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{l.title}</div>
                <div className="truncate text-dim text-sm">
                  {partName(l.part)}, goal {percent.format(l.goal)}
                  {l.due > 0 && `, ${l.due} to check`}
                </div>
              </div>
              <div>
                <div className="h-1.5 rounded-full bg-well outline outline-edge" aria-hidden="true">
                  <div
                    data-ink
                    className="h-full rounded-full bg-brass"
                    style={{ width: `${(l.learned / Math.max(1, l.passages)) * 100}%` }}
                  />
                </div>
                <div className="mt-1 text-dim text-sm">
                  {l.learned} of {l.passages} learned
                </div>
              </div>
              {done ? (
                <span className="text-center text-dim">Learned</span>
              ) : (
                <Button
                  aria-label={`${l.due ? "Check" : "Go on"}: ${l.title}, ${partName(l.part)}`}
                  onClick={attempt(async () => {
                    await openSong(l.songId);
                    useView.setState({
                      coachPart: l.part === "mix" ? "other" : l.part,
                      sideTab: "coach",
                      showSide: true,
                    });
                    await startCoach();
                  })}
                >
                  <Play size={12} /> {l.due ? "Check" : "Go on"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function PracticePage() {
  const q = usePlans();
  const plans = q.data ?? [];
  const add = attempt(() =>
    save("New plan", [
      ...plans,
      { id: uid(), name: plans.length ? `Plan ${plans.length + 1}` : "Daily practice", items: [] },
    ]),
  );
  return (
    <main className="min-h-0 flex-1 overflow-y-auto border-edge border-t bg-tolex px-6 py-5">
      <div className="mx-auto grid max-w-[1240px] gap-8 min-[1080px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-3">
          <InProgress />
          <div className="mt-2 flex items-center justify-between">
            <h1 className="font-semibold text-lg">Practice plans</h1>
            <Button onClick={add}>
              <Plus size={14} /> New plan
            </Button>
          </div>
          {q.isError && <ErrorNote error={q.error} onRetry={() => q.refetch()} />}
          {plans.map((p) => (
            <PlanSheet key={p.id} plan={p} all={plans} />
          ))}
          {q.data && !plans.length && (
            <div className="grid justify-items-start gap-3 text-dim">
              <p>
                A plan is a list of loops with a speed and a time for each. Start it, and Shedloop opens each
                one, sets the speed and tells you when to move on. Only time spent playing counts.
              </p>
              <Button onClick={add}>Make a daily plan</Button>
            </div>
          )}
        </div>
        <div className="grid content-start gap-3">
          <h1 className="font-semibold text-lg leading-7">What you practised</h1>
          <History />
        </div>
      </div>
    </main>
  );
}

/** Shown over the controls while a plan runs. */
export function PlanBar() {
  const { plan, index, played } = useSession();
  const songs = useSongs().data;
  if (!plan) return null;
  const it = plan.items[index] as PlanItem;
  const goal = it.minutes * 60;
  const over = played >= goal;
  const rest = Math.ceil(Math.abs(goal - played));
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 border-edge border-b bg-plate px-3" role="status">
      <span className="font-semibold">{plan.name}</span>
      <span className="text-dim">
        Step {index + 1} of {plan.items.length}
      </span>
      <span className="min-w-0 truncate">
        {songs?.find((s) => s.id === it.songId)?.title ?? "Deleted song"}
      </span>
      <span className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-edge">
        <span
          className="block h-full origin-left bg-brass"
          style={{ transform: `scaleX(${Math.min(1, played / goal)})` }}
        />
      </span>
      <span className="font-mono">
        {over ? "Done" : `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, "0")} left`}
      </span>
      <Button disabled={!index} onClick={() => planStep(-1)}>
        Back
      </Button>
      <Button tone={over ? "primary" : "plain"} onClick={() => planStep(1)}>
        {index === plan.items.length - 1 ? "Finish" : "Next"}
      </Button>
      <IconButton label="Stop the plan" onClick={endPlan}>
        <Close size={14} />
      </IconButton>
    </div>
  );
}
