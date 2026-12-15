import { EyeOff, Search, X } from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

import { treeNodeKind, treeNodeLabel } from "@/design-system/graph/treeLabels";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";

import {
  MAX_SEARCH_TEXT,
  splitAtMatch,
  TREE_TITLES,
  type TreeSide,
} from "./dependencyFilters";
import type { DependencyEnd } from "./queries";

// What a tree's rows reach of their column: its side, whether it is in edit
// mode with which search term, and entering edit mode (the context menu's
// `Ignore nodes…`).
export type TreeColumnState = {
  side: TreeSide;
  editing: boolean;
  // The applied search term ("" without); only in edit mode.
  term: string;
  enterEdit: () => void;
};

export const TreeColumnContext = createContext<TreeColumnState | null>(null);

// Each shown tree's way into its edit mode, by side, for the dependency
// list's `Ignore nodes…`: the columns register theirs while they are shown.
export type TreeEditors = Map<TreeSide, () => void>;

export const TreeEditorsContext = createContext<TreeEditors | null>(null);

// A marked node by name: a type by its simple name, anything else as the
// trees name it at the top.
export function markedNodeName(node: DependencyEnd): string {
  if (treeNodeKind(node.type, node.text) === "type") {
    return node.text.slice(node.text.lastIndexOf(".") + 1);
  }
  return treeNodeLabel(node.type, node.text, undefined);
}

type IgnoreButtonProps = {
  side: TreeSide;
  // The tree's ignored marks.
  ignored: number;
  // The dependencies they remove (`undefined` while loading).
  removed: number | undefined;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
};

// The button at the right of a column's heading that switches the tree into
// edit mode: an eye struck through, as the rows' `Ignore` (the funnel is the
// kinds' alone), invisible until the column is hovered or holds the focus
// (always shown without hover, always a tab stop); `n ignored −d` before the
// eye while the tree ignores nodes, `d` the dependencies they remove.
export function IgnoreButton({
  side,
  ignored,
  removed,
  buttonRef,
  onClick,
}: IgnoreButtonProps) {
  const title = TREE_TITLES[side];
  const name =
    ignored === 0
      ? `Ignore nodes in ${title}`
      : `${ignored} ignored ${ignored === 1 ? "node" : "nodes"} in ${title}${removedText(removed, ", removing ")}`;
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={name}
      title={`${name} (/)`}
      onClick={onClick}
      className={twMerge(
        ghostIconTriggerClassName,
        "shrink-0",
        ignored === 0
          ? "opacity-0 group-focus-within/column:opacity-100 group-hover/column:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          : "bg-state-selected-bg text-state-selected-fg hover:bg-state-selected-bg w-auto gap-1 px-1.5 text-[12px] font-semibold whitespace-nowrap tabular-nums",
      )}
    >
      {ignored > 0 && `${ignored} ignored`}
      {ignored > 0 && removed !== undefined && (
        <span aria-hidden className="font-normal opacity-70">
          {`\u2212${removed}`}
        </span>
      )}
      <EyeOff
        aria-hidden
        className={twMerge("size-3.5", ignored > 0 && "ml-0.5")}
      />
    </button>
  );
}

// `37 dependencies` after `prefix`; "" while unknown.
export function removedText(removed: number | undefined, prefix: string) {
  if (removed === undefined) return "";
  return `${prefix}${removed} ${removed === 1 ? "dependency" : "dependencies"}`;
}

type EditControlsProps = {
  // Whether there is anything to reset (`Reset` is disabled without).
  marked: boolean;
  onReset: () => Promise<void>;
  onDone: () => void;
};

// `Reset` and `Done`: in place of the ignore button while a tree is in edit
// mode, and in the kind popover's heading.
export function EditControls({ marked, onReset, onDone }: EditControlsProps) {
  return (
    <>
      <TextButton disabled={!marked} onClick={onReset}>
        Reset
      </TextButton>
      <button
        type="button"
        onClick={onDone}
        className="focus-visible:ring-ring h-6 shrink-0 rounded-[4px] bg-[var(--hg-accent)] px-2 text-[12px] font-semibold text-[var(--hg-accent-fg)] outline-none hover:bg-[var(--hg-accent-hover)] focus-visible:ring-2"
      >
        Done
      </button>
    </>
  );
}

type SearchFieldProps = {
  side: TreeSide;
  // The applied term.
  value: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onCommit: (text: string) => void;
  // Esc in an empty field: edit mode ends.
  onLeave: () => void;
  // Enter, ↓: to the tree's first checkbox.
  onEnterTree: () => void;
};

// The search field between a column's heading and its tree in edit mode: it
// narrows what the tree shows, after a pause of 200 ms, and nothing else.
export function SearchField({
  side,
  value,
  inputRef,
  onCommit,
  onLeave,
  onEnterTree,
}: SearchFieldProps) {
  const title = TREE_TITLES[side];
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    if (draft.trim() === value) return;
    const timer = setTimeout(() => onCommit(draft.trim()), 200);
    return () => clearTimeout(timer);
  }, [draft, value, onCommit]);
  const clear = () => {
    setDraft("");
    onCommit("");
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      // Not the Esc that clears the selection, nor the column's.
      event.preventDefault();
      event.stopPropagation();
      if (draft !== "") clear();
      else onLeave();
    } else if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault();
      if (draft.trim() !== value) onCommit(draft.trim());
      onEnterTree();
    }
  };
  return (
    <div className="relative mx-1 mb-1.5 flex h-7 shrink-0 items-center rounded-[5px] border border-[var(--hg-accent)]">
      <Search
        aria-hidden
        className="pointer-events-none ml-2 size-[13px] shrink-0 text-[var(--hg-accent)]"
      />
      <input
        ref={inputRef}
        type="text"
        aria-label={`Find in the ${title} tree`}
        placeholder="Find"
        maxLength={MAX_SEARCH_TEXT}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={keyDown}
        className="text-fg placeholder:text-fg-subtle h-full min-w-0 flex-1 bg-transparent px-1.5 font-mono text-[12px] outline-none"
      />
      {draft !== "" && (
        <button
          type="button"
          aria-label="Clear the search"
          title="Clear the search"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            clear();
            inputRef.current?.focus();
          }}
          className={twMerge(ghostIconTriggerClassName, "mr-0.5 shrink-0")}
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  );
}

type TextButtonProps = {
  label?: string;
  disabled?: boolean;
  onClick: () => Promise<void>;
  children: string;
};

export function TextButton({
  label,
  disabled,
  onClick,
  children,
}: TextButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="focus-visible:ring-ring min-h-6 shrink-0 rounded-[3px] px-1 text-[12px] text-[var(--hg-accent)] outline-none hover:underline focus-visible:ring-2 disabled:text-[var(--hg-fg-subtle)] disabled:no-underline"
    >
      {children}
    </button>
  );
}

type MarkedTextProps = {
  // The whole label and the term marked in it.
  label: string;
  term: string;
  // The part of the label this element shows: [from, to).
  from: number;
  to: number;
};

// A part of a label with the first match of the term marked (the match may
// fall partly or wholly outside the part).
export function MarkedText({ label, term, from, to }: MarkedTextProps) {
  const text = label.slice(from, to);
  const split = term === "" ? null : splitAtMatch(label, term);
  if (!split) return <>{text}</>;
  const start = Math.max(split.before.length, from);
  const end = Math.min(split.before.length + split.match.length, to);
  if (start >= end) return <>{text}</>;
  return (
    <>
      {label.slice(from, start)}
      <mark className="bg-match-bg text-inherit">
        {label.slice(start, end)}
      </mark>
      {label.slice(end, to)}
    </>
  );
}
