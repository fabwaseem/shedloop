// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Every command in one list: keys, palette, shortcuts sheet and pedals all read it. */

import { complain, say } from "@/components/ui/core";
import { mac } from "@/lib/os";
import { markAgain, markClean, toggleCoach } from "./coach";
import { ipc, type Trigger } from "./ipc";
import * as s from "./song";
import { patchSettings, refresh, show, songs, useSettings, useSong, useUi, useView } from "./state";

export interface Action {
  id: string;
  label: string;
  group: "Play" | "Coach" | "Loops" | "Speed and pitch" | "Mixer" | "Mark up" | "App";
  /** As written on the keys, "Ctrl K". */
  keys?: string;
  run: () => void;
  /** Needs an open song. */
  song?: boolean;
  /** Worth putting on a foot pedal. */
  pedal?: boolean;
  /** Also works while typing. */
  always?: boolean;
}
export const importFiles = s.attempt(async () => {
  await ipc.importFiles();
});
export const openSample = s.attempt(async () => {
  const id = await ipc.addSample();
  waitFor = id;
  if (songs().some((x) => x.id === id)) arrived(id);
});
/** A song the player asked for that is still being made. */
let waitFor: string | null = null;
export function arrived(id: string) {
  refresh("songs");
  if (waitFor !== id && (useSong.getState().id || useUi.getState().page !== "song")) return;
  if (waitFor === id || !useSong.getState().id) s.openSong(id).catch(complain);
  if (waitFor === id) waitFor = null;
}
const part = (i: number, p: "mute" | "solo") => () => {
  const { mix, song } = useSong.getState();
  if (song?.stems === "none") return say("Separate the parts first, then each one gets its own switch.");
  if (mix) s.setChannel(i, { [p]: !mix.channels[i]?.[p] });
};
const PARTS = ["voice", "drums", "bass", "other"];
const flip = (k: "click" | "countIn") => () => {
  const m = useSong.getState().mix;
  if (m) s.setMix({ [k]: !m[k] });
};
const page = (p: "practice" | "settings" | "song") => () => useUi.setState({ page: p, drawer: null });

