// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Everything a player can do to the open song. */
import { complain, say } from "@/components/ui/core";
import { nameLoop, readChord, sectionEnd, snap, step, transpose } from "./grid";
import { clearHistory, type Reversal, record, redo as redoStep, undo as undoStep } from "./history";
import { type Doc, ipc, type Mix, type SavedLoop, type Take, type Trainer, toError } from "./ipc";
import { activeLoop, heard, NO_SONG, now, refresh, useLive, useSong, useUi, useView } from "./state";

export const uid = () => crypto.randomUUID().replaceAll("-", "");
/** Runs something that may fail and says so in plain words. */
export const attempt = (f: () => Promise<unknown>) => () => {
  f().catch(complain);
};

let opening = 0;
export async function openSong(id: string): Promise<void> {
  useUi.setState({ page: "song", drawer: null, bin: false });
  if (useSong.getState().id === id && useSong.getState().status === "ready") return;
  if (useLive.getState().recording) await stopRecording();
  const mine = ++opening;
  clearHistory();
  useSong.setState({ ...NO_SONG, id, status: "loading", version: useSong.getState().version + 1 });
  try {
    const full = await ipc.song(id);
    await ipc.loadSong(id);
    if (mine !== opening) return;
    useSong.setState({ status: "ready", ...full });
    useView.setState({ lastSong: id });
    refresh("songs");
  } catch (e) {
    if (mine === opening) useSong.setState({ status: "error", error: toError(e) });
  }
}
export function closeSong() {
  opening++;
  useSong.setState({ ...NO_SONG, version: useSong.getState().version + 1 });
  useView.setState({ lastSong: null });
}
/** Reads the song again after the Rust side changed it. */
export async function reload(id: string) {
  const s = useSong.getState();
  if (s.id !== id) return;
  const full = await ipc.song(id);
  if (useSong.getState().id !== id) return;
  const stems = full.song.stems !== s.song?.stems;
  useSong.setState({ status: "ready", ...full, mix: s.mix ?? full.mix, version: s.version + 1 });
  if (stems) followLoop();
}

/* Edits. The whole document is saved each time, which makes every edit undoable. */
let saving: Promise<unknown> = Promise.resolve();
/** Resolves when every edit so far is on disk. */
export const saved = () => saving;
async function put(id: string, doc: Doc) {
  const open = useSong.getState().id === id;
  const before = useSong.getState().doc;
  if (open) {
    useSong.setState({ doc });
    followLoop();
  }
  const run = saving.then(async () => {
    const saved = await ipc.saveDoc(id, doc);
    if (useSong.getState().id === id && useSong.getState().doc === doc) useSong.setState({ doc: saved });
  });
  saving = run.catch(() => {});
  try {
    await run;
  } catch (e) {
    if (useSong.getState().doc === doc && before) {
      useSong.setState({ doc: before });
      followLoop();
    }
    throw e;
  }
}
const back =
  (id: string, doc: Doc): Reversal =>
  async () => {
    const was = useSong.getState().id === id ? useSong.getState().doc : (await ipc.song(id)).doc;
    await put(id, doc);
    return back(id, was as Doc);
  };
export async function edit(label: string, change: (d: Doc) => Doc) {
  const { id, doc } = useSong.getState();
  if (!id || !doc) return;
  const next = change(doc);
  if (next === doc) return;
  await put(id, next);
  record(label, back(id, doc));
}
export const undo = attempt(async () => {
  const l = await undoStep();
  say(l ? `Undid: ${l}` : "Nothing to undo");
});
export const redo = attempt(async () => {
  const l = await redoStep();
  say(l ? `Did again: ${l}` : "Nothing to do again");
});

