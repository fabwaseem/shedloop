// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The control panel along the foot of the amp. */
import { useEffect, useRef } from "react";
import { Tip } from "@/components/ui/core";
import { Loop, Pause, Play, ToTop } from "@/components/ui/icons";
import { Bat, Jewel, Knob, pan, percent, whole } from "@/components/ui/panel";
import { barBeat, time } from "@/lib/grid";
import type { ChannelMix, Mix } from "@/lib/ipc";
import { setChannel, setMix, toggleLoop, togglePlay, toggleRecording, toTop } from "@/lib/song";
import { everyFrame, heard, now, silentChannel, useHeard, useLive, useSong } from "@/lib/state";
import { PARTS } from "../stage/Stage";

function Clock() {
  const t = useHeard(() => time(now(), true));
  const doc = useSong((s) => s.doc);
  const bar = useHeard(() => (doc?.analysis.beats.length ? barBeat(doc.analysis, now()) : ""));
  const length = useSong((s) => s.song?.seconds ?? 0);
  return (
    <div className="flex w-full items-baseline justify-between font-mono">
      <span className="font-medium text-md" data-testid="clock">
        {t}
      </span>
      <span className="text-dim text-xs" title="Bar and beat">
        {bar ? `bar ${bar}` : `of ${time(length)}`}
      </span>
    </div>
  );
}

const ROUND =
  "inline-flex items-center justify-center rounded-ctl border border-edge-strong bg-well hover:bg-hover active:bg-press disabled:opacity-45";
function Transport() {
  const { playing, countingIn, recording } = useLive();
  const loop = useSong((s) => !!s.loopId);
  const jewel = recording ? "record" : countingIn ? "count" : playing ? "on" : "off";
  return (
    <div className="flex w-[176px] shrink-0 flex-col justify-center gap-2">
      <div className="flex items-center gap-1.5">
        <Jewel state={jewel} />
        <Tip label="Back to the top" keys="Home">
          <button type="button" aria-label="Back to the top" className={`${ROUND} h-10 w-8`} onClick={toTop}>
            <ToTop />
          </button>
        </Tip>
        <Tip label={recording ? "Stop recording" : playing ? "Pause" : "Play"} keys="Space">
          <button
            type="button"
            aria-label={playing ? "Pause" : "Play"}
            data-testid="play"
            className={`${ROUND} h-10 flex-1`}
            onClick={togglePlay}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
        </Tip>
        <Tip label={loop ? "Loop off" : "Loop on"} keys="L">
          <button
            type="button"
            aria-label="Loop"
            aria-pressed={loop}
            className={`${ROUND} h-10 w-8 aria-pressed:border-brass aria-pressed:bg-brass-wash`}
            onClick={toggleLoop}
          >
            <Loop />
          </button>
        </Tip>
        <Tip label={recording ? "Stop recording" : "Record yourself over the song"} keys="R">
          <button
            type="button"
            aria-label={recording ? "Stop recording" : "Record yourself"}
            aria-pressed={!!recording}
            className={`${ROUND} h-10 w-8`}
            onClick={toggleRecording}
          >
            <span data-ink className={recording ? "size-2.5 bg-ruby" : "size-3 rounded-full bg-ruby"} />
          </button>
        </Tip>
      </div>
      <Clock />
    </div>
  );
}

