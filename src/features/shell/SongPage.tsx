// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, ErrorNote, IconButton, Select } from "@/components/ui/core";
import { Fit, Keys, More, Out, Redo, Undo, Wave, ZoomIn, ZoomOut } from "@/components/ui/icons";
import { Menu } from "@/components/ui/menu";
import { importFiles, openSample } from "@/lib/actions";
import { transpose } from "@/lib/grid";
import { useHistory } from "@/lib/history";
import { ipc, type Part } from "@/lib/ipc";
import { attempt, openSong, redo, undo } from "@/lib/song";
import { show, useLive, useSong, useSongs, useView } from "@/lib/state";
import { songMenu } from "../library/Library";
import { Sure } from "../side/Side";
import { PARTS, Stage } from "../stage/Stage";
import { fit, zoom } from "../stage/window";
import { left } from "./StatusStrip";

function Head({ hover }: { hover: string }) {
  const { song, doc, mix } = useSong();
  const { lens, guide, notePart } = useView();
  const { past, future } = useHistory();
  const job = useLive((s) => s.jobs.find((j) => j.songId === song?.id && j.kind === "separate"));
  if (!song || !doc || !mix) return null;
  const a = doc.analysis;
  const seg =
    "inline-flex h-7 items-center gap-1.5 px-2 hover:bg-hover aria-pressed:bg-brass-wash aria-pressed:font-semibold";
  const words = lens === "notes" ? "@max-[830px]:sr-only" : "";
  return (
    // Gives up the least useful things first as it gets narrower, by its own width.
    <div className="@container shrink-0" data-testid="head">
      <div className="flex h-11 items-center gap-2 px-3">
        <div className="min-w-[96px] shrink">
          <h1 className="truncate font-semibold text-md leading-5" title={song.title}>
            {song.title}
          </h1>
          {song.artist && <p className="truncate text-dim text-sm leading-4">{song.artist}</p>}
        </div>
        <Menu
          trigger={
            <button
              type="button"
              aria-label="Song actions"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-ctl hover:bg-hover data-[popup-open]:bg-press"
            >
              <More />
            </button>
          }
          entries={songMenu(song).slice(1)}
        />
        <button
          type="button"
          title="Beat, tempo and key. Click to correct them."
          onClick={() => useView.setState({ sideTab: "song", showSide: true })}
          className={`flex h-7 shrink-0 items-center gap-2 rounded-ctl px-2 hover:bg-hover ${lens === "notes" ? "@max-[1010px]:hidden" : "@max-[790px]:hidden"} ${job ? "@max-[1010px]:hidden" : ""}`}
        >
          {a.bpm > 0 ? (
            <span className="font-mono">{(a.bpm * mix.speed).toFixed(mix.speed === 1 ? 1 : 0)} bpm</span>
          ) : (
            <span className="text-dim">No tempo found</span>
          )}
          {a.key && <span>{transpose(a.key, mix.semitones)}</span>}
          <Sure c={Math.min(a.beatConfidence, a.keyConfidence)} edited={doc.beatsEdited && doc.keyEdited} />
        </button>
        <span className="min-w-2 flex-1" />
        {job && (
          <span className="shrink-0 whitespace-nowrap text-dim" role="status">
            <span className={lens === "notes" ? "@max-[1200px]:sr-only" : "@max-[860px]:sr-only"}>
              {job.progress === null ? "Waiting to separate" : "Separating "}
            </span>
            {job.progress !== null && `${Math.round(job.progress * 100)}%`}
            <span className={lens === "notes" ? "@max-[1100px]:hidden" : "@max-[790px]:hidden"}>
              {job.secondsLeft !== null && `, ${left(job.secondsLeft)}`}
            </span>
            <Button tone="quiet" className="ml-1" onClick={attempt(() => ipc.cancelJob(job.id))}>
              Cancel
            </Button>
          </span>
        )}
        {lens === "notes" && (
          <>
            <span
              className="@max-[830px]:hidden w-8 shrink-0 text-right font-mono"
              title="Note under the pointer"
            >
              {hover}
            </span>
            {song.stems !== "none" && (
              <Select<Part>
                label="Part to read"
                className="!w-28"
                value={notePart}
                onChange={(v) => useView.setState({ notePart: v })}
                options={[
                  { value: "mix", label: "Whole song" },
                  ...PARTS.map((p) => ({ value: p.id as Part, label: p.name })),
                ]}
              />
            )}
            <Button
              aria-pressed={guide}
              className="aria-pressed:!bg-brass-wash"
              title="Marks the notes of the key, and the sung or bass line"
              onClick={() => useView.setState({ guide: !guide })}
            >
              Guide
            </Button>
          </>
        )}
        <div className="flex shrink-0 overflow-hidden rounded-ctl border border-edge-strong bg-well">
          <button
            type="button"
            aria-pressed={lens === "waves"}
            className={seg}
            onClick={() => useView.setState({ lens: "waves" })}
          >
            <Wave size={14} /> <span className={words}>Wave</span>
          </button>
          <button
            type="button"
            aria-pressed={lens === "notes"}
            className={`${seg} border-edge border-l`}
            onClick={() => useView.setState({ lens: "notes" })}
          >
            <Keys size={14} /> <span className={words}>Notes</span>
          </button>
        </div>
        <div className="flex shrink-0">
          <IconButton label="Zoom out" onClick={() => zoom(1 / 1.6)}>
            <ZoomOut />
          </IconButton>
          <IconButton label="Zoom in" onClick={() => zoom(1.6)}>
            <ZoomIn />
          </IconButton>
          <IconButton label="Show the whole song" onClick={fit}>
            <Fit />
          </IconButton>
        </div>
        <div className="flex shrink-0">
          <IconButton
            label={past.length ? `Undo: ${past.at(-1)?.label}` : "Undo"}
            keys="Ctrl Z"
            disabled={!past.length}
            onClick={undo}
          >
            <Undo />
          </IconButton>
          <IconButton
            label={future.length ? `Redo: ${future.at(-1)?.label}` : "Redo"}
            keys="Ctrl Y"
            disabled={!future.length}
            onClick={redo}
          >
            <Redo />
          </IconButton>
        </div>
        <Button className="shrink-0" onClick={() => show("export")}>
          <Out size={14} /> Export
        </Button>
      </div>
    </div>
  );
}

