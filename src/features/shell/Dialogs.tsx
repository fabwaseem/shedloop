// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Checkbox, complain, Dialog, ErrorNote, Keys, Labelled, Select } from "@/components/ui/core";
import { percent, TypedValue, whole } from "@/components/ui/panel";
import { ACTIONS, type Action } from "@/lib/actions";
import { sectionEnd, time } from "@/lib/grid";
import { type Doc, type Format, ipc, type Mix, type Song } from "@/lib/ipc";
import { windows } from "@/lib/os";
import { reload } from "@/lib/song";
import { activeLoop, refresh, show, silentChannel, songs, useSong, useUi } from "@/lib/state";
import { PARTS } from "../stage/Stage";

export function Shortcuts() {
  const open = useUi((s) => s.dialog === "shortcuts");
  const groups = [...new Set(ACTIONS.map((a) => a.group))];
  const list = (g: Action["group"]) => ACTIONS.filter((a) => a.group === g && a.keys);
  return (
    <Dialog
      open={open}
      onClose={() => show(null)}
      title="Keyboard shortcuts"
      description="You can put most of these on a foot pedal under Settings, Pedals."
      width={760}
    >
      <div className="columns-2 gap-8">
        {groups.map((g) => (
          <section key={g} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 font-semibold">{g}</h3>
            {list(g).map((a) => (
              <div key={a.id} className="flex h-7 items-center justify-between gap-3 border-edge border-b">
                <span className="truncate">{a.label}</span>
                <Keys of={a.keys as string} />
              </div>
            ))}
          </section>
        ))}
        <section className="mb-4 break-inside-avoid">
          <h3 className="mb-1 font-semibold">On a selected plug, knob or name</h3>
          {[
            ["Left Right", "Move a plug by a beat"],
            ["Shift Left", "Move a plug by a bar"],
            ["Alt Left", "Move a plug by 10 ms"],
            ["Home", "Put a knob back to normal"],
            ["F2", "Rename a section or chord"],
            ["Del", "Delete a loop or section"],
          ].map(([k, d]) => (
            <div key={d} className="flex h-7 items-center justify-between border-edge border-b">
              {d}
              <Keys of={k as string} />
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
}

export function Rename() {
  const about = useUi((s) => (s.dialog === "rename" ? s.about : null));
  const song = songs().find((s) => s.id === about);
  return (
    <Dialog open={!!song} onClose={() => show(null)} title="Song details" width={420}>
      {song && <RenameForm song={song} />}
    </Dialog>
  );
}
function RenameForm({ song }: { song: Song }) {
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(song.artist);
  const [error, setError] = useState<unknown>(null);
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        ipc
          .renameSong({ id: song.id, title, artist })
          .then(async () => {
            refresh("songs");
            await reload(song.id);
            show(null);
          })
          .catch(setError);
      }}
    >
      <Labelled label="Title">
        {(id) => (
          <input
            id={id}
            className="field"
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Labelled>
      <Labelled label="Artist">
        {(id) => (
          <input
            id={id}
            className="field"
            value={artist}
            maxLength={300}
            onChange={(e) => setArtist(e.target.value)}
          />
        )}
      </Labelled>
      {song.fileName && <p className="text-dim text-sm [overflow-wrap:anywhere]">From {song.fileName}</p>}
      {!!error && <ErrorNote error={error} />}
      <div className="flex justify-end gap-2">
        <Button onClick={() => show(null)}>Cancel</Button>
        <Button tone="primary" type="submit" disabled={!title.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function Export() {
  const open = useUi((s) => s.dialog === "export");
  const { song, doc, mix } = useSong();
  return (
    <Dialog
      open={open && !!song}
      onClose={() => show(null)}
      title="Export a practice track"
      description={song?.title}
      width={520}
    >
      {open && song && doc && mix && <ExportForm song={song} doc={doc} now={mix} />}
    </Dialog>
  );
}
function ExportForm({ song, doc, now }: { song: Song; doc: Doc; now: Mix }) {
  const loop = activeLoop(useSong.getState());
  const [mix, setMix] = useState<Mix>(now);
  const [where, setWhere] = useState(loop ? `l ${loop.id}` : "all");
  const [repeats, setRepeats] = useState(loop ? 4 : 1);
  const [format, setFormat] = useState<Format>(windows ? "mp3" : "flac");
  const [busy, setBusy] = useState(false);
  const parts = song.stems !== "none";
  const heard = PARTS.filter((_, i) => !silentChannel(mix, i));
  const missing = PARTS.filter((_, i) => silentChannel(mix, i));
  const [kind, id] = where.split(" ");
  const l = doc.loops.find((x) => x.id === id);
  const s = doc.sections.find((x) => x.id === id);
  const range: [number, number] | null =
    kind === "l" && l
      ? [l.start, l.end]
      : kind === "s" && s
        ? [s.start, sectionEnd(doc, s.id, song.seconds)]
        : null;
  const long = ((range ? range[1] - range[0] : song.seconds) * (range ? repeats : 1)) / mix.speed;
  const label = [
    range && (l?.name ?? s?.name),
    parts && missing.length === 1 && `no ${missing[0]?.name.toLowerCase()}`,
    parts &&
      missing.length > 1 &&
      heard.length &&
      `${heard.map((p) => p.name.toLowerCase()).join(" and ")} only`,
    mix.speed !== 1 && percent.format(mix.speed),
    mix.semitones !== 0 && `${mix.semitones > 0 ? "up" : "down"} ${Math.abs(mix.semitones)}`,
  ]
    .filter(Boolean)
    .join(", ");
  const without = (i: number, on: boolean) => {
    // Solo and mute become plain "in" and "out" here.
    const channels = mix.channels.map((c, k) => ({
      ...c,
      solo: false,
      mute: k === i ? !on : silentChannel(mix, k),
    }));
    setMix({ ...mix, channels });
  };
  return (
    <div className="grid gap-4">
      {parts ? (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 font-semibold">Parts to include</legend>
          <div className="flex gap-5">
            {PARTS.map((p, i) => (
              <Checkbox key={p.id} checked={!silentChannel(mix, i)} onChange={(v) => without(i, v)}>
                {p.name}
              </Checkbox>
            ))}
          </div>
          <p className="text-dim text-sm">
            Leave out your own part to get a minus-one track. Levels and panning follow the mixer.
          </p>
        </fieldset>
      ) : (
        <p className="text-dim">To leave a part out, separate this song first.</p>
      )}
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <Labelled label="Which stretch">
          {() => (
            <Select
              label="Which stretch"
              value={where}
              onChange={setWhere}
              options={[
                { value: "all", label: "Whole song", hint: time(song.seconds) },
                ...doc.loops.map((x) => ({
                  value: `l ${x.id}`,
                  label: `Loop: ${x.name}`,
                  hint: time(x.end - x.start),
                })),
                ...doc.sections.map((x) => ({
                  value: `s ${x.id}`,
                  label: `Section: ${x.name}`,
                  hint: time(sectionEnd(doc, x.id, song.seconds) - x.start),
                })),
              ]}
            />
          )}
        </Labelled>
        <label className={`grid justify-items-center gap-1 ${range ? "" : "invisible"}`}>
          <span className="font-semibold">Repeats</span>
          <TypedValue
            label="Repeats"
            width={56}
            value={repeats}
            format={String}
            parse={(x) => {
              const n = Number.parseInt(x, 10);
              return n > 0 ? Math.min(200, n) : null;
            }}
            onChange={setRepeats}
          />
        </label>
      </div>
      <div className="flex items-end gap-6">
        <label className="grid gap-1">
          <span className="font-semibold">Speed</span>
          <TypedValue
            label="Export speed"
            width={66}
            value={mix.speed}
            {...percent}
            onChange={(v) => setMix({ ...mix, speed: Math.min(2, Math.max(0.25, v)) })}
          />
        </label>
        <label className="grid gap-1">
          <span className="font-semibold">Pitch</span>
          <TypedValue
            label="Export pitch"
            width={66}
            value={mix.semitones}
            {...whole(" st", true)}
            onChange={(v) => setMix({ ...mix, semitones: Math.min(12, Math.max(-12, v)) })}
          />
        </label>
        <Checkbox
          className="mb-0.5"
          checked={mix.click}
          onChange={(click) => setMix({ ...mix, click })}
          disabled={doc.analysis.beats.length < 2}
        >
          Click
        </Checkbox>
        <Checkbox
          className="mb-0.5"
          checked={mix.countIn}
          onChange={(countIn) => setMix({ ...mix, countIn })}
        >
          Count-in
        </Checkbox>
      </div>
      <Labelled label="File type">
        {() => (
          <Select
            label="File type"
            value={format}
            onChange={setFormat}
            options={[
              // Made by the encoder that comes with Windows.
              ...(windows ? [{ value: "mp3" as const, label: "MP3", hint: "small, plays anywhere" }] : []),
              { value: "wav", label: "WAV", hint: "full quality" },
              { value: "flac", label: "FLAC", hint: "full quality, half the size" },
            ]}
          />
        )}
      </Labelled>
      <p className="text-dim text-sm">
        For your own practice. Sharing a recording may need permission from its owner.
      </p>
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-dim">{time(long)} long</span>
        <Button onClick={() => show(null)}>Cancel</Button>
        <Button
          tone="primary"
          disabled={busy || (parts && !heard.length)}
          onClick={() => {
            setBusy(true);
            ipc
              .exportSong({ id: song.id, mix, range, repeats: range ? repeats : 1, format, label })
              .then((ok) => ok && show(null))
              .catch(complain)
              .finally(() => setBusy(false));
          }}
        >
          Choose where to save
        </Button>
      </div>
    </div>
  );
}
