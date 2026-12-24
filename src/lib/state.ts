// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** What the window knows. The Rust side owns the data; these are its copies. */
import { QueryClient, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import {
  type AppError,
  type ChannelMix,
  type CoachView,
  type Doc,
  type Guide,
  type Info,
  ipc,
  type Job,
  type Mix,
  type Part,
  type PlayerState,
  type Settings,
  type Song,
  type Take,
} from "./ipc";

export const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: false,
      networkMode: "always",
    },
  },
});
export const useSongs = () => useQuery({ queryKey: ["songs"], queryFn: ipc.songs });
export const usePlans = () => useQuery({ queryKey: ["plans"], queryFn: ipc.plans });
export const useInfo = () => useQuery<Info>({ queryKey: ["info"], queryFn: ipc.info });
export const refresh = (...keys: string[]) => {
  for (const k of keys) client.invalidateQueries({ queryKey: [k] });
};
export const songs = () => client.getQueryData<Song[]>(["songs"]) ?? [];

/* The open song. */
export interface OpenSong {
  status: "none" | "loading" | "ready" | "error";
  error: AppError | null;
  id: string | null;
  song: Song | null;
  doc: Doc | null;
  mix: Mix | null;
  takes: Take[];
  /** The loop that repeats now. */
  loopId: string | null;
  /** The loop whose settings are shown. */
  picked: string | null;
  /** A start point waiting for its end. */
  mark: number | null;
  /** Goes up when the sound files changed, so pictures are fetched again. */
  version: number;
  /** A take that plays with the song. */
  takeId: string | null;
}
export const NO_SONG: OpenSong = {
  status: "none",
  error: null,
  id: null,
  song: null,
  doc: null,
  mix: null,
  takes: [],
  loopId: null,
  picked: null,
  mark: null,
  version: 0,
  takeId: null,
};
export const useSong = create<OpenSong>(() => NO_SONG);
export const activeLoop = (s: OpenSong) => s.doc?.loops.find((l) => l.id === s.loopId) ?? null;

/* The player. Position changes 30 times a second, so only drawings follow it closely. */
export const heard: PlayerState & { at: number } = {
  playing: false,
  countingIn: false,
  position: 0,
  speed: 1,
  passes: 0,
  training: false,
  peaks: [0, 0, 0, 0],
  at: 0,
};
interface Live {
  playing: boolean;
  countingIn: boolean;
  passes: number;
  training: boolean;
  speed: number;
  jobs: Job[];
  recording: { seconds: number; level: number } | null;
  tuner: { midi: number | null; hz: number; level: number } | null;
  dropping: boolean;
  coach: CoachView | null;
  coachLevel: number;
}
export const useLive = create<Live>(() => ({
  playing: false,
  countingIn: false,
  passes: 0,
  training: false,
  speed: 1,
  jobs: [],
  recording: null,
  tuner: null,
  dropping: false,
  coach: null,
  coachLevel: 0,
}));
export function hear(s: PlayerState) {
  Object.assign(heard, s, { at: performance.now() });
  const { playing, countingIn, passes, training, speed } = useLive.getState();
  if (
    playing !== s.playing ||
    countingIn !== s.countingIn ||
    passes !== s.passes ||
    training !== s.training ||
    speed !== s.speed
  )
    useLive.setState({
      playing: s.playing,
      countingIn: s.countingIn,
      passes: s.passes,
      training: s.training,
      speed: s.speed,
    });
  for (const f of listeners) f();
}
/** Where the song is this instant, between reports. */
export function now(): number {
  if (!heard.playing || heard.countingIn) return heard.position;
  const t = heard.position + (Math.min(120, performance.now() - heard.at) / 1000) * heard.speed;
  const l = activeLoop(useSong.getState());
  return l && heard.position < l.end && t >= l.end ? l.start + (t - l.end) : t;
}
const listeners = new Set<() => void>();
/** For readouts, which only draw again when their text changes. */
export function useHeard<T extends string | number | boolean>(read: () => T): T {
  return useSyncExternalStore((f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  }, read);
}
/** Runs on every frame while something moves, and once after each report. */
export function everyFrame(draw: () => void): () => void {
  let id = 0;
  const loop = () => {
    draw();
    id = heard.playing ? requestAnimationFrame(loop) : 0;
  };
  const kick = () => {
    if (!id) id = requestAnimationFrame(loop);
  };
  listeners.add(kick);
  kick();
  return () => {
    listeners.delete(kick);
    cancelAnimationFrame(id);
  };
}