/* Loops. */
let sent = "";
/** Keeps the player on the loop as it is drawn. */
function followLoop() {
  const s = useSong.getState();
  const l = activeLoop(s);
  if (s.loopId && !l) useSong.setState({ loopId: null });
  const key = l ? `${s.id} ${l.id} ${l.start} ${l.end}` : "";
  if (key === sent) return;
  sent = key;
  ipc.setLoop(l && { id: l.id, name: l.name, start: l.start, end: l.end }).catch(complain);
}
export function playLoop(id: string | null) {
  endTake();
  useSong.setState(id ? { loopId: id, picked: id, mark: null } : { loopId: null });
  followLoop();
  if (id && useLive.getState().training) ipc.setTrainer(null).catch(complain);
}
export const toggleLoop = () => {
  const s = useSong.getState();
  if (s.loopId) return playLoop(null);
  const at = now();
  const l =
    s.doc?.loops.find((x) => x.id === s.picked) ??
    s.doc?.loops.find((x) => x.start <= at && x.end > at) ??
    s.doc?.loops[0];
  if (l) playLoop(l.id);
  else say("No loop yet. Drag across the waveform, or press [ and ].");
};
export async function addLoop(from: number, to: number, free = false, name?: string) {
  const { doc, song } = useSong.getState();
  if (!doc || !song) return;
  const within = (t: number) => Math.min(song.seconds, Math.max(0, free ? t : snap(doc.analysis.beats, t)));
  let [a, b] = [within(Math.min(from, to)), within(Math.max(from, to))];
  if (b - a < 0.05) {
    if (free) return;
    b = step(doc.analysis, a, 1, "beat");
    if (b - a < 0.05) [a, b] = [Math.max(0, a - 0.5), a];
  }
  const l: SavedLoop = {
    id: uid(),
    name: name ?? nameLoop(doc.analysis, a, b, doc.sections),
    start: a,
    end: b,
    color: doc.loops.length % 6,
    trainer: null,
  };
  await edit("New loop", (d) => ({ ...d, loops: [...d.loops, l] }));
  playLoop(l.id);
  useView.setState({ sideTab: "loops" });
}
export const changeLoop = (id: string, label: string, p: Partial<SavedLoop>) =>
  edit(label, (d) => ({
    ...d,
    loops: d.loops.map((l) => {
      if (l.id !== id) return l;
      const next = { ...l, ...p };
      // A name that came from the bars follows them; one that was typed stays.
      if (p.name === undefined && l.name === nameLoop(d.analysis, l.start, l.end, d.sections))
        next.name = nameLoop(d.analysis, next.start, next.end, d.sections);
      return next;
    }),
  }));
export async function deleteLoop(id: string) {
  const l = useSong.getState().doc?.loops.find((x) => x.id === id);
  if (!l) return;
  await edit("Delete loop", (d) => ({ ...d, loops: d.loops.filter((x) => x.id !== id) }));
  say(`Deleted "${l.name}"`, { label: "Undo", run: undo });
}
/** Moves one end of a loop, never past the other. */
export async function moveEnd(l: SavedLoop, end: "start" | "end", to: number, free = false) {
  const { doc, song } = useSong.getState();
  if (!doc || !song) return;
  const t = Math.min(song.seconds, Math.max(0, free ? to : snap(doc.analysis.beats, to)));
  if (end === "start" ? t > l.end - 0.05 : t < l.start + 0.05) return;
  if (t !== l[end])
    await changeLoop(l.id, end === "start" ? "Move loop start" : "Move loop end", { [end]: t });
}
export const setStart = attempt(async () => {
  const s = useSong.getState();
  const l = activeLoop(s);
  if (!s.doc) return;
  if (l) return moveEnd(l, "start", now());
  useSong.setState({ mark: snap(s.doc.analysis.beats, now()) });
  say("Loop start set. Press ] where it ends.");
});
export const setEnd = attempt(async () => {
  const s = useSong.getState();
  const l = activeLoop(s);
  if (l) return moveEnd(l, "end", now());
  if (s.mark === null) return say("Press [ where the loop begins first.");
  await addLoop(s.mark, now());
});
export const nextLoop = (by: 1 | -1) => () => {
  const s = useSong.getState();
  const all = [...(s.doc?.loops ?? [])].sort((a, b) => a.start - b.start || a.end - b.end);
  if (!all.length) return say("No loops yet. Drag across the waveform to make one.");
  const i = all.findIndex((l) => l.id === (s.loopId ?? s.picked));
  playLoop((all[i < 0 ? 0 : (i + by + all.length) % all.length] as SavedLoop).id);
};
export async function train(l: SavedLoop, t: Trainer | null) {
  if (t) {
    if (useSong.getState().loopId !== l.id) playLoop(l.id);
    await ipc.setTrainer(t);
    if (!heard.playing) await ipc.play();
  } else await ipc.setTrainer(null);
}
export const DEFAULT_TRAINER: Trainer = { from: 0.6, to: 1, step: 0.05, every: 2 };
export const toggleTrainer = attempt(async () => {
  const s = useSong.getState();
  const l = activeLoop(s) ?? s.doc?.loops.find((x) => x.id === s.picked);
  if (useLive.getState().training) return ipc.setTrainer(null);
  if (!l) return say("Pick a loop first. The trainer speeds a loop up as you repeat it.");
  if (!l.trainer) await changeLoop(l.id, "Set up trainer", { trainer: DEFAULT_TRAINER });
  await train(l, l.trainer ?? DEFAULT_TRAINER);
});

