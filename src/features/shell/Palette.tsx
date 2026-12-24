// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useMemo, useRef, useState } from "react";
import { complain, Dialog, Keys } from "@/components/ui/core";
import { ACTIONS } from "@/lib/actions";
import { time } from "@/lib/grid";
import { openSong, playLoop, seek } from "@/lib/song";
import { show, useSong, useSongs, useUi } from "@/lib/state";

interface Item {
  id: string;
  label: string;
  hint: string;
  keys?: string;
  run: () => void;
}
/** Every typed word has to appear; a match at the start of the label comes first. */
export function rank<T extends { label: string; hint: string }>(items: T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const score = (i: T) => {
    const l = i.label.toLowerCase();
    const all = `${l} ${i.hint.toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) return -1;
    return (l.startsWith(words[0] as string) ? 2 : 0) + (words.every((w) => l.includes(w)) ? 1 : 0);
  };
  return items
    .map((i, n) => ({ i, n, s: score(i) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.n - b.n)
    .map((x) => x.i);
}

export function Palette() {
  const open = useUi((s) => s.dialog === "palette");
  return (
    <Dialog open={open} onClose={() => show(null)} title="Find a song or command" width={560}>
      {open && <Search />}
    </Dialog>
  );
}
function Search() {
  const songs = useSongs().data;
  const doc = useSong((s) => s.doc);
  const ready = useSong((s) => s.status === "ready");
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const items = useMemo<Item[]>(
    () => [
      ...(doc?.loops ?? []).map((l) => ({
        id: l.id,
        label: l.name,
        hint: "Loop in this song",
        run: () => playLoop(l.id),
      })),
      ...(doc?.sections ?? []).map((s) => ({
        id: s.id,
        label: s.name,
        hint: `Section at ${time(s.start)}`,
        run: () => seek(s.start),
      })),
      ...(songs ?? [])
        .filter((s) => !s.trashed)
        .map((s) => ({
          id: s.id,
          label: s.title,
          hint: s.artist || "Song",
          run: () => void openSong(s.id).catch(complain),
        })),
      ...ACTIONS.filter((a) => a.id !== "palette" && (ready || !a.song)).map((a) => ({
        id: a.id,
        label: a.label,
        hint: a.group,
        keys: a.keys,
        run: a.run,
      })),
    ],
    [songs, doc, ready],
  );
  const found = useMemo(() => rank(items, q).slice(0, 60), [items, q]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const choose = (i?: Item) => {
    if (!i) return;
    show(null);
    // After the dialog is gone, so a command can open its own.
    setTimeout(i.run);
  };
  return (
    <>
      <input
        data-focus
        className="field"
        role="combobox"
        aria-expanded="true"
        aria-controls="found"
        aria-activedescendant={found[at] ? `f-${found[at].id}` : undefined}
        aria-label="Search"
        placeholder="Type a song, a loop or what you want to do"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (d) {
            e.preventDefault();
            setAt((a) => (a + d + found.length) % Math.max(1, found.length));
          } else if (e.key === "Enter") choose(found[at]);
        }}
      />
      <div ref={list} id="found" role="listbox" data-stay className="mt-2 h-[340px] overflow-y-auto">
        {found.map((i, n) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the search field handles the keys for the whole list.
          <div
            key={i.id}
            id={`f-${i.id}`}
            role="option"
            aria-selected={n === at}
            tabIndex={-1}
            onPointerMove={() => n !== at && setAt(n)}
            onClick={() => choose(i)}
            className="flex h-8 items-center gap-2 rounded-ctl px-2 aria-selected:bg-brass-wash"
          >
            <span className="truncate">{i.label}</span>
            <span className="min-w-0 flex-1 truncate text-dim text-sm">{i.hint}</span>
            {i.keys && <Keys of={i.keys} />}
          </div>
        ))}
        {!found.length && <p className="p-2 text-dim [overflow-wrap:anywhere]">Nothing matches "{q}".</p>}
      </div>
    </>
  );
}
