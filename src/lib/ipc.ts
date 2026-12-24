// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Typed access to the Rust side. Types mirror the structs in src-tauri/src. */
import { Channel, invoke } from "@tauri-apps/api/core";

export interface AppError {
  code: string;
  message: string;
  hint: string;
}
export function toError(e: unknown): AppError {
  if (e && typeof e === "object" && "message" in e && "hint" in e) return e as AppError;
  console.error(e);
  return {
    code: "unknown",
    message: "Something went wrong.",
    hint: "Try again. If it keeps happening, restart Shedloop.",
  };
}

export type PartName = "vocals" | "drums" | "bass" | "other";
export type Part = PartName | "mix";

export interface Song {
  id: string;
  title: string;
  artist: string;
  fileName: string;
  seconds: number;
  stems: "none" | "separated" | "original";
  sample: boolean;
  bpm: number;
  key: string;
  added: number;
  opened: number | null;
  trashed: number | null;
  practised: number;
}
export interface Trainer {
  from: number;
  to: number;
  step: number;
  every: number;
}
export interface SavedLoop {
  id: string;
  name: string;
  start: number;
  end: number;
  color: number;
  trainer: Trainer | null;
}
export interface Section {
  id: string;
  name: string;
  start: number;
}
export interface Note {
  id: string;
  at: number | null;
  text: string;
}
export interface Chord {
  start: number;
  end: number;
  name: string;
  confidence: number;
}
export interface Analysis {
  bpm: number;
  beats: number[];
  beatsPerBar: number;
  firstDown: number;
  beatConfidence: number;
  barConfidence: number;
  key: string;
  keyConfidence: number;
  tuningCents: number;
  chords: Chord[];
}
export interface Doc {
  loops: SavedLoop[];
  sections: Section[];
  notes: Note[];
  analysis: Analysis;
  beatsEdited: boolean;
  keyEdited: boolean;
  chordsEdited: boolean;
}
export interface ChannelMix {
  level: number;
  pan: number;
  mute: boolean;
  solo: boolean;
}
export interface Mix {
  speed: number;
  semitones: number;
  cents: number;
  drumsKeepPitch: boolean;
  channels: ChannelMix[];
  master: number;
  click: boolean;
  clickLevel: number;
  clickSplit: number;
  countIn: boolean;
  countInBars: number;
}
export interface Take {
  id: string;
  songId: string;
  name: string;
  seconds: number;
  created: number;
  setup: { start: number; looped: [number, number] | null; mix: Mix; lateMs: number };
}
export interface FullSong {
  song: Song;
  doc: Doc;
  mix: Mix;
  takes: Take[];
}
export interface PlanItem {
  id: string;
  songId: string;
  loopId: string | null;
  minutes: number;
  speed: number;
  note: string;
}
export interface Plan {
  id: string;
  name: string;
  items: PlanItem[];
}
export interface Practice {
  songId: string;
  title: string;
  loopId: string | null;
  loopName: string | null;
  started: number;
  seconds: number;
  passes: number;
  speedFrom: number;
  speedTo: number;
}
export interface LineNote {
  start: number;
  end: number;
  midi: number;
  clarity: number;
}
export interface Trigger {
  kind: "note" | "control" | "program";
  number: number;
}
export interface Settings {
  theme: "system" | "light" | "dark";
  output: string | null;
  microphone: string | null;
  readyMs: number;
  lateMs: number;
  a4: number;
  midiDevice: string | null;
  midiMap: Record<string, Trigger>;
  pedalKeys: Record<string, string>;
  separateOnImport: boolean;
  onboarded: boolean;
  view: Record<string, unknown> | null;
}
export interface Device {
  id: string;
  name: string;
  isDefault: boolean;
}
export interface Devices {
  outputs: Device[];
  microphones: Device[];
  midi: string[];
}
export interface Info {
  version: string;
  dataDir: string;
  dataBytes: number;
  freeBytes: number | null;
  updatesEnabled: boolean;
  silent: boolean;
}
export interface Job {
  id: number;
  songId: string;
  title: string;
  kind: "import" | "separate" | "analyse" | "export";
  progress: number | null;
  secondsLeft: number | null;
}
export interface PlayerState {
  playing: boolean;
  countingIn: boolean;
  position: number;
  speed: number;
  passes: number;
  training: boolean;
  peaks: number[];
}
export type Guide = "off" | "quiet" | "full";
export type CoachKind = "passage" | "focus" | "join" | "review" | "whole" | "own";
export interface CoachStep {
  kind: CoachKind;
  start: number;
  end: number;
  speed: number;
}
export interface CoachStretch {
  start: number;
  end: number;
  load: number;
  why: "fast" | "changes" | "offbeat" | "leaps" | null;
  rest: boolean;
  sameAs: number | null;
  best: number;
  learned: boolean;
  due: boolean;
  tries: number;
}
export interface HeardBar {
  start: number;
  end: number;
  score: number;
  notes: number | null;
  lateMs: number | null;
}
export interface CoachAttempt {
  id: string;
  start: number;
  end: number;
  speed: number;
  clean: boolean;
  score: number | null;
  bars: HeardBar[];
  at: number;
}
export interface CoachOverview {
  goal: number;
  road: CoachStretch[];
  attempts: CoachAttempt[];
  next: CoachStep | null;
  leastSeconds: number;
}
export interface Learning {
  songId: string;
  title: string;
  part: Part;
  goal: number;
  learned: number;
  due: number;
  passages: number;
  last: number;
}
export interface CoachView {
  songId: string;
  part: Part;
  listen: boolean;
  phase: "demo" | "playing" | "checking" | "asking" | "between";
  kind: CoachKind;
  start: number;
  end: number;
  passage: [number, number];
  speed: number;
  goal: number;
  tries: number;
  verdict: "faster" | "sure" | "learned" | "again" | "slower" | "focus" | "back" | null;
  last: CoachAttempt | null;
  silent: boolean;
  bleed: boolean;
  next: CoachStep | null;
}
export type AppEvent =
  | { type: "coach"; view: CoachView | null }
  | { type: "coachLevel"; level: number }
  | { type: "player"; state: PlayerState }
  | { type: "jobs"; jobs: Job[] }
  | { type: "changed"; songId: string; ready: boolean }
  | { type: "exported"; path: string }
  | { type: "problem"; error: AppError }
  | { type: "tuner"; midi: number | null; hz: number; level: number }
  | { type: "recording"; seconds: number; level: number }
  | { type: "recordingEnded" }
  | { type: "midi"; trigger: Trigger };

