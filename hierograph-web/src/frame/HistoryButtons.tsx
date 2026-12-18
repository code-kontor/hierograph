import { useRouter } from "@tanstack/react-router";
import { Redo2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";

import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";

// The router's position in the browser history (its `__TSR_index`).
function historyIndex(state: unknown): number {
  const index = (state as { __TSR_index?: unknown } | undefined)?.__TSR_index;
  return typeof index === "number" ? index : 0;
}

type HistoryPosition = { index: number; top: number };

// Where the page stands in its history, and the furthest entry Forward
// reaches: a new entry drops the entries after it. The entries after it before a reload are unknown.
function useHistoryPosition(): HistoryPosition {
  const router = useRouter();
  const [position, setPosition] = useState<HistoryPosition>(() => {
    const index = historyIndex(router.history.location.state);
    return { index, top: index };
  });
  useEffect(
    () =>
      router.history.subscribe(({ location, action }) => {
        const index = historyIndex(location.state);
        setPosition((current) => ({
          index,
          top: action.type === "PUSH" ? index : Math.max(current.top, index),
        }));
      }),
    [router],
  );
  return position;
}

// Undo and redo in the header: the browser's Back and Forward over the
// URL's state, in which every change the user makes is an entry of its own
// (what the page writes on its own completes the entry it follows).
export function HistoryButtons() {
  const router = useRouter();
  const { index, top } = useHistoryPosition();
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Undo"
        title="Undo: back to the state before (Back)"
        disabled={index <= 0}
        onClick={() => router.history.back()}
        className={ghostIconTriggerClassName}
      >
        <Undo2 aria-hidden className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Redo"
        title="Redo: forward to the state undone (Forward)"
        disabled={index >= top}
        onClick={() => router.history.forward()}
        className={ghostIconTriggerClassName}
      >
        <Redo2 aria-hidden className="size-4" />
      </button>
    </div>
  );
}
