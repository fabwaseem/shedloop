// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type FocusEvent, type KeyboardEvent, useState } from "react";

/** One Tab stop for a lane of many small things; the arrow keys walk along it. */
export function useRove(first: number | undefined) {
  const [at, setAt] = useState<number | null>(null);
  return {
    lane: {
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        const t = e.target as HTMLElement;
        if (!t.dataset.rove || e.altKey || e.ctrlKey || e.metaKey) return;
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-rove]")];
        const i = all.indexOf(t);
        const to =
          e.key === "ArrowLeft"
            ? i - 1
            : e.key === "ArrowRight"
              ? i + 1
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? all.length - 1
                  : i;
        if (to === i || !all[to]) return;
        e.preventDefault();
        all[to].focus();
      },
      onFocus(e: FocusEvent<HTMLElement>) {
        const k = (e.target as HTMLElement).dataset.rove;
        if (k) setAt(Number(k));
      },
    },
    /** Spread on each item. `keys` are the start times of what is on screen. */
    item: (key: number, keys: number[]) => ({
      "data-rove": String(key),
      tabIndex: key === (at !== null && keys.includes(at) ? at : first) ? 0 : -1,
    }),
  };
}