export type Format = "wav" | "flac" | "mp3";
export interface ExportOptions {
  id: string;
  mix: Mix;
  range: [number, number] | null;
  repeats: number;
  format: Format;
  label: string;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Id = { id: string };
const bytes = async (cmd: string, args: Record<string, unknown>) =>
  new Uint8Array(await invoke<ArrayBuffer>(cmd, args));

export const ipc = {
  connect(on: (e: AppEvent) => void) {
    const channel = new Channel<AppEvent>();
    channel.onmessage = on;
    return invoke<void>("connect", { channel });
  },
  songs: () => invoke<Song[]>("list_songs"),
  song: (id: string) => invoke<FullSong>("get_song", { id }),
  renameSong: (a: Id & { title: string; artist: string }) => invoke<void>("rename_song", a),
  trashSong: (id: string, on: boolean) => invoke<void>("trash_song", { id, on }),
  deleteSong: (id: string) => invoke<void>("delete_song", { id }),
  saveDoc: (id: string, doc: Doc) => invoke<Doc>("save_doc", { id, doc }),
  peaks: (id: string, part: Part) => bytes("get_peaks", { id, part }),
  noteMap: (id: string, part: Part) => bytes("get_note_map", { id, part }),
  line: (id: string, part: "vocals" | "bass") => invoke<LineNote[]>("get_line", { id, part }),
  measure: (id: string, replace: boolean) => invoke<void>("measure", { id, replace }),
  separate: (id: string) => invoke<void>("separate", { id }),
  removeStems: (id: string) => invoke<void>("remove_stems", { id }),
  cancelJob: (id: number) => invoke<void>("cancel_job", { id }),
  addSample: () => invoke<string>("add_sample"),
  plans: () => invoke<Plan[]>("list_plans"),
  savePlans: (plans: Plan[]) => invoke<void>("save_plans", { plans }),
  history: (since: number) => invoke<Practice[]>("get_history", { since }),
  clearHistory: () => invoke<void>("clear_history"),
  loadSong: (id: string) => invoke<void>("load_song", { id }),
  play: () => invoke<void>("play"),
  pause: () => invoke<void>("pause"),
  seek: (seconds: number) => invoke<void>("seek", { seconds }),
  setMix: (id: string, mix: Mix, save: boolean) => invoke<void>("set_mix", { id, mix, save }),
  setLoop: (looped: { id: string | null; name: string; start: number; end: number } | null) =>
    invoke<void>("set_loop", { looped }),
  setTrainer: (trainer: Trainer | null) => invoke<void>("set_trainer", { trainer }),
  setTone: (hz: number | null) => invoke<void>("set_tone", { hz }),
  startTuner: () => invoke<void>("start_tuner"),
  stopTuner: () => invoke<void>("stop_tuner"),
  startRecording: (from: number) => invoke<void>("start_recording", { from }),
  stopRecording: () => invoke<Take | null>("stop_recording"),
  playTake: (id: string, alone: boolean) => invoke<void>("play_take", { id, alone }),
  endTake: () => invoke<void>("end_take"),
  takePeaks: (id: string) => bytes("get_take_peaks", { id }),
  updateTake: (a: Id & { name: string; lateMs: number }) => invoke<void>("update_take", a),
  deleteTake: (id: string) => invoke<void>("delete_take", { id }),
  coach: (id: string, part: Part) => invoke<CoachOverview>("get_coach", { id, part }),
  learning: () => invoke<Learning[]>("get_learning"),
  setCoachGoal: (id: string, part: Part, goal: number) => invoke<void>("set_coach_goal", { id, part, goal }),
  startCoach: (wish: {
    id: string;
    part: Part;
    guide: Guide;
    listen: boolean;
    range: [number, number] | null;
  }) => invoke<void>("start_coach", { wish }),
  stopCoach: () => invoke<void>("stop_coach"),
  markCoach: (clean: boolean) => invoke<void>("mark_coach", { clean }),
  nextCoach: () => invoke<void>("next_coach"),
  coachSpeed: (speed: number) => invoke<void>("coach_speed", { speed }),
  clearCoach: (id: string, part: Part) => invoke<void>("clear_coach", { id, part }),
  importFiles: () => invoke<string[]>("import_files"),
  exportSong: (options: ExportOptions) => invoke<boolean>("export_song", { options }),
  exportTake: (id: string) => invoke<string | null>("export_take", { id }),
  exportAll: (withAudio: boolean) => invoke<string | null>("export_all", { withAudio }),
  moveLibrary: () => invoke<string | null>("move_library"),
  settings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  devices: () => invoke<Devices>("list_devices"),
  info: () => invoke<Info>("get_info"),
  checkUpdate: () => invoke<string | null>("check_update"),
  restart: () => invoke<void>("restart"),
  openPlace: (place: "micPrivacy" | "dataFolder" | "maker" | "source") =>
    invoke<void>("open_place", { place }),
  licences: () => invoke<string>("get_licences"),
  placeMaxButton: (rect: Rect) => invoke<void>("place_max_button", { rect }),
};
