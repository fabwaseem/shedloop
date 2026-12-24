// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The amp's own parts: knob, bat switch, pilot jewel, tape label. */
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Tip } from "./core";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const SWEEP = 270;

/** A number shown under a knob. Click it to type. */
export function TypedValue({
  value,
  format,
  parse,
  onChange,
  label,
  width,
  disabled,
}: {
  value: number;
  format: (v: number) => string;
  parse: (s: string) => number | null;
  onChange: (v: number) => void;
  label: string;
  width: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const commit = () => {
    if (draft === null) return;
    const v = parse(draft);
    if (v === null || Number.isNaN(v)) {
      setBad(true);
      setTimeout(() => setBad(false), 700);
    } else onChange(v);
    setDraft(null);
  };
  return (
    <input
      className={`value ${bad ? "!border-ruby" : ""}`}
      style={{ width }}
      aria-label={label}
      disabled={disabled}
      value={draft ?? format(value)}
      onFocus={(e) => {
        setDraft(format(value));
        const el = e.currentTarget;
        // Selecting also focuses, so not if the player has already moved on.
        requestAnimationFrame(() => document.activeElement === el && el.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(null);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.blur());
        }
      }}
    />
  );
}

export const percent = {
  format: (v: number) => `${Math.round(v * 1000) / 10}%`,
  parse: (s: string) => {
    const n = Number.parseFloat(s.replace(",", "."));
    return Number.isFinite(n) ? n / 100 : null;
  },
};
export const whole = (unit = "", sign = false) => ({
  format: (v: number) => `${sign && v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}${unit}`,
  parse: (s: string) => {
    const n = Number.parseFloat(s.replace("−", "-").replace(",", "."));
    return Number.isFinite(n) ? Math.round(n) : null;
  },
});
export const pan = {
  format: (v: number) => (Math.abs(v) < 0.005 ? "C" : `${v < 0 ? "L" : "R"}${Math.round(Math.abs(v) * 100)}`),
  parse: (s: string) => {
    const t = s.trim().toUpperCase();
    if (/^(C|CENT(RE|ER))$/.test(t)) return 0;
    const m = t.match(/^([LR])\s*(\d+)$/);
    if (m) return ((m[1] === "L" ? -1 : 1) * Number(m[2])) / 100;
    const n = Number.parseFloat(t);
    return Number.isFinite(n) ? n / 100 : null;
  },
};

