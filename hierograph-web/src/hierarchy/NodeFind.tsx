import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useState } from "react";
import { twMerge } from "tailwind-merge";

import { MarkedText, QualifiedName } from "@/design-system/graph/MarkedText";
import { NodeIcon } from "@/design-system/graph/treeIcons";
import { treeNodeLabel } from "@/design-system/graph/treeLabels";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import type { GraphScope } from "@/frame/GraphScope";

import {
  FIND_MIN_LENGTH,
  findNodesQueryOptions,
  type FoundNode,
} from "./queries";

// How long the find waits after the last keystroke before it asks.
const FIND_DELAY_MS = 150;

type NodeFindProps = {
  scope: GraphScope;
  // Selects the row that stands for a hit; the hit's name labels the
  // history step.
  onSelect: (id: string, label: string) => Promise<void>;
  onClose: () => void;
};

// The find of the hierarchy (#106, WP4): a field in the pane's header and
// the modules, packages and types whose name contains its term below it,
// over the tree, best first. ↓ ↑ move through them, Enter selects one (the
// first by default), Esc closes the find and returns the focus to where it
// was, without touching the selection.
export function NodeFind({ scope, onSelect, onClose }: NodeFindProps) {
  // Where the focus was when the find opened (read before the field takes
  // it).
  const [returnTo] = useState(() => document.activeElement);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), FIND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useQuery(findNodesQueryOptions(scope, term));
  const typed = text.trim();
  const searching = typed.length >= FIND_MIN_LENGTH && term !== "";
  const hits = searching ? (query.data ?? []) : [];
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(hits.length - 1, 0));
  const none =
    searching &&
    term === typed &&
    query.isSuccess &&
    !query.isPlaceholderData &&
    hits.length === 0;
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;

  const close = () => {
    onClose();
    if (returnTo instanceof HTMLElement && returnTo.isConnected) {
      returnTo.focus();
    }
  };
  const select = async (hit: FoundNode) => {
    close();
    await onSelect(hit.displayId, hit.text);
  };
  const move = (next: number) => {
    setActive(next);
    document
      .getElementById(optionId(next))
      ?.scrollIntoView?.({ block: "nearest" });
  };
  const keyDown = async (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "Escape":
        // Not the Esc that clears the selection.
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      case "ArrowDown":
        event.preventDefault();
        if (hits.length > 0) move(Math.min(current + 1, hits.length - 1));
        return;
      case "ArrowUp":
        event.preventDefault();
        if (hits.length > 0) move(Math.max(current - 1, 0));
        return;
      case "Enter": {
        event.preventDefault();
        const hit = hits.at(current);
        if (hit) await select(hit);
        return;
      }
      default:
        return;
    }
  };
  const open = hits.length > 0 || none;
  return (
    <div className="relative flex min-w-0 flex-1 items-center pl-3">
      <Search
        aria-hidden
        className="text-fg-muted pointer-events-none size-[13px] shrink-0"
      />
      <input
        type="text"
        role="combobox"
        aria-label="Find a node"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={hits.length > 0 ? optionId(current) : undefined}
        placeholder="Find a module, package or type"
        // The find opens to be typed in.
        autoFocus
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
        }}
        onKeyDown={keyDown}
        className="text-fg placeholder:text-fg-subtle h-full min-w-0 flex-1 bg-transparent px-1.5 font-mono text-[12px] outline-none"
      />
      <button
        type="button"
        aria-label="Close the find"
        title="Close the find (Esc)"
        onClick={close}
        className={twMerge(ghostIconTriggerClassName, "shrink-0")}
      >
        <X aria-hidden className="size-3.5" />
      </button>
      {/* Below the header, over the tree: at most 12 rows, scrolling. */}
      <div
        id={listId}
        role="listbox"
        aria-label="Found nodes"
        hidden={!open}
        className="bg-panel border-border-strong absolute top-full right-0 left-0 z-20 mt-px max-h-[312px] overflow-auto rounded-b-[6px] border p-1 shadow-[var(--hg-shadow)]"
      >
        {none ? (
          <p className="text-fg-muted px-2 py-[3px] text-[13px]">
            {`No module, package or type contains "${term}" in this view.`}
          </p>
        ) : (
          <FoundRows
            hits={hits}
            term={typed}
            current={current}
            optionId={optionId}
            onHover={setActive}
            onSelect={select}
          />
        )}
      </div>
    </div>
  );
}

type FoundRowsProps = {
  hits: FoundNode[];
  term: string;
  current: number;
  optionId: (index: number) => string;
  onHover: (index: number) => void;
  onSelect: (hit: FoundNode) => Promise<void>;
};

function FoundRows({
  hits,
  term,
  current,
  optionId,
  onHover,
  onSelect,
}: FoundRowsProps) {
  const rows = hits.map((hit, index) => (
    <FoundRow
      key={hit.id}
      id={optionId(index)}
      hit={hit}
      term={term}
      active={index === current}
      onHover={() => onHover(index)}
      onSelect={() => onSelect(hit)}
    />
  ));
  return <>{rows}</>;
}

type FoundRowProps = {
  id: string;
  hit: FoundNode;
  term: string;
  active: boolean;
  onHover: () => void;
  onSelect: () => Promise<void>;
};

// A hit: its icon, its name with the qualifier subdued and the match
// marked, then where it lies.
function FoundRow({ id, hit, term, active, onHover, onSelect }: FoundRowProps) {
  const module = hit.module
    ? treeNodeLabel(hit.module.type, hit.module.text, undefined)
    : undefined;
  const name =
    hit.type === "java.module" || hit.type === "view.group"
      ? treeNodeLabel(hit.type, hit.text, undefined)
      : hit.text;
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      // The field keeps the focus.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={onHover}
      onClick={onSelect}
      className={twMerge(
        "flex cursor-pointer items-center gap-1.5 rounded-[4px] px-2 py-[3px] text-[13px]",
        active && "bg-state-hover",
      )}
    >
      <NodeIcon
        type={hit.type}
        text={hit.text}
        aria-hidden
        className="text-fg-muted size-3.5 shrink-0"
      />
      <span className="flex min-w-0 font-mono text-[12px]">
        {name === hit.text ? (
          <QualifiedName name={name} term={term} />
        ) : (
          <span className="truncate">
            <MarkedText label={name} term={term} from={0} to={name.length} />
          </span>
        )}
      </span>
      {module !== undefined && (
        <span className="text-fg-muted ml-auto shrink-0 truncate pl-2 text-[12px]">
          {module}
        </span>
      )}
    </div>
  );
}

// The find's shortcut as the platform writes it: ⌘K on a Mac, Ctrl+K off it.
export const FIND_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.userAgent)
  ? "⌘K"
  : "Ctrl+K";

// Whether a key opens the find: ⌘K or Ctrl+K, either on any platform.
export function isFindShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  );
}

// Whether the find is open, and the way to open or close it: the layout's,
// which opens it on the shortcut, or the tree's own.
export type FindState = {
  open: boolean;
  setOpen: (open: boolean) => void;
};
