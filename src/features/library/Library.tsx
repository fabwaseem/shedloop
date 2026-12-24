// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import { Button, complain, Dialog, ErrorNote, IconButton, Progress, Select, say } from "@/components/ui/core";
import { Bin, Book, Close, Gear, More, Out, Parts, Pen, Plus, Search, Tuner } from "@/components/ui/icons";
import { ContextMenu, type Entry, Menu } from "@/components/ui/menu";
import { importFiles } from "@/lib/actions";
import { howLong, time } from "@/lib/grid";
import { change } from "@/lib/history";
import { ipc, type Job, type Song } from "@/lib/ipc";
import { attempt, closeSong, openSong, undo } from "@/lib/song";
import { refresh, type Sort, show, useLive, useSong, useSongs, useUi, useView } from "@/lib/state";
import { left, VERB } from "../shell/StatusStrip";

export async function toBin(s: Song) {
  const set = (on: boolean) => async () => {
    await ipc.trashSong(s.id, on);
    if (on && useSong.getState().id === s.id) closeSong();
    refresh("songs");
  };
  await change(`Move "${s.title}" to the bin`, set(true), set(false));
  say(`Moved "${s.title}" to the bin`, { label: "Undo", run: undo });
}

export function songMenu(s: Song): Entry[] {
  const busy = useLive.getState().jobs.some((j) => j.songId === s.id && j.kind === "separate");
  if (s.trashed)
    return [
      {
        label: "Put back",
        run: attempt(async () => {
          await ipc.trashSong(s.id, false);
          refresh("songs");
        }),
      },
      { label: "Delete for good", icon: Bin, danger: true, run: () => useBin.ask?.(s) },
    ];
  return [
    { label: "Open", run: attempt(() => openSong(s.id)) },
    { label: "Rename", icon: Pen, run: () => show("rename", s.id) },
    {
      label: "Export a practice track",
      icon: Out,
      run: attempt(async () => {
        await openSong(s.id);
        show("export");
      }),
    },
    "line",
    s.stems === "none"
      ? { label: "Separate the parts", icon: Parts, disabled: busy, run: attempt(() => ipc.separate(s.id)) }
      : {
          label: "Remove the parts",
          icon: Parts,
          disabled: s.sample,
          run: attempt(async () => {
            await ipc.removeStems(s.id);
            refresh("songs", "info");
            const { reload } = await import("@/lib/song");
            await reload(s.id);
            say(`Removed the parts of "${s.title}". The song itself is still here.`);
          }),
        },
    { label: "Measure beats and chords again", run: attempt(() => ipc.measure(s.id, false)) },
    "line",
    { label: "Move to the bin", icon: Bin, danger: true, run: attempt(() => toBin(s)) },
  ];
}
const useBin: { ask: ((s: Song) => void) | null } = { ask: null };