export const ACTIONS: Action[] = [
  {
    id: "play",
    label: "Play or pause",
    group: "Play",
    keys: "Space",
    run: s.togglePlay,
    song: true,
    pedal: true,
  },
  {
    id: "top",
    label: "Back to the top of the loop or song",
    group: "Play",
    keys: "Home",
    run: s.toTop,
    song: true,
    pedal: true,
  },
  {
    id: "backBar",
    label: "Back one bar",
    group: "Play",
    keys: "Left",
    run: s.move(-1, "bar"),
    song: true,
    pedal: true,
  },
  {
    id: "nextBar",
    label: "Forward one bar",
    group: "Play",
    keys: "Right",
    run: s.move(1, "bar"),
    song: true,
    pedal: true,
  },
  {
    id: "backBeat",
    label: "Back one beat",
    group: "Play",
    keys: "Shift Left",
    run: s.move(-1, "beat"),
    song: true,
  },
  {
    id: "nextBeat",
    label: "Forward one beat",
    group: "Play",
    keys: "Shift Right",
    run: s.move(1, "beat"),
    song: true,
  },
  {
    id: "record",
    label: "Start or stop recording yourself",
    group: "Play",
    keys: "R",
    run: s.toggleRecording,
    song: true,
    pedal: true,
  },

  {
    id: "coach",
    label: "Start or stop the coach",
    group: "Coach",
    keys: "P",
    run: toggleCoach,
    song: true,
    pedal: true,
  },
  {
    id: "clean",
    label: "Clean, or go on",
    group: "Coach",
    keys: "G",
    run: markClean,
    song: true,
    pedal: true,
  },
  {
    id: "again",
    label: "Not clean, again",
    group: "Coach",
    keys: "X",
    run: markAgain,
    song: true,
    pedal: true,
  },

  {
    id: "loop",
    label: "Turn the loop on or off",
    group: "Loops",
    keys: "L",
    run: s.toggleLoop,
    song: true,
    pedal: true,
  },
  {
    id: "loopStart",
    label: "Set the loop start here",
    group: "Loops",
    keys: "[",
    run: s.setStart,
    song: true,
    pedal: true,
  },
  {
    id: "loopEnd",
    label: "Set the loop end here",
    group: "Loops",
    keys: "]",
    run: s.setEnd,
    song: true,
    pedal: true,
  },
  {
    id: "nextLoop",
    label: "Next loop",
    group: "Loops",
    keys: "PageDown",
    run: s.nextLoop(1),
    song: true,
    pedal: true,
  },
  {
    id: "prevLoop",
    label: "Previous loop",
    group: "Loops",
    keys: "PageUp",
    run: s.nextLoop(-1),
    song: true,
    pedal: true,
  },
  {
    id: "trainer",
    label: "Start or stop the speed trainer",
    group: "Loops",
    keys: "Shift T",
    run: s.toggleTrainer,
    song: true,
    pedal: true,
  },

  {
    id: "slower",
    label: "5% slower",
    group: "Speed and pitch",
    keys: "-",
    run: s.nudgeSpeed(-0.05),
    song: true,
    pedal: true,
  },
  {
    id: "faster",
    label: "5% faster",
    group: "Speed and pitch",
    keys: "=",
    run: s.nudgeSpeed(0.05),
    song: true,
    pedal: true,
  },
  {
    id: "fullSpeed",
    label: "Back to 100% speed",
    group: "Speed and pitch",
    keys: "0",
    run: () => s.setMix({ speed: 1 }),
    song: true,
    pedal: true,
  },
  {
    id: "pitchDown",
    label: "Down a semitone",
    group: "Speed and pitch",
    keys: ",",
    run: s.nudgePitch(-1),
    song: true,
    pedal: true,
  },
  {
    id: "pitchUp",
    label: "Up a semitone",
    group: "Speed and pitch",
    keys: ".",
    run: s.nudgePitch(1),
    song: true,
    pedal: true,
  },

  ...PARTS.map(
    (p, i): Action => ({
      id: `mute${i}`,
      label: `Mute ${p}`,
      group: "Mixer",
      keys: String(i + 1),
      run: part(i, "mute"),
      song: true,
      pedal: true,
    }),
  ),
  ...PARTS.map(
    (p, i): Action => ({
      id: `solo${i}`,
      label: `Solo ${p}`,
      group: "Mixer",
      keys: `Shift ${i + 1}`,
      run: part(i, "solo"),
      song: true,
      pedal: true,
    }),
  ),
  {
    id: "click",
    label: "Metronome on or off",
    group: "Mixer",
    keys: "M",
    run: flip("click"),
    song: true,
    pedal: true,
  },
  {
    id: "countIn",
    label: "Count-in on or off",
    group: "Mixer",
    keys: "C",
    run: flip("countIn"),
    song: true,
    pedal: true,
  },

  {
    id: "section",
    label: "Start a section here",
    group: "Mark up",
    keys: "S",
    run: s.attempt(() => s.addSection()),
    song: true,
  },
  {
    id: "note",
    label: "Write a note here",
    group: "Mark up",
    keys: "N",
    run: s.attempt(() => s.addNote()),
    song: true,
  },
  { id: "undo", label: "Undo", group: "Mark up", keys: "Ctrl Z", run: s.undo },
  { id: "redo", label: "Redo", group: "Mark up", keys: "Ctrl Y", run: s.redo },
  {
    id: "lens",
    label: "Switch between waveform and notes",
    group: "Mark up",
    keys: "V",
    run: () => useView.setState((v) => ({ lens: v.lens === "waves" ? "notes" : "waves" })),
    song: true,
  },

  {
    id: "palette",
    label: "Command palette",
    group: "App",
    keys: "Ctrl K",
    run: () => show(useUi.getState().dialog === "palette" ? null : "palette"),
    always: true,
  },
  { id: "import", label: "Add songs", group: "App", keys: "Ctrl O", run: importFiles, always: true },
  {
    id: "export",
    label: "Export a practice track",
    group: "App",
    keys: "Ctrl E",
    run: () => show("export"),
    song: true,
    always: true,
  },
  {
    id: "sheet",
    label: "Print the chord sheet",
    group: "App",
    keys: "Ctrl P",
    run: () => show("sheet"),
    song: true,
    always: true,
  },
  { id: "tuner", label: "Tuner", group: "App", keys: "T", run: () => show("tuner"), pedal: true },
  {
    id: "practice",
    label: "Practice plans and history",
    group: "App",
    keys: "Ctrl Shift P",
    run: page("practice"),
    always: true,
  },
  {
    id: "rail",
    label: "Show or hide the song list",
    group: "App",
    keys: "Ctrl B",
    run: () => toggleRail(),
    always: true,
  },
  {
    id: "side",
    label: "Show or hide the side panel",
    group: "App",
    keys: "Ctrl J",
    run: () => toggleSide(),
    always: true,
  },
  { id: "find", label: "Search songs", group: "App", keys: "Ctrl F", run: () => findSong(), always: true },
  { id: "settings", label: "Settings", group: "App", keys: "Ctrl ,", run: page("settings"), always: true },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    group: "App",
    keys: "Ctrl /",
    run: () => show("shortcuts"),
    always: true,
  },
];
export const action = (id: string) => ACTIONS.find((a) => a.id === id) as Action;

export const NARROW = 1180;
export const toggleRail = () =>
  window.innerWidth < NARROW
    ? useUi.setState((u) => ({ drawer: u.drawer === "library" ? null : "library" }))
    : useView.setState((v) => ({ showRail: !v.showRail }));