function Meter({ i, color }: { i: number; color: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const level = useRef(0);
  useEffect(
    () =>
      everyFrame(() => {
        // Falls gently, so short hits can still be seen.
        level.current = Math.max(heard.playing ? (heard.peaks[i] ?? 0) : 0, level.current * 0.9);
        if (ref.current)
          ref.current.style.transform = `scaleY(${Math.min(1, level.current ** 0.6).toFixed(3)})`;
      }),
    [i],
  );
  return (
    <div
      data-ink
      className="h-[42px] w-1 overflow-hidden rounded-[1px] bg-well outline outline-edge"
      aria-hidden="true"
    >
      <div
        ref={ref}
        className="h-full w-full origin-bottom"
        style={{ background: `var(${color})`, transform: "scaleY(0)" }}
      />
    </div>
  );
}

const TOGGLE =
  "size-6 rounded-ctl border border-edge-strong bg-well text-center font-semibold text-xs leading-4 hover:bg-hover disabled:opacity-45";
function Channel({ i, c, mix, off }: { i: number; c: ChannelMix; mix: Mix; off: boolean }) {
  const p = PARTS[i] as (typeof PARTS)[number];
  const quiet = silentChannel(mix, i);
  return (
    <fieldset className="flex w-[86px] shrink-0 flex-col items-center" disabled={off} aria-label={p.name}>
      <span className="mb-0.5 flex items-center gap-1 text-xs leading-4">
        <span data-ink className="size-2 border border-ink/50" style={{ background: `var(${p.color})` }} />
        <span className={quiet && !off ? "text-dim line-through" : ""}>{p.name}</span>
      </span>
      <div className="flex items-start gap-1">
        <Meter i={i} color={p.color} />
        <Knob
          label={`${p.name} level`}
          value={c.level}
          min={0}
          max={1.5}
          step={0.02}
          big={0.1}
          reset={1}
          size={42}
          tint={`var(${p.color})`}
          {...percent}
          onChange={(level) => setChannel(i, { level })}
          disabled={off}
        />
        <div className="flex flex-col items-center">
          <Tip label={`${c.mute ? "Unmute" : "Mute"} ${p.name.toLowerCase()}`} keys={String(i + 1)}>
            <button
              type="button"
              aria-label={`Mute ${p.name}`}
              aria-pressed={c.mute}
              disabled={off}
              className={`${TOGGLE} aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-well`}
              onClick={() => setChannel(i, { mute: !c.mute })}
            >
              M
            </button>
          </Tip>
          <Tip label={`${c.solo ? "End solo of" : "Solo"} ${p.name.toLowerCase()}`} keys={`Shift ${i + 1}`}>
            <button
              type="button"
              aria-label={`Solo ${p.name}`}
              aria-pressed={c.solo}
              disabled={off}
              className={`${TOGGLE} aria-pressed:border-brass aria-pressed:bg-brass aria-pressed:text-on-brass`}
              onClick={() => setChannel(i, { solo: !c.solo })}
            >
              S
            </button>
          </Tip>
          <Knob
            label={`${p.name} pan`}
            hint={`Pan: ${pan.format(c.pan)}`}
            value={c.pan}
            min={-1}
            max={1}
            step={0.05}
            big={0.25}
            reset={0}
            centre={0}
            size={24}
            ticks={3}
            {...pan}
            onChange={(v) => setChannel(i, { pan: v })}
            disabled={off}
            bare
          />
        </div>
      </div>
    </fieldset>
  );
}

const Rule = () => <div className="mx-0.5 w-px shrink-0 self-stretch bg-edge" />;
export function Plate({ mix }: { mix: Mix }) {
  const none = useSong((s) => s.song?.stems === "none");
  const beats = useSong((s) => (s.doc?.analysis.beats.length ?? 0) > 1);
  const training = useLive((s) => s.training);
  const live = useLive((s) => s.speed);
  const coach = useLive((s) => s.coach?.speed);
  return (
    <section
      aria-label="Controls"
      className="piping-t flex h-[108px] shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden bg-plate px-3 min-[1280px]:gap-3"
    >
      <Transport />
      <Rule />
      <Knob
        label="Speed"
        caption={coach ? "Coach" : training ? "Trainer" : "Speed"}
        value={coach ?? (training ? live : mix.speed)}
        min={0.25}
        max={2}
        step={0.01}
        big={0.05}
        reset={1}
        centre={1}
        size={50}
        {...percent}
        onChange={(speed) => setMix({ speed })}
        hint={
          coach
            ? "The coach sets the speed. Turn this to choose another."
            : training
              ? "The trainer sets the speed. Turn this to take over."
              : "Speed. Double-click for 100%."
        }
      />
      <Knob
        label="Pitch"
        caption="Pitch"
        value={mix.semitones}
        min={-12}
        max={12}
        step={1}
        big={12}
        reset={0}
        centre={0}
        size={50}
        ticks={13}
        {...whole(" st", true)}
        onChange={(semitones) => setMix({ semitones })}
        hint="Pitch in semitones. Double-click for the original."
      />
      <Knob
        label="Fine tune"
        caption="Fine"
        value={mix.cents}
        min={-100}
        max={100}
        step={1}
        big={10}
        reset={0}
        centre={0}
        size={50}
        {...whole(" ct", true)}
        onChange={(cents) => setMix({ cents })}
        hint="Fine tuning in cents, to match an old recording."
      />
      <Rule />
      <Tip label={none ? "Separate the song to mix its parts" : "Mixer"}>
        <div className="flex">
          {mix.channels.map((c, i) => (
            <Channel key={PARTS[i]?.id} i={i} c={c} mix={mix} off={none} />
          ))}
        </div>
      </Tip>
      <Rule />
      <Bat
        label="Metronome"
        caption="Click"
        on={mix.click}
        onChange={(click) => setMix({ click })}
        keys="M"
        disabled={!beats}
        hint={beats ? "Metronome" : "No beat was found to click along with. Set a tempo under Song."}
      />
      <Knob
        label="Metronome level"
        caption="Level"
        value={mix.clickLevel}
        min={0}
        max={1}
        step={0.02}
        big={0.1}
        reset={0.6}
        size={38}
        {...percent}
        onChange={(clickLevel) => setMix({ clickLevel })}
        disabled={!beats}
      />
      <Bat
        label="Count-in"
        caption="Count-in"
        on={mix.countIn}
        onChange={(countIn) => setMix({ countIn })}
        keys="C"
      />
      <span className="min-w-0 flex-1" />
      <Rule />
      <Knob
        label="Volume"
        caption="Volume"
        value={mix.master}
        min={0}
        max={1.5}
        step={0.02}
        big={0.1}
        reset={0.8}
        size={50}
        {...percent}
        onChange={(master) => setMix({ master })}
      />
    </section>
  );
}
