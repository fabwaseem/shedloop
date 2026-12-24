// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { ContextMenu as BaseContext } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentType, ReactElement, ReactNode } from "react";
import { Keys } from "./core";
import { Check, Right } from "./icons";

export type Entry =
  | "line"
  | {
      label: string;
      icon?: ComponentType<{ size?: number }>;
      keys?: string;
      run?: () => void;
      checked?: boolean;
      disabled?: boolean;
      danger?: boolean;
      items?: Entry[];
    };

const ROW =
  "flex h-7 items-center gap-2 rounded-ctl pr-2 pl-1.5 outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-brass-wash data-[popup-open]:bg-brass-wash";

function Items({ entries }: { entries: Entry[] }) {
  return entries.map((e, i) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity.
    if (e === "line") return <BaseMenu.Separator key={i} className="mx-1 my-1 h-px bg-edge" />;
    const Icon = e.icon;
    const body = (
      <>
        <span className="flex w-4 justify-center">
          {e.checked ? <Check size={14} /> : Icon && <Icon size={15} />}
        </span>
        <span className="flex-1 truncate">{e.label}</span>
      </>
    );
    if (e.items)
      return (
        <BaseMenu.SubmenuRoot key={e.label}>
          <BaseMenu.SubmenuTrigger className={ROW} disabled={e.disabled}>
            {body}
            <Right size={14} />
          </BaseMenu.SubmenuTrigger>
          <Surface entries={e.items} sub />
        </BaseMenu.SubmenuRoot>
      );
    return (
      <BaseMenu.Item
        key={e.label}
        disabled={e.disabled}
        onClick={e.run}
        className={`${ROW} ${e.danger ? "text-ruby-ink" : ""}`}
      >
        {body}
        {e.keys && <Keys of={e.keys} />}
      </BaseMenu.Item>
    );
  });
}

function Surface({ entries, sub }: { entries: Entry[]; sub?: boolean }) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="z-50" sideOffset={sub ? -2 : 4} align={sub ? "start" : undefined}>
        <BaseMenu.Popup className="floating max-h-[var(--available-height)] min-w-48 max-w-80 overflow-y-auto p-1">
          <Items entries={entries} />
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

export function Menu({ trigger, entries }: { trigger: ReactElement; entries: Entry[] }) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <Surface entries={entries} />
    </BaseMenu.Root>
  );
}

export function ContextMenu({
  entries,
  children,
  className,
}: {
  entries: () => Entry[];
  children: ReactNode;
  className?: string;
}) {
  return (
    <BaseContext.Root>
      <BaseContext.Trigger className={className}>{children}</BaseContext.Trigger>
      <LazySurface entries={entries} />
    </BaseContext.Root>
  );
}
/** Builds the entries only when the menu opens, since every line has one. */
function LazySurface({ entries }: { entries: () => Entry[] }) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="z-50">
        <BaseMenu.Popup className="floating max-h-[var(--available-height)] min-w-48 max-w-80 overflow-y-auto p-1">
          <Lazy entries={entries} />
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}
const Lazy = ({ entries }: { entries: () => Entry[] }) => <Items entries={entries()} />;
