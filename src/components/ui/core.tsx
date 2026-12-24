// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Tooltip } from "@base-ui/react/tooltip";
import { type ComponentProps, type ReactElement, type ReactNode, useId, useRef } from "react";
import { create } from "zustand";
import { toError } from "@/lib/ipc";
import { mac } from "@/lib/os";
import { Check, Close, Down, Warn } from "./icons";

type Tone = "plain" | "primary" | "quiet" | "danger";
const TONES: Record<Tone, string> = {
  plain: "bg-plate border-edge-strong text-ink enabled:hover:bg-hover enabled:active:bg-press",
  primary:
    "bg-brass border-brass text-on-brass font-medium enabled:hover:brightness-110 enabled:active:brightness-95",
  quiet:
    "border-transparent text-ink enabled:hover:bg-hover enabled:active:bg-press data-[popup-open]:bg-press",
  danger: "bg-plate border-edge-strong text-ruby-ink enabled:hover:bg-hover enabled:active:bg-press",
};

export function Button({
  tone = "plain",
  big,
  className = "",
  ...p
}: ComponentProps<"button"> & { tone?: Tone; big?: boolean }) {
  return (
    <button
      type="button"
      {...p}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-ctl border font-sans text-base disabled:opacity-50 ${big ? "h-8 px-3.5" : "h-7 px-2.5"} ${TONES[tone]} ${className}`}
    />
  );
}

export function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="z-50">
          <Tooltip.Popup className="floating flex items-center gap-2 px-2 py-1 text-sm text-ink">
            {label}
            {keys && <Keys of={keys} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function IconButton({
  label,
  keys,
  className = "",
  children,
  ...p
}: ComponentProps<"button"> & { label: string; keys?: string }) {
  return (
    <Tip label={label} keys={keys}>
      <button
        type="button"
        aria-label={label}
        {...p}
        className={`inline-flex size-7 shrink-0 items-center justify-center rounded-ctl text-ink enabled:hover:bg-hover enabled:active:bg-press disabled:opacity-40 aria-pressed:bg-brass-wash aria-pressed:text-ink data-[popup-open]:bg-press ${className}`}
      >
        {children}
      </button>
    </Tip>
  );
}

const MAC: Record<string, string> = { Ctrl: "⌘", Shift: "⇧", Alt: "⌥" };
export function Keys({ of }: { of: string }) {
  if (mac) of = of === "Ctrl Y" ? "Shift Ctrl Z" : of;
  return (
    <span className="flex gap-0.5 text-xs text-dim">
      {of.split(" ").map((k) => (
        <kbd key={k} className="rounded-[2px] border border-edge bg-well px-1 font-sans leading-4">
          {(mac && MAC[k]) || k}
        </kbd>
      ))}
    </span>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  width = 460,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  width?: number;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <BaseDialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-[rgb(10_16_24/0.35)] transition-opacity duration-[140ms] data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <BaseDialog.Popup
          ref={popup}
          initialFocus={() =>
            popup.current?.querySelector<HTMLElement>("[data-focus]") ??
            popup.current?.querySelector<HTMLElement>("input, [data-footer] button") ??
            true
          }
          data-modal
          style={{ width }}
          className="floating fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100vh-72px)] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col"
        >
          <div className="flex items-start gap-3 px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <BaseDialog.Title className="font-semibold text-md leading-6">{title}</BaseDialog.Title>
              {description && (
                <BaseDialog.Description className="mt-1 text-dim">{description}</BaseDialog.Description>
              )}
            </div>
            <BaseDialog.Close
              aria-label="Close"
              className="-mt-0.5 -mr-2 inline-flex size-7 items-center justify-center rounded-ctl hover:bg-hover"
            >
              <Close />
            </BaseDialog.Close>
          </div>
          {children && (
            <div
              // biome-ignore lint/a11y/noNoninteractiveTabindex: long text has to scroll by keyboard.
              tabIndex={0}
              className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 focus-visible:-outline-offset-2"
            >
              {children}
            </div>
          )}
          {footer && (
            <div data-footer className="flex justify-end gap-2 border-edge border-t px-5 py-3">
              {footer}
            </div>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
}
export function Select<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
  className = "",
}: {
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <BaseSelect.Root
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(v) => v !== null && onChange(v as T)}
    >
      <BaseSelect.Trigger
        aria-label={label}
        className={`field flex items-center justify-between gap-2 text-left data-[disabled]:opacity-50 ${className}`}
      >
        <BaseSelect.Value className="truncate" />
        <BaseSelect.Icon className="text-dim">
          <Down size={14} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="z-50" sideOffset={4} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="floating max-h-[min(360px,var(--available-height))] min-w-[var(--anchor-width)] overflow-y-auto p-1">
            {options.map((o) => (
              <BaseSelect.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="flex min-h-7 items-center gap-2 rounded-ctl py-1 pr-3 pl-1.5 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-brass-wash"
              >
                <span className="w-4">
                  <BaseSelect.ItemIndicator>
                    <Check size={14} />
                  </BaseSelect.ItemIndicator>
                </span>
                <BaseSelect.ItemText>{o.label}</BaseSelect.ItemText>
                {o.hint && <span className="ml-auto pl-4 text-dim text-sm">{o.hint}</span>}
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  disabled,
  className = "",
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the Base UI checkbox renders the input inside.
    <label className={`flex items-start gap-2 ${disabled ? "opacity-50" : ""} ${className}`}>
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={label}
        className="mt-px inline-flex size-4 shrink-0 items-center justify-center rounded-[2px] border border-edge-strong bg-well text-on-brass data-[checked]:border-brass data-[checked]:bg-brass"
      >
        <BaseCheckbox.Indicator>
          <Check size={12} />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      {children && <span className="min-w-0">{children}</span>}
    </label>
  );
}

/** A labelled control. The label is wired to the input it wraps. */
export function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-dim text-sm">{hint}</p>}
    </div>
  );
}

export function ErrorNote({
  error,
  onRetry,
  children,
}: {
  error: unknown;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const e = toError(error);
  return (
    <div role="alert" className="flex gap-2.5 rounded-ctl border border-edge-strong bg-plate px-3 py-2.5">
      <Warn className="mt-px text-ruby-ink" />
      <div className="readable min-w-0 flex-1">
        <p className="font-medium">{e.message}</p>
        <p className="text-dim">{e.hint}</p>
        {(onRetry || children) && (
          <div className="mt-2 flex gap-2">
            {onRetry && <Button onClick={onRetry}>Try again</Button>}
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

export function Progress({ value, label }: { value: number | null; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      className="h-1 overflow-hidden rounded-full bg-edge"
    >
      <div
        data-ink
        className={`h-full origin-left bg-brass transition-transform duration-200 ${value === null ? "animate-pulse" : ""}`}
        style={{ transform: `scaleX(${value ?? 0.12})` }}
      />
    </div>
  );
}

/** A draggable edge between two panes. Arrow keys work too. */
export function Splitter({
  value,
  onChange,
  min,
  max,
  side,
  label,
  className = "",
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  /** Which side of the handle the sized pane is on. */
  side: "left" | "right";
  label: string;
  className?: string;
}) {
  const from = useRef<{ x: number; v: number } | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v)));
  const sign = side === "left" ? 1 : -1;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an hr cannot be an adjustable splitter.
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`relative z-10 w-px shrink-0 cursor-col-resize bg-edge transition-colors hover:bg-dim active:bg-brass before:absolute before:inset-y-0 before:-left-1 before:w-[9px] focus-visible:bg-brass ${className}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, v: value };
      }}
      onPointerMove={(e) => {
        if (from.current) onChange(clamp(from.current.v + (e.clientX - from.current.x) * sign));
      }}
      onPointerUp={() => {
        from.current = null;
      }}
      onKeyDown={(e) => {
        const d = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
        if (d) {
          e.preventDefault();
          onChange(clamp(value + d * sign));
        }
      }}
    />
  );
}