function Welcome() {
  const songs = useSongs().data;
  const jobs = useLive((s) => s.jobs).filter((j) => j.kind === "import");
  const any = songs?.some((s) => !s.trashed);
  if (!songs) return <div className="grille piping-t flex-1" />;
  return (
    <main className="grille piping-t grid min-h-0 flex-1 place-items-center overflow-auto p-6">
      <div className="grid w-full max-w-[460px] gap-5">
        <svg viewBox="0 0 460 130" aria-hidden="true">
          {Array.from({ length: 58 }, (_, i) => {
            const h = 8 + 40 * Math.abs(Math.sin(i * 0.9) * Math.sin(i * 0.23 + 0.6));
            return (
              <rect
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed drawing.
                key={i}
                x={i * 8}
                y={34 - h / 2}
                width="5"
                height={h}
                fill="var(--chalk)"
                opacity={i > 14 && i < 43 ? 0.95 : 0.3}
              />
            );
          })}
          <path
            d="M118 62C118 142 342 142 342 62"
            fill="none"
            stroke="#000"
            strokeOpacity=".5"
            strokeWidth="9"
          />
          <path d="M118 62C118 142 342 142 342 62" fill="none" stroke="var(--cable-0)" strokeWidth="6" />
          {[118, 342].map((x) => (
            <g key={x} transform={`translate(${x} 52)`}>
              <path d="M-1.500 -8h3v8h-3z" fill="#d9d2c2" />
              <path d="M-6 0h12v14l-2.500 5h-7l-2.500-5z" fill="#2b2623" stroke="#6b6156" />
              <path d="M-3.500 4.500h7M-3.500 8h7M-3.500 11.500h7" stroke="#6b6156" />
            </g>
          ))}
        </svg>
        {any ? (
          <p className="text-center text-chalk-dim">Choose a song on the left, or add another.</p>
        ) : (
          <div className="grid gap-1.5 text-center">
            <h1 className="font-semibold text-lg leading-7">Learn a song, hard bars first.</h1>
            <p className="text-chalk-dim">
              Shedloop takes the song apart, finds the bars that will hold you up and coaches you from slow to
              full speed. Drop audio files here, or start with the sample song. Your music stays on this
              computer.
            </p>
          </div>
        )}
        {jobs.length ? (
          <p className="text-center" role="status">
            {jobs[0]?.title === "Sample song" ? "Playing the sample song in" : "Reading your song"}:{" "}
            {Math.round((jobs[0]?.progress ?? 0) * 100)}%
          </p>
        ) : (
          <div className="flex justify-center gap-2 text-ink">
            <Button big tone="primary" onClick={importFiles}>
              Add songs
            </Button>
            <Button big onClick={openSample}>
              Open the sample song
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}

export function SongPage() {
  const { status, error, song, doc, mix, id } = useSong();
  const [hover, setHover] = useState("");
  if (status === "error")
    return (
      <main className="grille piping-t grid flex-1 place-items-center p-6 text-ink">
        <ErrorNote error={error} onRetry={() => id && void openSong(id)} />
      </main>
    );
  if (status === "loading")
    return (
      <main className="grille piping-t grid flex-1 place-items-center">
        <p className="text-chalk-dim">Opening the song</p>
      </main>
    );
  if (!song || !doc || !mix) return <Welcome />;
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Head hover={hover} />
      <Stage song={song} doc={doc} mix={mix} onHover={setHover} />
    </main>
  );
}
