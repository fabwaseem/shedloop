// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Button, Checkbox, Dialog, ErrorNote, Keys, Select, say } from "@/components/ui/core";
import { TypedValue } from "@/components/ui/panel";
import { ACTIONS, type Action, learn, savePatch } from "@/lib/actions";
import { ipc, type Settings, type Trigger } from "@/lib/ipc";
import { attempt } from "@/lib/song";
import { refresh, type SettingsTab, show, useInfo, useSettings, useUi } from "@/lib/state";
import { Mark } from "../shell/TitleBar";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "look", label: "Appearance" },
  { id: "sound", label: "Sound" },
  { id: "pedals", label: "Pedals" },
  { id: "library", label: "Library and data" },
  { id: "about", label: "About" },
];
function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] items-start gap-6 border-edge border-b py-3">
      <div>
        <p className="font-semibold">{label}</p>
        {hint && <p className="text-dim">{hint}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}
const useDevices = () => useQuery({ queryKey: ["devices"], queryFn: ipc.devices, staleTime: 0 });

function Look({ s }: { s: Settings }) {
  return (
    <Row label="Finish" hint="The speaker cloth stays dark in both, so the waveform always reads the same.">
      <div role="radiogroup" aria-label="Finish" className="flex gap-2">
        {(
          [
            ["system", "Match system", "linear-gradient(135deg,#dccfb2 50%,#191715 50%)"],
            ["light", "Blonde", "#dccfb2"],
            ["dark", "Black panel", "#191715"],
          ] as const
        ).map(([v, l, bg]) => (
          // biome-ignore lint/a11y/useSemanticElements: a pictured choice.
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={s.theme === v}
            onClick={() => savePatch({ theme: v })}
            className="grid w-[92px] justify-items-center gap-1 rounded-ctl border border-transparent p-1.5 hover:bg-hover aria-checked:border-brass aria-checked:bg-plate"
          >
            <span
              className="grid h-11 w-full place-items-center rounded-ctl border border-edge-strong"
              style={{ background: bg }}
            >
              <span
                className="h-5 w-11 border border-[#d9cdb0]"
                style={{ background: v === "light" ? "#351618" : "#100f0d" }}
              />
            </span>
            {l}
          </button>
        ))}
      </div>
    </Row>
  );
}

function Sound({ s }: { s: Settings }) {
  const d = useDevices();
  const pick = (
    list: { id: string; name: string; isDefault: boolean }[] | undefined,
    chosen: string | null,
  ) => {
    const std = list?.find((x) => x.isDefault);
    return [
      { value: "", label: std ? `System default (${std.name})` : "System default" },
      ...(chosen && list && !list.some((x) => x.id === chosen)
        ? [{ value: chosen, label: "Not connected now" }]
        : []),
      ...(list ?? []).map((x) => ({ value: x.id, label: x.name })),
    ];
  };
  return (
    <>
      {d.isError && <ErrorNote error={d.error} onRetry={() => d.refetch()} />}
      <Row label="Play through" hint="If the chosen device is unplugged, sound moves to the system default.">
        <Select
          label="Play through"
          value={s.output ?? ""}
          onChange={(v) => savePatch({ output: v || null })}
          options={pick(d.data?.outputs, s.output)}
        />
      </Row>
      <Row
        label="Microphone or instrument input"
        hint="Used by the tuner and by recording, and only while one of them is open."
      >
        <Select
          label="Microphone"
          value={s.microphone ?? ""}
          onChange={(v) => savePatch({ microphone: v || null })}
          options={pick(d.data?.microphones, s.microphone)}
        />
      </Row>
      <Row
        label="Sound kept ready"
        hint="Raise this if playback crackles. Lower it for knobs and pedals that react faster."
      >
        <TypedValue
          label="Sound kept ready"
          width={74}
          value={s.readyMs}
          format={(v) => `${v} ms`}
          parse={(x) => {
            const v = Number.parseInt(x, 10);
            return Number.isFinite(v) ? Math.min(200, Math.max(20, v)) : null;
          }}
          onChange={(readyMs) => readyMs !== s.readyMs && savePatch({ readyMs })}
        />
      </Row>
      <Row
        label="Recordings arrive late by"
        hint="New takes start with this shift. To find it, record yourself tapping along with the metronome, then adjust that take until the taps line up, and enter its number here."
      >
        <TypedValue
          label="Recordings arrive late by"
          width={74}
          value={s.lateMs}
          format={(v) => `${Math.round(v)} ms`}
          parse={(x) => {
            const v = Number.parseFloat(x.replace("−", "-"));
            return Number.isFinite(v) ? Math.min(1000, Math.max(-500, v)) : null;
          }}
          onChange={(lateMs) => lateMs !== s.lateMs && savePatch({ lateMs })}
        />
      </Row>
    </>
  );
}