/* Messages have a strip of their own at the foot of the window, so they never cover anything. */
export interface Notice {
  id: number;
  title: string;
  hint?: string;
  /** Problems before this one that no longer fit. */
  earlier?: number;
  error?: boolean;
  action?: { label: string; run: () => void };
}
export const useNotices = create<{ list: Notice[] }>(() => ({ list: [] }));
export const dismiss = (id: number) =>
  useNotices.setState((s) => ({ list: s.list.filter((n) => n.id !== id) }));
let count = 0;
function post(n: Omit<Notice, "id">, ms: number) {
  const id = ++count;
  useNotices.setState((s) => {
    // One plain message at a time, so an old Undo never outlives the thing it would undo.
    const list = [...s.list.filter((o) => (n.error ? o.title !== n.title : o.error)), { ...n, id }];
    const cut = list.slice(0, -3);
    const kept = list.slice(-3);
    const first = kept[0];
    if (first && cut.length)
      kept[0] = { ...first, earlier: cut.reduce((k, o) => k + 1 + (o.earlier ?? 0), first.earlier ?? 0) };
    return { list: kept };
  });
  setTimeout(() => dismiss(id), ms);
}
export function say(title: string, action?: Notice["action"]) {
  post({ title, action }, action ? 9000 : 4500);
}
export function complain(error: unknown) {
  const e = toError(error);
  if (e.code === "cancelled") return;
  post({ title: e.message, hint: e.hint, error: true }, 14_000);
}