/** Drag up or down, turn the wheel, use the arrow keys, or type under it. */
export function Knob({
  value,
  min,
  max,
  step,
  big,
  reset,
  onChange,
  label,
  caption,
  size = 44,
  ticks = 11,
  format,
  parse,
  disabled,
  tint,
  centre,
  hint,
  bare,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  /** Step for Page Up and Page Down. */
  big?: number;
  reset: number;
  onChange: (v: number) => void;
  label: string;
  caption?: ReactNode;
  size?: number;
  ticks?: number;
  format: (v: number) => string;
  parse: (s: string) => number | null;
  disabled?: boolean;
  tint?: string;
  /** Where the lit arc starts, for knobs that turn both ways. */
  centre?: number;
  hint?: string;
  /** Without the typed value underneath. */
  bare?: boolean;
}) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const live = useRef({ value, onChange, disabled });
  live.current = { value, onChange, disabled };
  const settle = (v: number) => clamp(Math.round(Math.round(v / step) * step * 1e6) / 1e6, min, max);
  const fitRef = useRef(settle);
  fitRef.current = settle;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // React listens passively, which would let the page scroll as well.
    const wheel = (e: WheelEvent) => {
      if (live.current.disabled) return;
      e.preventDefault();
      live.current.onChange(fitRef.current(live.current.value + (e.deltaY < 0 ? step : -step)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [step]);
  const at = (v: number) => -SWEEP / 2 + ((clamp(v, min, max) - min) / (max - min)) * SWEEP;
  const angle = at(value);
  const r = 24;
  const point = (deg: number, rad: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(32 + Math.cos(a) * rad).toFixed(2)} ${(32 + Math.sin(a) * rad).toFixed(2)}`;
  };
  const from = at(centre ?? min);
  const [a, b] = angle < from ? [angle, from] : [from, angle];
  const knob = (
    <div
      ref={ref}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
      aria-disabled={disabled}
      style={{ width: size, height: size }}
      className="touch-none cursor-ns-resize rounded-full aria-disabled:cursor-default"
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, v: value };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const range = (max - min) / (e.shiftKey ? 900 : 180);
        const v = settle(drag.current.v + (drag.current.y - e.clientY) * range);
        if (v !== value) onChange(v);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onDoubleClick={() => !disabled && onChange(reset)}
      onKeyDown={(e) => {
        if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
        const by: Record<string, number> = {
          ArrowUp: step,
          ArrowRight: step,
          ArrowDown: -step,
          ArrowLeft: -step,
          PageUp: big ?? step * 5,
          PageDown: -(big ?? step * 5),
        };
        const d = by[e.key];
        if (d === undefined && e.key !== "Home") return;
        e.preventDefault();
        onChange(d === undefined ? reset : settle(value + d));
      }}
    >
      <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" opacity={disabled ? 0.45 : 1}>
        {Array.from({ length: ticks }, (_, i) => {
          const d = -SWEEP / 2 + (i / (ticks - 1)) * SWEEP;
          return (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: ticks never move.
              key={i}
              d={`M${point(d, 27.5)}L${point(d, 31)}`}
              stroke="var(--dim)"
              strokeWidth="1.500"
            />
          );
        })}
        {b - a > 1 && (
          <path
            d={`M${point(a, 29.2)}A29.200 29.200 0 ${b - a > 180 ? 1 : 0} 1 ${point(b, 29.2)}`}
            fill="none"
            stroke={tint ?? "var(--brass)"}
            strokeWidth="3"
          />
        )}
        <circle cx="32" cy="33.500" r={r} fill="#000" opacity="0.35" />
        <circle cx="32" cy="32" r={r} fill="#1d1a18" stroke="#000" strokeWidth="1" />
        <circle cx="32" cy="32" r={r - 0.8} fill="none" stroke="#fff" strokeOpacity="0.13" />
        {/* Fluted grip */}
        <g transform={`rotate(${angle} 32 32)`}>
          {Array.from({ length: 12 }, (_, i) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: flutes never move.
              key={i}
              d={`M${point(i * 30 + 15, 17.5)}L${point(i * 30 + 15, 22.5)}`}
              stroke="#000"
              strokeOpacity=".55"
              strokeWidth="2.600"
            />
          ))}
          <circle cx="32" cy="32" r="15.500" fill="#2c2825" />
          <circle cx="32" cy="32" r="15" fill="none" stroke="#fff" strokeOpacity="0.1" />
          <path d="M32 9.500V25" stroke="#f3e9cf" strokeWidth="3.200" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
  return (
    <div className="flex flex-col items-center">
      {caption && <span className="mb-0.5 whitespace-nowrap text-xs leading-4">{caption}</span>}
      <Tip label={hint ?? `${label}: ${format(value)}`}>{knob}</Tip>
      {!bare && (
        <TypedValue
          value={value}
          format={format}
          parse={(s) => {
            const v = parse(s);
            return v === null ? null : clamp(v, min, max);
          }}
          onChange={onChange}
          label={`${label}, typed`}
          width={Math.max(size + 6, 46)}
          disabled={disabled}
        />
      )}
    </div>
  );
}

/** A metal bat switch, up for on. */
export function Bat({
  on,
  onChange,
  label,
  caption,
  disabled,
  keys,
  hint,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  caption?: string;
  disabled?: boolean;
  keys?: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      {caption && <span className="whitespace-nowrap text-xs leading-4">{caption}</span>}
      <Tip label={hint ?? label} keys={keys}>
        <BaseSwitch.Root
          checked={on}
          onCheckedChange={onChange}
          disabled={disabled}
          aria-label={label}
          className="group flex h-8 w-7 items-center justify-center rounded-ctl hover:bg-hover disabled:opacity-45"
        >
          <svg width="22" height="30" viewBox="0 0 22 30" aria-hidden="true">
            <circle cx="11" cy="15" r="8.500" fill="#8d8579" stroke="#3b352d" />
            <circle cx="11" cy="15" r="5.300" fill="#201c19" stroke="#c9c0b0" strokeWidth=".8" />
            <g
              className="transition-transform duration-[140ms]"
              style={{ transform: `rotate(${on ? 0 : 180}deg)`, transformOrigin: "11px 15px" }}
            >
              <path
                d="M9.200 15 8.200 4.800a2.800 2.800 0 0 1 5.600 0L12.800 15z"
                fill="#e6dfd1"
                stroke="#4a4339"
                strokeWidth=".9"
              />
              <path d="M10.200 13 9.800 5" stroke="#fff" strokeWidth="1" opacity=".8" />
            </g>
          </svg>
        </BaseSwitch.Root>
      </Tip>
      {caption && (
        <span className={`text-xs leading-4 ${on ? "font-semibold text-ink" : "text-dim"}`}>
          {on ? "On" : "Off"}
        </span>
      )}
    </div>
  );
}

/** The one lit thing on the panel. */
export function Jewel({ state, size = 26 }: { state: "off" | "on" | "count" | "record"; size?: number }) {
  const lit = state !== "off";
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true" className="shrink-0">
      <circle cx="13" cy="13" r="12" fill="#a99f8d" stroke="#4a4237" />
      <circle cx="13" cy="13" r="9.600" fill="#1c0b0a" />
      <g
        style={
          state === "count" || state === "record"
            ? { animation: `blink ${state === "count" ? 0.9 : 1.2}s ease-in-out infinite` }
            : undefined
        }
      >
        <path
          d="M13 4.500 19 7l2.500 6L19 19l-6 2.500L7 19l-2.500-6L7 7z"
          fill={lit ? "var(--lamp)" : "#6b1d18"}
        />
        <path d="M13 4.500 19 7l-3 3h-6L7 7z" fill={lit ? "#ff9b8c" : "#8a2d26"} />
        <path d="m21.500 13-2.500 6-3-3v-6l3-3z" fill={lit ? "#d92c22" : "#551511"} />
        <path d="M10 10h6v6h-6z" fill={lit ? "#ffd2c4" : "#7c261f"} />
      </g>
    </svg>
  );
}