const said = (t: Trigger) =>
  `${t.kind === "control" ? "Control" : t.kind === "note" ? "Note" : "Program"} ${t.number}`;
function Pedals({ s }: { s: Settings }) {
  const d = useDevices();
  const [teach, setTeach] = useState<Action | null>(null);
  useEffect(() => {
    if (!teach) return;
    learn(({ key, trigger }) => {
      setTeach(null);
      const now = useSettings.getState().s;
      if (!now || (!key && !trigger)) return;
      // One press does one thing.
      const keys = Object.fromEntries(
        Object.entries(now.pedalKeys).filter(([id, k]) => k !== key && !(key && id === teach.id)),
      );
      const map = Object.fromEntries(
        Object.entries(now.midiMap).filter(
          ([id, t]) =>
            !(trigger && (id === teach.id || (t.kind === trigger.kind && t.number === trigger.number))),
        ),
      );
      if (key) keys[teach.id] = key;
      if (trigger) map[teach.id] = trigger;
      savePatch({ pedalKeys: keys, midiMap: map });
    });
    return () => learn(null);
  }, [teach]);
  return (
    <>
      <Row
        label="MIDI pedal"
        hint="Pedals that act as a keyboard need no choice here. Just teach them below."
      >
        <Select
          label="MIDI pedal"
          value={s.midiDevice ?? ""}
          onChange={(v) => savePatch({ midiDevice: v || null })}
          options={[
            { value: "", label: "None" },
            ...(s.midiDevice && !d.data?.midi.includes(s.midiDevice)
              ? [{ value: s.midiDevice, label: `${s.midiDevice} (not connected)` }]
              : []),
            ...(d.data?.midi ?? []).map((m) => ({ value: m, label: m })),
          ]}
        />
        <Button
          tone="quiet"
          onClick={() => {
            savePatch({ midiDevice: s.midiDevice });
            d.refetch();
          }}
        >
          Look again
        </Button>
      </Row>
      <p className="py-3 text-dim">
        Press Teach, then the pedal. A pedal press also works while a text field has no focus, exactly like a
        key.
      </p>
      <table className="w-full">
        <tbody>
          {ACTIONS.filter((a) => a.pedal).map((a) => {
            const key = s.pedalKeys[a.id];
            const midi = s.midiMap[a.id];
            return (
              <tr key={a.id} className="border-edge border-t">
                <td className="py-1">{a.label}</td>
                <td className="w-56 py-1 text-right">
                  {teach?.id === a.id ? (
                    <span className="font-semibold" role="status">
                      Press the pedal now. Esc cancels.
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      {midi && <span className="font-mono text-sm">{said(midi)}</span>}
                      {key && <Keys of={key} />}
                    </span>
                  )}
                </td>
                <td className="w-40 whitespace-nowrap py-1 text-right">
                  {(key || midi) && (
                    <Button
                      tone="quiet"
                      aria-label={`Clear ${a.label}`}
                      onClick={() => {
                        const { [a.id]: _k, ...pedalKeys } = s.pedalKeys;
                        const { [a.id]: _m, ...midiMap } = s.midiMap;
                        savePatch({ pedalKeys, midiMap });
                      }}
                    >
                      Clear
                    </Button>
                  )}
                  <Button
                    className="ml-1"
                    aria-label={`Teach ${a.label}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setTeach(teach?.id === a.id ? null : a);
                    }}
                  >
                    {teach?.id === a.id ? "Cancel" : "Teach"}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
function Data({ s }: { s: Settings }) {
  const info = useInfo();
  const [audio, setAudio] = useState(false);
  const [busy, setBusy] = useState("");
  const [moved, setMoved] = useState<string | null>(null);
  const run = (what: string, f: () => Promise<unknown>) =>
    attempt(async () => {
      setBusy(what);
      try {
        await f();
      } finally {
        setBusy("");
      }
    });
  return (
    <>
      <Row label="Separate new songs" hint="Starts as soon as a song is added.">
        <Checkbox
          checked={s.separateOnImport}
          onChange={(separateOnImport) => savePatch({ separateOnImport })}
        >
          Separate when I add a song
        </Checkbox>
      </Row>
      <Row
        label="Where your songs are kept"
        hint={
          <>
            <span className="readable [overflow-wrap:anywhere]">{info.data?.dataDir}</span>
            <br />
            {info.data &&
              `${size(info.data.dataBytes)} used${info.data.freeBytes ? `, ${size(info.data.freeBytes)} free on this disk` : ""}. A separated song takes about 50 MB a minute.`}
          </>
        }
      >
        <Button onClick={attempt(() => ipc.openPlace("dataFolder"))}>Open folder</Button>
        <Button
          disabled={!!busy}
          onClick={run("move", async () => {
            const p = await ipc.moveLibrary();
            if (p) setMoved(p);
          })}
        >
          {busy === "move" ? "Copying" : "Move"}
        </Button>
      </Row>
      <Row
        label="Export everything"
        hint="A zip with your loops, sections, chords, notes, plans and history as readable JSON, and your takes as WAV."
      >
        <Checkbox checked={audio} onChange={setAudio}>
          Include songs and parts
        </Checkbox>
        <Button
          disabled={!!busy}
          onClick={run("export", async () => {
            const p = await ipc.exportAll(audio);
            if (p) say(`Saved ${p}`);
          })}
        >
          {busy === "export" ? "Exporting" : "Export"}
        </Button>
      </Row>
      <Dialog
        open={!!moved}
        onClose={() => {}}
        title="Your library is copied"
        description={`Shedloop will use ${moved} after a restart. The old folder is still there. Delete it yourself once you have checked that all is well.`}
        footer={
          <Button tone="primary" data-focus onClick={() => ipc.restart()}>
            Restart Shedloop
          </Button>
        }
      />
    </>
  );
}

function Web({ to, children }: { to: "maker" | "source"; children: ReactNode }) {
  return (
    <button
      type="button"
      title="Opens in your browser"
      className="rounded-ctl text-ink underline underline-offset-2 hover:text-dim"
      onClick={attempt(() => ipc.openPlace(to))}
    >
      {children}
    </button>
  );
}
function About() {
  const info = useInfo().data;
  const l = useQuery({ queryKey: ["licences"], queryFn: ipc.licences });
  const [asked, setAsked] = useState("");
  return (
    <div className="grid gap-5 py-3">
      <div className="flex items-center gap-3">
        <Mark size={40} />
        <div>
          <p className="font-semibold text-md">Shedloop {info?.version}</p>
          <p className="text-dim">
            Everything runs on this computer. Shedloop never sends your music, practice or recordings
            anywhere.
          </p>
          <p className="mt-1 text-dim">
            Made by Waseem Anjum, <Web to="maker">fabwaseem.com</Web>. Copyright © 2026 Waseem Anjum.
          </p>
          <p className="mt-1 text-dim">
            Free and open source under the GNU Affero General Public License, version 3 only.{" "}
            <Web to="source">Source code</Web>
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button onClick={() => show("shortcuts")}>Keyboard shortcuts</Button>
        {info?.updatesEnabled ? (
          <Button
            onClick={attempt(async () => {
              setAsked("Checking");
              try {
                const v = await ipc.checkUpdate();
                setAsked(v ? `Version ${v} is ready. Restart to use it.` : "You have the newest version.");
              } catch (e) {
                setAsked("");
                throw e;
              }
            })}
          >
            Check for updates
          </Button>
        ) : (
          <span className="text-dim">This version does not check for updates.</span>
        )}
        <span role="status">{asked}</span>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Licences of Shedloop and the parts inside</h3>
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: long text has to scroll by keyboard.
          tabIndex={0}
          className="readable h-72 overflow-y-auto whitespace-pre-wrap rounded-ctl border border-edge bg-well p-3 font-mono text-sm"
        >
          {l.data ?? ""}
        </pre>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const tab = useUi((u) => u.settingsTab);
  const s = useSettings((x) => x.s);
  useEffect(() => {
    if (tab === "library") refresh("info");
  }, [tab]);
  if (!s) return null;
  return (
    <main className="flex min-h-0 flex-1 border-edge border-t">
      <div className="w-44 shrink-0 border-edge border-r p-3">
        <h1 className="mb-3 px-2 font-semibold text-lg">Settings</h1>
        <div role="tablist" aria-orientation="vertical" aria-label="Settings">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => useUi.setState({ settingsTab: t.id })}
              onKeyDown={(e) => {
                const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                if (!d) return;
                e.preventDefault();
                const n = (i + d + TABS.length) % TABS.length;
                useUi.setState({ settingsTab: (TABS[n] as (typeof TABS)[number]).id });
                e.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[role=tab]")[n]?.focus();
              }}
              className="flex h-8 w-full items-center rounded-ctl px-2 text-left hover:bg-hover aria-selected:bg-plate aria-selected:font-semibold"
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div
        className="min-w-0 flex-1 overflow-y-auto px-6 py-4"
        role="tabpanel"
        aria-label={TABS.find((t) => t.id === tab)?.label}
      >
        <div className="max-w-[760px]">
          {tab === "look" && <Look s={s} />}
          {tab === "sound" && <Sound s={s} />}
          {tab === "pedals" && <Pedals s={s} />}
          {tab === "library" && <Data s={s} />}
          {tab === "about" && <About />}
        </div>
      </div>
    </main>
  );
}
