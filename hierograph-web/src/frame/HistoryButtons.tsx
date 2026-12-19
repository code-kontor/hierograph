import { useRouter } from "@tanstack/react-router";
import { ChevronDown, Eraser, Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { twMerge } from "tailwind-merge";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ghostIconTriggerClassName,
} from "@/design-system/ui/dropdown-menu";
import { type HistorySteps, useHistorySteps } from "@/frame/history";

// The steps the history menu lists, newest first.
const MENU_STEPS = 20;

// The state an entry shows, by the step that made it; the first entry is
// the page as it was opened, or where the history was cleared.
function entryLabel(steps: HistorySteps, index: number): string {
  if (index === 0) return "Opened the page";
  return index === steps.start ? "Cleared the history" : steps.label(index);
}

// Undo and redo in the header: the browser's Back and Forward over the
// navigation steps (see `history.ts`), each named in its tooltip. The
// caret, or a right click on Undo, opens the history: the last steps,
// newest first, the current one checked, the ones Redo would bring back
// muted above it; a click jumps there. `Clear History` heads the menu: the
// history starts again at the current state (the browser's own Back still
// goes further).
export function HistoryButtons() {
  const router = useRouter();
  const steps = useHistorySteps();
  const { index, start } = steps;
  // Redo stops where the history was cleared, too.
  const top = start === index && start > 0 ? index : steps.top;
  const [menuOpen, setMenuOpen] = useState(false);
  const canUndo = index > start;
  const canRedo = index < top;
  const first = Math.max(start, top - MENU_STEPS + 1);
  const shown = Array.from(
    { length: top - first + 1 },
    (_, offset) => top - offset,
  );
  const items = shown.map((at) => (
    <DropdownMenuRadioItem
      key={at}
      value={String(at)}
      className={twMerge(at > index && "text-fg-muted")}
    >
      <span className="truncate">{entryLabel(steps, at)}</span>
    </DropdownMenuRadioItem>
  ));
  return (
    <div className="flex items-center">
      <button
        type="button"
        aria-label="Undo"
        title={
          canUndo ? `Undo: ${steps.label(index)} (Back)` : "Nothing to undo"
        }
        disabled={!canUndo}
        onClick={() => router.history.back()}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenuOpen(true);
        }}
        className={ghostIconTriggerClassName}
      >
        <Undo2 aria-hidden className="size-4" />
      </button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          aria-label="History"
          title="History: jump to a step"
          className={twMerge(ghostIconTriggerClassName, "w-3.5")}
        >
          <ChevronDown aria-hidden className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          aria-label="History"
          className="max-w-[360px]"
        >
          <DropdownMenuItem
            disabled={!canUndo && !canRedo}
            onSelect={steps.clear}
          >
            {/* In the steps' check column, so the names line up. */}
            <span className="flex w-[15px] shrink-0 items-center justify-center">
              <Eraser aria-hidden className="text-fg-subtle size-[14px]" />
            </span>
            Clear History
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>History</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={String(index)}
            onValueChange={(value) => router.history.go(Number(value) - index)}
          >
            {items}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        aria-label="Redo"
        title={
          canRedo
            ? `Redo: ${steps.label(index + 1)} (Forward)`
            : "Nothing to redo"
        }
        disabled={!canRedo}
        onClick={() => router.history.forward()}
        className={ghostIconTriggerClassName}
      >
        <Redo2 aria-hidden className="size-4" />
      </button>
    </div>
  );
}