/* Panels, pages and dialogs. */
export type Page = "song" | "practice" | "settings";
export type SettingsTab = "look" | "sound" | "pedals" | "library" | "about";
export type DialogName = "palette" | "shortcuts" | "export" | "tuner" | "sheet" | "rename" | null;
interface Ui {
  page: Page;
  dialog: DialogName;
  settingsTab: SettingsTab;
  drawer: "library" | "side" | null;
  bin: boolean;
  /** The song a dialog is about, when that is not the open one. */
  about: string | null;
  /** A note just made, waiting for the cursor. */
  freshNote: string | null;
}
export const useUi = create<Ui>(() => ({
  page: "song",
  dialog: null,
  settingsTab: "look",
  drawer: null,
  bin: false,
  about: null,
  freshNote: null,
}));
export const show = (dialog: DialogName, about: string | null = null) => useUi.setState({ dialog, about });

/* Remembered between runs. */
export type SideTab = "coach" | "loops" | "notes" | "takes" | "song";
export type Sort = "title" | "added" | "opened" | "practised";
export interface View {
  rail: number;
  side: number;
  showRail: boolean;
  showSide: boolean;
  sideTab: SideTab;
  lens: "waves" | "notes";
  notePart: "mix" | "vocals" | "drums" | "bass" | "other";
  guide: boolean;
  sort: Sort;
  lastSong: string | null;
  /** Which strings the tuner listens for. */
  tuner: string;
  /** What the coach needs to know about the player. */
  coachPart: Part;
  coachGuide: Guide;
  coachListen: boolean;
}
export const useView = create<View>(() => ({
  rail: 264,
  side: 292,
  showRail: true,
  showSide: true,
  sideTab: "coach",
  lens: "waves",
  notePart: "mix",
  guide: true,
  sort: "title",
  lastSong: null,
  tuner: "guitar",
  coachPart: "other",
  coachGuide: "quiet",
  coachListen: false,
}));

export const useSettings = create<{ s: Settings | null }>(() => ({ s: null }));
export async function loadSettings() {
  const s = await ipc.settings();
  if (s.view) useView.setState(s.view as Partial<View>);
  useSettings.setState({ s });
  useView.subscribe(() => {
    clearTimeout(viewTimer);
    viewTimer = window.setTimeout(saveView, 400);
  });
}
let viewTimer = 0;
/** Writes a changed view at once, before the window goes away. */
export async function saveView() {
  if (!viewTimer) return;
  clearTimeout(viewTimer);
  viewTimer = 0;
  await patchSettings({}).catch(() => {});
}
export async function patchSettings(p: Partial<Settings>) {
  const old = useSettings.getState().s;
  if (!old) return;
  const s = { ...old, ...p, view: { ...useView.getState() } };
  useSettings.setState({ s });
  try {
    await ipc.saveSettings(s);
  } catch (e) {
    useSettings.setState({ s: old });
    throw e;
  }
}

export const silentChannel = (m: Mix, i: number) => {
  const c = m.channels[i] as ChannelMix;
  return c.mute || (!c.solo && m.channels.some((x) => x.solo));
};

export function useNarrow(below = 1180): boolean {
  return useSyncExternalStore(
    (f) => {
      window.addEventListener("resize", f);
      return () => window.removeEventListener("resize", f);
    },
    () => window.innerWidth < below,
  );
}