function Row({ s, job }: { s: Song; job?: Job }) {
  const open = useSong((x) => x.id === s.id);
  const page = useUi((u) => u.page);
  const now = open && page === "song";
  return (
    <ContextMenu entries={() => songMenu(s)}>
      <div className="group relative flex h-[50px] items-center pr-1">
        <button
          type="button"
          aria-current={now ? "true" : undefined}
          onClick={() => (s.trashed ? undefined : openSong(s.id))}
          className="flex h-full min-w-0 flex-1 flex-col justify-center rounded-ctl border border-transparent pr-8 pl-2.5 text-left hover:bg-hover aria-[current]:border-edge aria-[current]:bg-plate"
        >
          <span className={`w-full truncate ${open ? "font-semibold" : ""}`}>{s.title}</span>
          <span className="flex w-full items-center gap-1.5 text-dim text-sm">
            {job ? (
              job.progress === null ? (
                "Waiting to separate"
              ) : (
                <>
                  {VERB[job.kind]} {Math.round(job.progress * 100)}%
                  {job.secondsLeft !== null && `, ${left(job.secondsLeft)}`}
                </>
              )
            ) : (
              <>
                <span className="truncate">{s.artist || "Unknown artist"}</span>
                <span className="ml-auto shrink-0 font-mono text-xs">{time(s.seconds)}</span>
              </>
            )}
          </span>
        </button>
        {s.stems !== "none" && !job && (
          <span
            title="Separated into parts"
            className="pointer-events-none absolute top-[8px] right-2 flex items-end gap-px group-focus-within:opacity-0 group-hover:opacity-0"
          >
            {["voice", "drums", "bass", "other"].map((c, i) => (
              <span
                key={c}
                className="w-[3px] border border-ink/40"
                style={{ height: [9, 12, 7, 10][i], background: `var(--${c})` }}
              />
            ))}
          </span>
        )}
        <Menu
          trigger={
            <button
              type="button"
              aria-label={`Actions for ${s.title}`}
              className="absolute top-1 right-1.5 inline-flex size-6 items-center justify-center rounded-ctl opacity-0 hover:bg-press focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100"
            >
              <More size={14} />
            </button>
          }
          entries={songMenu(s)}
        />
        {job && job.progress !== null && (
          <div className="absolute right-2 bottom-0.5 left-2.5">
            <Progress value={job.progress} label={`${VERB[job.kind]} ${s.title}`} />
          </div>
        )}
      </div>
    </ContextMenu>
  );
}

const SORTS: { value: Sort; label: string }[] = [
  { value: "title", label: "By title" },
  { value: "added", label: "Newest first" },
  { value: "opened", label: "Last opened" },
  { value: "practised", label: "Most practised" },
];

