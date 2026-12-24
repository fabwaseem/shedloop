// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { complain, ErrorNote, Splitter, say } from "@/components/ui/core";
import { Library } from "@/features/library/Library";
import { Plate } from "@/features/plate/Plate";
import { PlanBar, PracticePage } from "@/features/practice/Practice";
import { SettingsPage } from "@/features/settings/Settings";
import { Export, Rename, Shortcuts } from "@/features/shell/Dialogs";
import { Palette } from "@/features/shell/Palette";
import { SongPage } from "@/features/shell/SongPage";
import { StatusStrip } from "@/features/shell/StatusStrip";
import { TitleBar } from "@/features/shell/TitleBar";
import { SidePanel } from "@/features/side/Side";
import { Sheet } from "@/features/tools/Sheet";
import { Tuner } from "@/features/tools/Tuner";
import { arrived, NARROW, onKey, onTrigger } from "@/lib/actions";
import { onCoach } from "@/lib/coach";
import { type AppEvent, ipc } from "@/lib/ipc";
import { countPractice } from "@/lib/plan";
import { openSong, reload, settle, stopRecording } from "@/lib/song";
import {
  hear,
  loadSettings,
  refresh,
  saveView,
  useLive,
  useNarrow,
  useSettings,
  useSong,
  useSongs,
  useUi,
  useView,
} from "@/lib/state";

function onEvent(e: AppEvent) {
  switch (e.type) {
    case "player":
      hear(e.state);
      countPractice();
      break;
    case "jobs":
      useLive.setState({ jobs: e.jobs });
      break;
    case "changed":
      refresh("songs", "info");
      if (!e.ready) break;
      if (useSong.getState().id === e.songId) reload(e.songId).catch(complain);
      else arrived(e.songId);
      break;
    case "exported":
      say(`Saved ${e.path}`);
      break;
    case "problem":
      complain(e.error);
      refresh("songs");
      break;
    case "tuner":
      useLive.setState({ tuner: e });
      break;
    case "recording":
      if (useLive.getState().recording)
        useLive.setState({ recording: { seconds: e.seconds, level: e.level } });
      break;
    case "recordingEnded":
      complain({
        code: "microphone_lost",
        message: "The microphone was disconnected.",
        hint: "What you played until then is saved.",
      });
      stopRecording().catch(complain);
      break;
    case "coach":
      onCoach(e.view);
      break;
    case "coachLevel":
      useLive.setState({ coachLevel: e.level });
      break;
    case "midi":
      onTrigger(e.trigger);
      break;
  }
}

function useTheme() {
  const theme = useSettings((s) => s.s?.theme ?? "system");
  useEffect(() => {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const set = () => {
      const t = theme === "system" ? (dark.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = t;
      getCurrentWindow()
        .setTheme(theme === "system" ? null : theme)
        .catch(() => {});
    };
    set();
    dark.addEventListener("change", set);
    return () => dark.removeEventListener("change", set);
  }, [theme]);
}

let started = false;
export function App() {
  const [failed, setFailed] = useState<unknown>(null);
  const [ready, setReady] = useState(false);
  useTheme();
  useEffect(() => {
    window.addEventListener("keydown", onKey, true);
    const noMenu = (e: Event) => {
      if (!(e.target instanceof HTMLElement && e.target.closest("input,textarea,.readable")))
        e.preventDefault();
    };
    window.addEventListener("contextmenu", noMenu);
    const drop = getCurrentWebview().onDragDropEvent((e) =>
      useLive.setState({ dropping: e.payload.type === "enter" || e.payload.type === "over" }),
    );
    const closing = getCurrentWindow().onCloseRequested(async () => {
      const late = new Promise((r) => setTimeout(r, 3000));
      await Promise.race([Promise.allSettled([settle(), saveView()]), late]);
    });
    if (!started) {
      started = true;
      (async () => {
        await loadSettings();
        await ipc.connect(onEvent);
        const last = useView.getState().lastSong;
        setReady(true);
        const list = await ipc.songs();
        if (last && list.some((s) => s.id === last && !s.trashed)) await openSong(last);
      })()
        .catch(setFailed)
        // Shown only now, so nobody sees an empty frame.
        .finally(() =>
          getCurrentWindow()
            .show()
            .catch(() => {}),
        );
    }
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("contextmenu", noMenu);
      drop.then((f) => f()).catch(() => {});
      closing.then((f) => f()).catch(() => {});
    };
  }, []);
  const view = useView();
  const { page, drawer } = useUi();
  const narrow = useNarrow(NARROW);
  const tight = useNarrow(1000);
  const { song, doc, mix, takes, status } = useSong();
  const dropping = useLive((s) => s.dropping);
  useSongs();
  const rail = !narrow && view.showRail;
  const canSide = page === "song" && status === "ready" && song && doc;
  const side = canSide && !tight && view.showSide;
  return (
    <div className="tolex flex h-full flex-col">
      <TitleBar />
      {failed ? (
        <div className="grid flex-1 place-items-center p-8">
          <ErrorNote error={failed} onRetry={() => location.reload()} />
        </div>
      ) : (
        ready && (
          <div className="relative flex min-h-0 flex-1">
            {rail && (
              <>
                <div className="flex min-h-0 shrink-0" style={{ width: view.rail }}>
                  <Library />
                </div>
                <Splitter
                  label="Song list width"
                  side="left"
                  min={210}
                  max={420}
                  value={view.rail}
                  onChange={(rail) => useView.setState({ rail })}
                />
              </>
            )}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {page === "song" ? <SongPage /> : page === "practice" ? <PracticePage /> : <SettingsPage />}
            </div>
            {side && (
              <>
                <Splitter
                  label="Side panel width"
                  side="right"
                  min={264}
                  max={460}
                  value={view.side}
                  onChange={(side) => useView.setState({ side })}
                />
                <div className="flex min-h-0 shrink-0" style={{ width: view.side }}>
                  <SidePanel song={song} doc={doc} takes={takes} />
                </div>
              </>
            )}
            {((narrow && drawer === "library") || (tight && drawer === "side" && canSide)) && (
              <>
                <button
                  type="button"
                  aria-label="Close panel"
                  className="absolute inset-0 z-30 bg-[rgb(10_8_6/0.4)]"
                  onClick={() => useUi.setState({ drawer: null })}
                />
                <div
                  className={`tolex absolute inset-y-0 z-30 flex w-[288px] border-edge-strong shadow-[var(--float)] ${drawer === "library" ? "left-0 border-r" : "right-0 border-l"}`}
                >
                  {drawer === "library" ? (
                    <Library />
                  ) : (
                    song && doc && <SidePanel song={song} doc={doc} takes={takes} />
                  )}
                </div>
              </>
            )}
            {dropping && (
              <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-[rgb(10_8_6/0.6)]">
                <p className="tape px-6 py-3 font-semibold text-lg">Drop to add to your songs</p>
              </div>
            )}
          </div>
        )
      )}
      {page === "song" && status === "ready" && mix && (
        <>
          <PlanBar />
          <Plate mix={mix} />
        </>
      )}
      <StatusStrip />
      <Palette />
      <Shortcuts />
      <Rename />
      <Export />
      <Sheet />
      <Tuner />
    </div>
  );
}
