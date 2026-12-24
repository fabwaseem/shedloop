// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { ReactNode } from "react";

/** Drawn for Shedloop on a 16 px grid with a 1.5 px pen and square joins, like panel print. */
const icon = (body: ReactNode) =>
  // biome-ignore lint/correctness/noComponentHookFactories: only called here, once per icon.
  function Icon({ size = 16, className }: { size?: number; className?: string }) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="square"
        strokeLinejoin="miter"
        aria-hidden="true"
        className={`shrink-0 ${className ?? ""}`}
      >
        {body}
      </svg>
    );
  };
const solid = (d: string) => icon(<path d={d} fill="currentColor" stroke="none" />);

export const Play = solid("M4 2.500v11l9.500-5.500z");
export const Pause = solid("M3.500 2.500h3.200v11H3.500zM9.300 2.500h3.200v11H9.300z");
export const ToTop = solid("M2.500 3h2v10h-2zM13.500 3v10l-8-5z");
export const Record = icon(<circle cx="8" cy="8" r="4.800" fill="currentColor" stroke="none" />);
export const Loop = icon(
  <>
    <path d="M2.500 3v3c0 8 11 8 11 0V3" />
    <path d="M1.200 3h2.600M12.200 3h2.600" />
  </>,
);
export const Rail = icon(<path d="M2 3h12v10H2zM6 3v10" />);
export const Side = icon(<path d="M2 3h12v10H2zM10 3v10" />);
export const Search = icon(
  <>
    <circle cx="7" cy="7" r="4.300" />
    <path d="m10.500 10.500 3 3" />
  </>,
);
export const Plus = icon(<path d="M8 3v10M3 8h10" />);
export const Minus = icon(<path d="M3 8h10" />);
export const Close = icon(<path d="m4 4 8 8M12 4l-8 8" />);
export const Check = icon(<path d="m3.200 8.500 3 3 6.600-7" />);
export const Down = icon(<path d="m4 6 4 4 4-4" />);
export const Right = icon(<path d="m6 4 4 4-4 4" />);
export const Warn = icon(<path d="M8 2.500 14 13H2zM8 6.800v2.700M8 11.300v.1" />);
export const Gear = icon(
  <>
    <circle cx="5" cy="5" r="2.300" />
    <circle cx="11" cy="11" r="2.300" />
    <path d="M9 5h5M2 11h5" />
  </>,
);
export const Bin = icon(<path d="M3 4.500h10M6.500 4V2.500h3V4M4.300 5l.6 8.500h6.200l.6-8.500" />);
export const More = icon(<path d="M3.500 8h.1M8 8h.1M12.500 8h.1" strokeWidth="2.200" />);
export const Tuner = icon(<path d="M5 2v4.500c0 4 6 4 6 0V2M8 9.500V14" />);
export const Book = icon(<path d="M3 2.500h10v11H3zM5.800 5.500h4.400M5.800 8h4.400M5.800 10.500h2.400" />);
export const Out = icon(<path d="M8 10V2.500M5 5.200l3-3 3 3M3 9.500v4h10v-4" />);
export const Print = icon(<path d="M4.500 6V2.500h7V6M4.500 11H2.500V6h11v5h-2M4.500 9.500h7v4h-7z" />);
export const Pen = icon(<path d="m3 13 .6-3L11 2.600l2.400 2.400L6 12.400z" />);
export const Undo = icon(<path d="M5.500 3 2.500 6l3 3M3 6h6.500a3.500 3.500 0 0 1 0 7H7" />);
export const Redo = icon(<path d="m10.500 3 3 3-3 3M13 6H6.500a3.500 3.500 0 0 0 0 7H9" />);
export const ZoomIn = icon(
  <>
    <circle cx="7" cy="7" r="4.300" />
    <path d="m10.500 10.500 3 3M5.200 7h3.600M7 5.200v3.600" />
  </>,
);
export const ZoomOut = icon(
  <>
    <circle cx="7" cy="7" r="4.300" />
    <path d="m10.500 10.500 3 3M5.200 7h3.600" />
  </>,
);
export const Fit = icon(<path d="M2 3v10M14 3v10M4.500 8h7M6.500 6l-2 2 2 2M9.500 6l2 2-2 2" />);
export const Wave = icon(<path d="M2 8h1.500M5 5v6M8 2.500v11M11 5v6M13 8h1" />);
export const Keys = icon(<path d="M2 3h12v10H2zM6 3v10M10 3v10M5 3v5h2V3M9 3v5h2V3" strokeWidth="1.200" />);
export const Parts = icon(<path d="M2 3.500h12M2 6.500h12M2 9.500h12M2 12.500h12" />);
