// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { Button, dismiss, IconButton, useNotices } from "@/components/ui/core";
import { Close, Warn } from "@/components/ui/icons";
import { ipc, type Job } from "@/lib/ipc";
import { attempt } from "@/lib/song";
import { useInfo, useLive } from "@/lib/state";

export const VERB: Record<Job["kind"], string> = {
  import: "Reading",
  separate: "Separating",
  analyse: "Measuring",
  export: "Exporting",
};
export const left = (s: number) => (s < 90 ? `${Math.max(1, s)} s left` : `${Math.round(s / 60)} min left`);

function Jobs() {
  const jobs = useLive((s) => s.jobs);
  const running = jobs.filter((j) => j.progress !== null);
  const waiting = jobs.length - running.length;
  if (!jobs.length) return null;
  return (
    <div className="flex min-w-0 items-center gap-4" role="status">
      {running.slice(0, 2).map((j) => (
        <div key={j.id} className="flex min-w-0 items-center gap-2">
          <span className="truncate">
            {VERB[j.kind]} {j.title}
          </span>
          <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-edge">
            <span
              data-ink
              className="block h-full origin-left bg-brass"
              style={{ transform: `scaleX(${j.progress})` }}
            />
          </span>
          <span className="shrink-0 font-mono text-dim">
            {Math.round((j.progress ?? 0) * 100)}%{j.secondsLeft !== null && `, ${left(j.secondsLeft)}`}
          </span>
          <button
            type="button"
            className="shrink-0 rounded-ctl px-1.5 hover:bg-hover"
            aria-label={`Cancel ${VERB[j.kind].toLowerCase()} ${j.title}`}
            onClick={attempt(() => ipc.cancelJob(j.id))}
          >
            Cancel
          </button>
        </div>
      ))}
      {waiting > 0 && <span className="shrink-0 text-dim">{waiting} waiting</span>}
    </div>
  );
}

/** Messages and background work. Its own strip, so nothing is ever covered. */
export function StatusStrip() {
  const notices = useNotices((s) => s.list);
  const info = useInfo().data;
  return (
    <footer className="shrink-0 text-sm">
      {notices.map((n) => (
        <div
          key={n.id}
          role={n.error ? "alert" : "status"}
          className={`flex min-h-8 items-center gap-2 border-edge border-t px-3 py-1 ${n.error ? "bg-plate" : ""}`}
        >
          {n.error && <Warn className="text-ruby-ink" />}
          <p className="readable min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-semibold">{n.title}</span>{" "}
            {n.hint && <span className="text-dim">{n.hint}</span>}
            {!!n.earlier && <span className="text-dim"> And {n.earlier} earlier.</span>}
          </p>
          {n.action && (
            <Button
              onClick={() => {
                dismiss(n.id);
                n.action?.run();
              }}
            >
              {n.action.label}
            </Button>
          )}
          <IconButton label="Dismiss" onClick={() => dismiss(n.id)}>
            <Close size={14} />
          </IconButton>
        </div>
      ))}
      <div className="flex h-7 items-center gap-4 border-edge border-t px-3">
        <div className="min-w-0 flex-1">
          <Jobs />
        </div>
        {info?.silent && (
          <span data-testid="test-mode" className="shrink-0 text-dim">
            Test mode: sound and microphone are off
          </span>
        )}
      </div>
    </footer>
  );
}