export const toggleSide = () =>
  window.innerWidth < 1000
    ? useUi.setState((u) => ({ drawer: u.drawer === "side" ? null : "side" }))
    : useView.setState((v) => ({ showSide: !v.showSide }));
function findSong() {
  if (window.innerWidth < NARROW) useUi.setState({ drawer: "library" });
  else useView.setState({ showRail: true });
  setTimeout(() => document.querySelector<HTMLInputElement>("#search")?.select());
}

/** "Ctrl Shift P" for a key press (Ctrl stands for Cmd on a Mac), or null for a modifier on its own. */
export function chordOf(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const names: Record<string, string> = {
    " ": "Space",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ArrowUp: "Up",
    ArrowDown: "Down",
    "+": "=",
    _: "-",
  };
  // Digits keep their number with Shift held, whatever the keyboard prints on them.
  const digit = e.code.match(/^Digit(\d)$/)?.[1];
  const key = (e.shiftKey && digit) || (names[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  const shift = e.shiftKey && (digit || !/^[=\-[\],./]$/.test(key));
  const c = [(mac ? e.metaKey : e.ctrlKey) && "Ctrl", e.altKey && "Alt", shift && "Shift", key]
    .filter(Boolean)
    .join(" ");
  return mac && c === "Ctrl Shift Z" ? "Ctrl Y" : c;
}
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const OWN_KEYS: Record<string, string> = {
  Space: "button,[role=switch],[role=menuitem],[role=option],[role=tab],[role=checkbox]",
  Left: "[data-rove],[role=slider],[role=separator],[role=tab],[role=menuitem],[role=radio]",
  Right: "[data-rove],[role=slider],[role=separator],[role=tab],[role=menuitem],[role=radio]",
  Home: "[data-rove],[role=slider],[role=option]",
  PageUp: "[role=slider]",
  PageDown: "[role=slider]",
};

/** While a pedal is being taught, the next press goes here instead. */
let learner: ((t: { key?: string; trigger?: Trigger }) => void) | null = null;
export const learn = (f: typeof learner) => {
  learner = f;
};
const perform = (a: Action) => {
  if (a.song && useSong.getState().status !== "ready") return;
  a.run();
};
/** How the focused control was reached. */
let byMouse = false;
window.addEventListener(
  "pointerdown",
  () => {
    byMouse = true;
  },
  true,
);
export function onKey(e: KeyboardEvent) {
  const c = chordOf(e);
  if (!c) return;
  if (/^(Shift )?Tab$/.test(c)) byMouse = false;
  const go = (f: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    f();
  };
  if (learner) return go(() => (c === "Escape" ? learner?.({}) : learner?.({ key: c })));
  // The page must never reload under a running recording.
  if (c === "F5" || c === "Ctrl R" || c === "Ctrl Shift R") return e.preventDefault();
  const modal =
    useUi.getState().dialog !== null || !!document.querySelector("[data-modal]:not([data-closed])");
  // One that is fading out no longer counts.
  const menu = [...document.querySelectorAll("[role=menu],[role=listbox]:not([data-stay])")].some(
    (m) => !m.closest("[data-closed],[data-ending-style]"),
  );
  if (c === "Escape" && !modal && !menu) {
    const u = useUi.getState();
    if (typing(e.target)) return (e.target as HTMLElement).blur();
    if (u.drawer) return go(() => useUi.setState({ drawer: null }));
    if (u.page !== "song") return go(() => useUi.setState({ page: "song" }));
    if (useSong.getState().mark !== null) return go(() => useSong.setState({ mark: null }));
    return;
  }
  const pedals = useSettings.getState().s?.pedalKeys ?? {};
  const pedal = Object.keys(pedals).find((id) => pedals[id] === c);
  const a = pedal ? action(pedal) : ACTIONS.find((x) => x.keys === c);
  if (!a || (menu && a.id !== "palette") || (modal && a.id !== "palette")) return;
  if (typing(e.target) && !a.always) return;
  const own = OWN_KEYS[c];
  // Space belongs to the transport. A button only keeps it when it was reached by keyboard:
  // after a mouse click the player still expects Space to start and stop the song.
  const clicked = c === "Space" && byMouse && !menu;
  if (!pedal && own && !clicked && e.target instanceof HTMLElement && e.target.closest(own)) return;
  if (e.repeat && !["Left", "Right", "Shift Left", "Shift Right", "-", "=", "Ctrl Z", "Ctrl Y"].includes(c))
    return e.preventDefault();
  go(() => perform(a));
}
export function onTrigger(t: Trigger) {
  if (learner) return learner({ trigger: t });
  const map = useSettings.getState().s?.midiMap ?? {};
  const id = Object.keys(map).find((k) => map[k]?.kind === t.kind && map[k]?.number === t.number);
  if (id) perform(action(id));
}
export const savePatch = (p: Parameters<typeof patchSettings>[0]) => patchSettings(p).catch(complain);
