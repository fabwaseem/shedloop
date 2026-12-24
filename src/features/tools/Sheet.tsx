// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The chord sheet: sections, bars and chords on paper. */
import { createPortal } from "react-dom";
import { Button, complain, Dialog, say } from "@/components/ui/core";
import { barOf, barStarts, beatAfter, time, transpose } from "@/lib/grid";
import type { Doc, Song } from "@/lib/ipc";
import { show, useSong, useUi } from "@/lib/state";

export interface Block {
  name: string;
  /** Chords in each bar, "" where the last one holds. */
  bars: { n: number; chords: string[] }[];
}
export function layOut(doc: Doc, semis: number): Block[] {
  const a = doc.analysis;
  const starts = barStarts(a);
  const out: Block[] = [];
  let last = "";
  starts.forEach((t, i) => {
    const end = starts[i + 1] ?? t + (60 / (a.bpm || 120)) * a.beatsPerBar;
    const section = doc.sections.filter((s) => s.start <= t + 0.1).at(-1)?.name ?? "";
    if (!out.length || out.at(-1)?.name !== section || doc.sections.some((s) => Math.abs(s.start - t) < 0.1))
      out.push({ name: section, bars: [] });
    const chords = a.chords
      .filter((c) => c.start < end - 0.1 && c.end > t + 0.1)
      .map((c) => (c.name === "N" ? "N.C." : transpose(c.name, semis)));
    const shown = chords.length === 1 && chords[0] === last ? [] : chords;
    last = chords.at(-1) ?? last;
    out.at(-1)?.bars.push({ n: barOf(a, beatAfter(a.beats, t + 0.02) - 1), chords: shown });
  });
  return out;
}
const plain = (song: Song, blocks: Block[]) =>
  [
    `${song.title}${song.artist ? ` – ${song.artist}` : ""}`,
    ...blocks.map((b) =>
      `\n${b.name}\n${b.bars.map((x, i) => `${i % 4 === 0 ? "| " : ""}${x.chords.join(" ") || "%"} |${i % 4 === 3 ? "\n" : " "}`).join("")}`.trimEnd(),
    ),
  ].join("\n");

function Paper({ song, doc, semis, speed }: { song: Song; doc: Doc; semis: number; speed: number }) {
  const blocks = layOut(doc, semis);
  const key = doc.analysis.key;
  return (
    <div style={{ font: "13px/18px 'Red Hat Text Variable'", color: "#000" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          borderBottom: "2px solid #000",
          paddingBottom: 6,
        }}
      >
        <div>
          <div style={{ fontSize: 20, lineHeight: "26px", fontWeight: 650 }}>{song.title}</div>
          <div>{song.artist}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div>{key && `${transpose(key, semis)}`}</div>
          <div>
            {(doc.analysis.bpm * speed).toFixed(0)} bpm, {doc.analysis.beatsPerBar} beats a bar
          </div>
        </div>
      </div>
      {blocks.map((b, i) => (
        <div key={`${b.name}${b.bars[0]?.n ?? i}`} style={{ marginTop: 12, breakInside: "avoid" }}>
          {b.name && <div style={{ fontWeight: 650, marginBottom: 3 }}>{b.name}</div>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)" }}>
            {b.bars.map((x) => (
              <div
                key={x.n}
                style={{
                  borderLeft: "1.5px solid #000",
                  padding: "2px 6px 6px",
                  minHeight: 32,
                  display: "flex",
                  gap: 8,
                  alignItems: "end",
                  position: "relative",
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 5,
                    fontSize: 9,
                    lineHeight: "10px",
                    color: "#555",
                  }}
                >
                  {x.n}
                </span>
                {x.chords.length ? (
                  x.chords.map((c, k) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a chord can come twice in one bar.
                    <span key={k} style={{ fontSize: 15, fontWeight: 650 }}>
                      {c}
                    </span>
                  ))
                ) : (
                  <span style={{ color: "#777" }}>%</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      {doc.notes.some((n) => n.text.trim()) && (
        <div style={{ marginTop: 16, borderTop: "1px solid #000", paddingTop: 6 }}>
          {doc.notes
            .filter((n) => n.text.trim())
            .map((n) => (
              <p key={n.id} style={{ margin: "2px 0", whiteSpace: "pre-wrap" }}>
                {n.at !== null && <b>{time(n.at)} </b>}
                {n.text}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}

export function Sheet() {
  const open = useUi((s) => s.dialog === "sheet");
  const { song, doc, mix } = useSong();
  if (!song || !doc || !mix) return null;
  const paper = <Paper song={song} doc={doc} semis={mix.semitones} speed={mix.speed} />;
  return (
    <>
      <Dialog
        open={open}
        onClose={() => show(null)}
        title="Chord sheet"
        description="Chords and tempo as you play them now, with your notes. Correct the chords above the waveform first."
        width={720}
        footer={
          <>
            <Button
              onClick={() =>
                navigator.clipboard
                  .writeText(plain(song, layOut(doc, mix.semitones)))
                  .then(() => say("Copied the chord sheet"), complain)
              }
            >
              Copy as text
            </Button>
            <Button tone="primary" data-focus onClick={() => window.print()}>
              Print
            </Button>
          </>
        }
      >
        <div className="readable rounded-ctl border border-edge bg-[#fff] p-6">{paper}</div>
      </Dialog>
      {open && createPortal(<div className="sheet-page">{paper}</div>, document.body)}
    </>
  );
}