export function Library() {
  const q = useSongs();
  const [find, setFind] = useState("");
  const [doomed, setDoomed] = useState<Song | null>(null);
  useBin.ask = setDoomed;
  const sort = useView((v) => v.sort);
  const bin = useUi((u) => u.bin);
  const page = useUi((u) => u.page);
  const jobs = useLive((s) => s.jobs);
  const all = q.data ?? [];
  const binned = all.filter((s) => s.trashed);
  const rows = useMemo(() => {
    const f = find.trim().toLowerCase();
    const list = (q.data ?? []).filter(
      (s) => !!s.trashed === bin && (!f || `${s.title} ${s.artist} ${s.key}`.toLowerCase().includes(f)),
    );
    const by: Record<Sort, (a: Song, b: Song) => number> = {
      title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }),
      added: (a, b) => b.added - a.added,
      opened: (a, b) => (b.opened ?? 0) - (a.opened ?? 0),
      practised: (a, b) => b.practised - a.practised,
    };
    return list.sort(by[sort]);
  }, [q.data, find, sort, bin]);
  const scroll = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 50,
    overscan: 8,
  });
  const incoming = jobs.filter((j) => j.kind === "import");
  const nav = (p: "practice" | "settings", label: string, icon: React.ReactNode) => (
    <button
      type="button"
      aria-current={page === p ? "page" : undefined}
      onClick={() => useUi.setState({ page: p, drawer: null })}
      className="flex h-8 w-full items-center gap-2 rounded-ctl px-2.5 hover:bg-hover aria-[current]:bg-plate aria-[current]:font-semibold"
    >
      {icon}
      {label}
    </button>
  );
  return (
    <nav aria-label="Songs" className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-1.5 px-2 pt-1 pb-2">
        <Button className="flex-1" onClick={importFiles}>
          <Plus /> Add songs
        </Button>
      </div>
      {all.length > 0 && (
        <div className="grid gap-1.5 px-2 pb-2">
          <div className="relative">
            <Search size={14} className="absolute top-[7px] left-2 text-dim" />
            <input
              id="search"
              className="field !pl-7"
              placeholder={bin ? "Search the bin" : "Search songs"}
              aria-label="Search songs"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && find) {
                  e.stopPropagation();
                  setFind("");
                }
                if (e.key === "Enter" && rows[0] && !bin) openSong(rows[0].id).catch(complain);
              }}
            />
            {find && (
              <button
                type="button"
                aria-label="Clear search"
                className="absolute top-1 right-1 inline-flex size-5 items-center justify-center rounded-ctl hover:bg-press"
                onClick={() => setFind("")}
              >
                <Close size={12} />
              </button>
            )}
          </div>
          {bin ? (
            <Button tone="quiet" onClick={() => useUi.setState({ bin: false })}>
              Leave the bin
            </Button>
          ) : (
            all.length > 3 && (
              <Select
                label="Order"
                value={sort}
                onChange={(s) => useView.setState({ sort: s })}
                options={SORTS}
              />
            )
          )}
        </div>
      )}
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto pl-2">
        {incoming.map((j) => (
          <div key={j.id} className="flex h-[50px] flex-col justify-center gap-1 pr-3 pl-2.5">
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate">{j.title}</span>
              <IconButton
                label={`Cancel reading ${j.title}`}
                onClick={attempt(() => ipc.cancelJob(j.id))}
                className="!size-5"
              >
                <Close size={12} />
              </IconButton>
            </div>
            <Progress value={j.progress} label={`Reading ${j.title}`} />
          </div>
        ))}
        {q.isPending && <p className="p-3 text-dim">Opening your songs</p>}
        {q.isError && (
          <div className="pr-2">
            <ErrorNote error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.data && !rows.length && !incoming.length && (
          <div className="grid gap-2 py-2 pr-4 pl-2.5 text-dim">
            {find ? (
              <p className="[overflow-wrap:anywhere]">
                No {bin ? "binned " : ""}song matches "{find}".
              </p>
            ) : bin ? (
              <p>The bin is empty.</p>
            ) : (
              <p>No songs yet. The ones you add show up here.</p>
            )}
          </div>
        )}
        <div className="relative" style={{ height: v.getTotalSize() }}>
          {v.getVirtualItems().map((i) => {
            const s = rows[i.index] as Song;
            return (
              <div
                key={s.id}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${i.start}px)` }}
              >
                <Row s={s} job={jobs.find((j) => j.songId === s.id && j.kind !== "export")} />
              </div>
            );
          })}
        </div>
      </div>
      <div className="grid gap-0.5 border-edge border-t p-2">
        {nav("practice", "Practice", <Book />)}
        <button
          type="button"
          onClick={() => show("tuner")}
          className="flex h-8 w-full items-center gap-2 rounded-ctl px-2.5 hover:bg-hover"
        >
          <Tuner /> Tuner
        </button>
        {(binned.length > 0 || bin) && (
          <button
            type="button"
            aria-pressed={bin}
            onClick={() => useUi.setState({ bin: !bin })}
            className="flex h-8 w-full items-center gap-2 rounded-ctl px-2.5 hover:bg-hover aria-pressed:bg-plate aria-pressed:font-semibold"
          >
            <Bin /> Bin <span className="ml-auto font-mono text-dim text-sm">{binned.length}</span>
          </button>
        )}
        {nav("settings", "Settings", <Gear />)}
      </div>
      <Dialog
        open={!!doomed}
        onClose={() => setDoomed(null)}
        title={`Delete "${doomed?.title}" for good?`}
        description={
          doomed
            ? `This removes its loops, notes, takes and separated parts from this computer. Your original file is not touched. ${doomed.practised > 60 ? `The ${howLong(doomed.practised)} you practised it stay in your history.` : ""}`
            : ""
        }
        footer={
          <>
            <Button onClick={() => setDoomed(null)} data-focus>
              Keep it
            </Button>
            <Button
              tone="danger"
              onClick={attempt(async () => {
                if (doomed) await ipc.deleteSong(doomed.id);
                setDoomed(null);
                refresh("songs", "info");
              })}
            >
              Delete for good
            </Button>
          </>
        }
      />
    </nav>
  );
}