/* Sections, notes and chords. */
export const addSection = (name?: string, at = now()) =>
  edit("New section", (d) => {
    const start = snap(d.analysis.beats, at);
    if (d.sections.some((s) => Math.abs(s.start - start) < 0.1)) {
      say("A section already starts here.");
      return d;
    }
    const s = { id: uid(), name: name ?? `Section ${d.sections.length + 1}`, start };
    return { ...d, sections: [...d.sections, s].sort((a, b) => a.start - b.start) };
  });
export async function loopSection(id: string) {
  const { doc, song } = useSong.getState();
  const s = doc?.sections.find((x) => x.id === id);
  if (!doc || !song || !s) return;
  const end = sectionEnd(doc, id, song.seconds);
  const same = doc.loops.find((l) => Math.abs(l.start - s.start) < 0.06 && Math.abs(l.end - end) < 0.06);
  if (same) playLoop(same.id);
  else await addLoop(s.start, end, true, s.name);
}
export async function addNote(text = "", at: number | null = now()) {
  const id = uid();
  useUi.setState({ freshNote: id });
  await edit("New note", (d) => ({ ...d, notes: [...d.notes, { id, at, text }] }));
  useView.setState({ sideTab: "notes", showSide: true });
  return id;
}
export async function setChord(i: number, typed: string, by = 0): Promise<boolean> {
  const read = readChord(typed);
  // Typed as heard now, stored as in the recording.
  const name = read && transpose(read, by);
  if (!name) {
    complain({
      code: "chord",
      message: `"${typed.trim()}" is not a chord.`,
      hint: "Try something like Am7, F#sus4 or G/B, or N for none.",
    });
    return false;
  }
  await edit("Change chord", (d) =>
    d.analysis.chords[i]?.name === name && d.analysis.chords[i]?.confidence === 1
      ? d
      : {
          ...d,
          chordsEdited: true,
          analysis: {
            ...d.analysis,
            chords: d.analysis.chords.map((c, k) => (k === i ? { ...c, name, confidence: 1 } : c)),
          },
        },
  );
  return true;
}
export const splitChord = (i: number, at: number) =>
  edit("Split chord", (d) => {
    const c = d.analysis.chords[i];
    const t = snap(d.analysis.beats, at);
    if (!c || t <= c.start + 0.05 || t >= c.end - 0.05) {
      say("Put the playhead on a beat inside this chord first.");
      return d;
    }
    const chords = d.analysis.chords.flatMap((x, k) =>
      k === i
        ? [
            { ...x, end: t },
            { ...x, start: t },
          ]
        : [x],
    );
    return { ...d, chordsEdited: true, analysis: { ...d.analysis, chords } };
  });
export const joinChord = (i: number) =>
  edit("Join chord", (d) => {
    const next = d.analysis.chords[i + 1];
    if (!next) return d;
    const chords = d.analysis.chords
      .map((x, k) => (k === i ? { ...x, end: next.end } : x))
      .filter((_, k) => k !== i + 1);
    return { ...d, chordsEdited: true, analysis: { ...d.analysis, chords } };
  });

/* Sound. */
let pending: Mix | null = null;
let saveTimer = 0;
export function setMix(p: Partial<Mix>) {
  const { mix, id } = useSong.getState();
  if (!mix || !id) return;
  if (useSong.getState().takeId) endTake();
  // The coach owns the speed while it runs, so the knob moves the coach.
  if (useLive.getState().coach && p.speed !== undefined) {
    ipc.coachSpeed(p.speed).catch(complain);
    return;
  }
  const next = { ...mix, ...p };
  useSong.setState({ mix: next });
  if (!pending)
    requestAnimationFrame(() => {
      const m = pending;
      pending = null;
      if (m && useSong.getState().id === id) ipc.setMix(id, m, false).catch(complain);
    });
  pending = next;
  unsaved = { id, mix: next };
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveMix().catch(complain), 350);
}
let unsaved: { id: string; mix: Mix } | null = null;
async function saveMix() {
  const u = unsaved;
  unsaved = null;
  if (u) await ipc.setMix(u.id, u.mix, true);
}
/** Finishes everything that is still on its way to the disk. */
export async function settle() {
  // Leaving a field is what saves it.
  (document.activeElement as HTMLElement | null)?.blur?.();
  if (useLive.getState().recording) await stopRecording();
  clearTimeout(saveTimer);
  await saveMix();
  await saving;
}
export const setChannel = (i: number, p: Partial<Mix["channels"][number]>) => {
  const m = useSong.getState().mix;
  if (m) setMix({ channels: m.channels.map((c, k) => (k === i ? { ...c, ...p } : c)) });
};
export const nudgeSpeed = (by: number) => () => {
  const m = useSong.getState().mix;
  if (!m) return;
  const l = useLive.getState();
  const from = l.coach?.speed ?? (l.training ? heard.speed : m.speed);
  setMix({ speed: Math.min(2, Math.max(0.25, Math.round((from + by) * 100) / 100)) });
};
export const nudgePitch = (by: number) => () => {
  const m = useSong.getState().mix;
  if (m) setMix({ semitones: Math.min(12, Math.max(-12, m.semitones + by)) });
};

/* Transport. */
export const togglePlay = attempt(async () => {
  if (!useSong.getState().song) return;
  const c = useLive.getState().coach;
  if (c) return c.phase === "between" ? ipc.nextCoach() : ipc.stopCoach();
  if (useLive.getState().recording) return stopRecording();
  await (heard.playing ? ipc.pause() : ipc.play());
});
export const seek = (t: number) => {
  const end = useSong.getState().song?.seconds ?? 0;
  ipc.seek(Math.min(Math.max(0, t), end)).catch(complain);
};
export const move = (by: number, unit: "bar" | "beat") => () => {
  const d = useSong.getState().doc;
  if (d) seek(step(d.analysis, now(), by, unit));
};
export const toTop = () => seek(activeLoop(useSong.getState())?.start ?? 0);

/* Recording and takes. */
export const toggleRecording = attempt(async () => {
  if (useLive.getState().recording) return stopRecording();
  if (!useSong.getState().song) return say("Open a song first.");
  useLive.setState({ recording: { seconds: 0, level: 0 } });
  try {
    endTake();
    await ipc.startRecording(now());
  } catch (e) {
    useLive.setState({ recording: null });
    throw e;
  }
});
let stopping: Promise<void> | null = null;
export function stopRecording(): Promise<void> {
  stopping ??= (async () => {
    try {
      const t = await ipc.stopRecording();
      useLive.setState({ recording: null });
      if (!t) return say("Nothing was recorded.");
      if (useSong.getState().id === t.songId) useSong.setState((s) => ({ takes: [t, ...s.takes] }));
      useView.setState({ sideTab: "takes", showSide: true });
      say(`Saved ${t.name}`, { label: "Play it", run: () => playTake(t, false) });
    } finally {
      useLive.setState({ recording: null });
      stopping = null;
    }
  })();
  return stopping;
}
export const playTake = (t: Take, alone: boolean) =>
  attempt(async () => {
    useSong.setState({ takeId: t.id });
    await ipc.playTake(t.id, alone);
  })();
export function endTake() {
  if (!useSong.getState().takeId) return;
  useSong.setState({ takeId: null });
  sent = "?";
  ipc.endTake().then(followLoop, complain);
}
