import { Search, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { twMerge } from "tailwind-merge";

import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";

import { MarkedLabel } from "./MarkedLabel";
import {
  currentHit,
  nextHit,
  rowDepths,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
  type TreeSearchResult,
  type TreeSearchRow,
} from "./searchResult";
import { NodeIcon } from "./treeIcons";
import { treeNodeKind } from "./treeLabels";

type TreeSearchProps = {
  // The searched tree, as in "Search in the hierarchy" and "No row of the
  // hierarchy contains …".
  tree: string;
  text: string;
  onText: (text: string) => void;
  // Changes each time the search is asked for: the field takes the focus,
  // its text selected.
  request: number;
  // The latest result, perhaps still of an earlier term; `undefined` before
  // the first one.
  result: TreeSearchResult | undefined;
  failed: boolean;
  // The result of a term, for Enter before the typing paused.
  resolve: (term: string) => Promise<TreeSearchResult>;
  // Goes to a row of the result in the searched tree.
  onJump: (row: TreeSearchRow, result: TreeSearchResult) => Promise<void>;
  onClose: () => void;
  // Where else a term without a match can be searched for.
  elsewhere?: Elsewhere;
};

type Elsewhere = { label: string; onSearch: (term: string) => void };

// The search of a tree (#104): a field in the place of the tree's title, and
// a window over the tree with what it finds, as a tree of its own: the rows
// that match and the rows above them, all open. The searched tree stays as it
// is until a row is chosen. The focus stays in the field: ↓ ↑ move from hit
// to hit, Enter goes to the current one, Esc clears the field, then closes.
export function TreeSearch({
  tree,
  text,
  onText,
  request,
  result,
  failed,
  resolve,
  onJump,
  onClose,
  elsewhere,
}: TreeSearchProps) {
  // Where the focus was when the search opened (read before the field takes
  // it).
  const [returnTo] = useState(() => document.activeElement);
  const field = useRef<HTMLInputElement>(null);
  // In state: the window is placed below it, once it is there.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const windowId = useId();
  const rowId = (id: string) => `${windowId}-${id}`;
  // The hit moved to, in the result of its term.
  const [moved, setMoved] = useState({ term: "", id: "" });

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [request]);

  const typed = text.trim();
  const searching = typed.length >= SEARCH_MIN_LENGTH;
  const shown = searching && !failed ? result : undefined;
  const fresh = shown?.term === typed;
  const current =
    shown && currentHit(shown, moved.term === shown.term ? moved.id : null);
  const currentId = current?.id;
  const open = shown !== undefined || (searching && failed);

  const close = () => {
    // What had the focus may be hidden while the search is open.
    flushSync(onClose);
    if (returnTo instanceof HTMLElement && returnTo.isConnected) {
      returnTo.focus();
    }
  };
  const jump = async (row: TreeSearchRow, of: TreeSearchResult) => {
    close();
    await onJump(row, of);
  };
  const enter = async () => {
    if (!searching) return;
    if (shown && fresh) {
      if (current) await jump(current, shown);
      return;
    }
    // Typed and entered at once: to the best hit of what was typed, unless
    // the typing went on or the search was closed meanwhile.
    const found = await resolve(typed);
    if (field.current?.value.trim() !== typed) return;
    const best = currentHit(found, null);
    if (best) await jump(best, found);
  };
  const keyDown = async (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "Escape":
        // Not the Esc that clears the selection.
        event.preventDefault();
        event.stopPropagation();
        if (text === "") close();
        else onText("");
        return;
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!shown) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = nextHit(shown, currentId, step);
        if (next) setMoved({ term: shown.term, id: next.id });
        return;
      }
      case "Enter":
        // Not the Enter that ends an input method's composition.
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        // A failed request shows in the window.
        await enter().catch(() => undefined);
        return;
      default:
        return;
    }
  };
  return (
    <div
      ref={setBar}
      className="relative flex min-w-0 flex-1 items-center gap-1.5 pl-3"
    >
      <Search
        aria-hidden
        className="text-fg-muted pointer-events-none size-[13px] shrink-0"
      />
      <input
        ref={field}
        type="text"
        role="combobox"
        aria-label={`Search in ${tree}`}
        aria-haspopup="tree"
        aria-expanded={open}
        aria-controls={open ? windowId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          currentId === undefined ? undefined : rowId(currentId)
        }
        placeholder={`Search in ${tree}`}
        maxLength={SEARCH_MAX_LENGTH}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={keyDown}
        className="text-fg placeholder:text-fg-subtle h-full min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none"
      />
      {shown && (
        <span
          aria-hidden
          data-search-total
          className={twMerge(
            "text-fg-muted shrink-0 text-[12px]",
            !fresh && "opacity-60",
          )}
        >
          {matchCount(shown.total)}
        </span>
      )}
      {/* Said when a result arrives, not on every step through it. */}
      <span role="status" className="sr-only">
        {shown && fresh
          ? shown.total === 0
            ? "No matches"
            : matchCount(shown.total)
          : ""}
      </span>
      <button
        type="button"
        aria-label="Close the search"
        title="Close the search (Esc)"
        onClick={close}
        className={twMerge(ghostIconTriggerClassName, "shrink-0")}
      >
        <X aria-hidden className="size-3.5" />
      </button>
      {open && bar && (
        <SearchWindow bar={bar}>
          {shown ? (
            <FoundTree
              id={windowId}
              tree={tree}
              result={shown}
              currentId={currentId}
              rowId={rowId}
              onJump={(row) => jump(row, shown)}
              elsewhere={elsewhere}
            />
          ) : (
            <p
              id={windowId}
              role="alert"
              className="text-status-error px-2 py-[3px] text-[13px]"
            >
              The search failed.
            </p>
          )}
        </SearchWindow>
      )}
    </div>
  );
}

function matchCount(total: number): string {
  return `${total.toLocaleString("en")} ${total === 1 ? "match" : "matches"}`;
}

// The window's size: as wide as the pane, but at least so wide; at most this
// share of the pane's height, in a low pane (a dependency tree's) up to
// `LOW_PANE_HEIGHT` all the same, and at most so high.
const MIN_WIDTH = 360;
const HEIGHT_SHARE = 0.6;
const LOW_PANE_HEIGHT = 280;
const MAX_HEIGHT = 480;
// What it keeps from the browser window's edge.
const EDGE = 8;

type SearchWindowProps = {
  // The bar it opens below, in the pane (`data-pane`) it floats over.
  bar: HTMLElement;
  children: ReactNode;
};

// Floats over the pane, outside of it: it may reach over the pane beside.
function SearchWindow({ bar, children }: SearchWindowProps) {
  const [box, setBox] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const pane = bar.closest("[data-pane]") ?? bar;
    const place = () => {
      const outer = pane.getBoundingClientRect();
      const top = bar.getBoundingClientRect().bottom + 1;
      const width = Math.min(
        Math.max(outer.width, MIN_WIDTH),
        window.innerWidth - 2 * EDGE,
      );
      setBox({
        top,
        left: Math.max(
          Math.min(outer.left, window.innerWidth - EDGE - width),
          EDGE,
        ),
        width,
        maxHeight: Math.min(
          Math.max(outer.height * HEIGHT_SHARE, LOW_PANE_HEIGHT),
          MAX_HEIGHT,
          window.innerHeight - top - EDGE,
        ),
      });
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(pane);
    window.addEventListener("resize", place);
    // The pane may scroll with the page (a narrow screen).
    window.addEventListener("scroll", place, true);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [bar]);
  return createPortal(
    <div
      data-search-window
      style={box ?? { visibility: "hidden" }}
      // The field keeps the focus.
      onMouseDown={(event) => event.preventDefault()}
      // A portal's events reach what it is rendered in: not the tree's.
      onClick={(event) => event.stopPropagation()}
      className="bg-popover border-border-strong text-fg fixed z-40 overflow-auto rounded-b-[7px] border p-1 shadow-[var(--hg-shadow-float)]"
    >
      {/* Once the window has its size, so a row can be scrolled into view. */}
      {box && children}
    </div>,
    document.body,
  );
}

type FoundTreeProps = {
  id: string;
  tree: string;
  result: TreeSearchResult;
  currentId: string | undefined;
  rowId: (id: string) => string;
  onJump: (row: TreeSearchRow) => Promise<void>;
  elsewhere: Elsewhere | undefined;
};

function FoundTree({
  id,
  tree,
  result,
  currentId,
  rowId,
  onJump,
  elsewhere,
}: FoundTreeProps) {
  // The current hit is kept in sight, also when a result arrives.
  const currentRow = currentId === undefined ? undefined : rowId(currentId);
  useEffect(() => {
    if (currentRow === undefined) return;
    document
      .getElementById(currentRow)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [currentRow, result.term]);
  if (result.rows.length === 0) {
    return (
      <p id={id} className="text-fg-muted px-2 py-[3px] text-[13px]">
        {`No row of ${tree} contains "${result.term}".`}
        {elsewhere && (
          <>
            {" "}
            <button
              type="button"
              onClick={() => elsewhere.onSearch(result.term)}
              className="text-fg focus-visible:ring-ring rounded-[3px] underline outline-none focus-visible:ring-2"
            >
              {elsewhere.label}
            </button>
          </>
        )}
      </p>
    );
  }
  const depths = rowDepths(result.rows);
  const hits = result.rows.filter((row) => row.matches).length;
  const rows = result.rows.map((row) => (
    <FoundRow
      key={row.id}
      id={rowId(row.id)}
      row={row}
      term={result.term}
      depth={depths.get(row.id) ?? 0}
      current={row.id === currentId}
      onJump={() => onJump(row)}
    />
  ));
  return (
    <>
      <div id={id} role="tree" aria-label={`Found in ${tree}`}>
        {rows}
      </div>
      {result.total > hits && (
        <p className="text-fg-muted border-border mt-1 border-t px-2 pt-1 pb-[3px] text-[12px]">
          {`The first ${hits.toLocaleString("en")} of ${matchCount(result.total)}. Type more to narrow.`}
        </p>
      )}
    </>
  );
}

type FoundRowProps = {
  id: string;
  row: TreeSearchRow;
  term: string;
  depth: number;
  current: boolean;
  onJump: () => Promise<void>;
};

// A row of the window, with the searched tree's icon, label and indent; a
// row that is only above a hit is subdued.
function FoundRow({ id, row, term, depth, current, onJump }: FoundRowProps) {
  const kind = treeNodeKind(row.type, row.text);
  const mono = kind === "type" || kind === "package";
  const label = twMerge(
    mono && "font-mono text-[12px]",
    !row.matches && "text-fg-muted",
  );
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={current}
      aria-label={row.label}
      data-match={row.matches || undefined}
      title={row.text}
      onClick={onJump}
      style={{ paddingLeft: `${depth * 14 + 6}px` }}
      className={twMerge(
        "hover:bg-state-hover flex cursor-pointer items-center rounded-[4px] py-[3px] pr-2 text-[13px] select-none",
        current &&
          "bg-state-selected-bg hover:bg-state-selected-bg outline-2 -outline-offset-2 outline-(--hg-state-focus-ring)",
      )}
    >
      <NodeIcon
        type={row.type}
        text={row.text}
        aria-hidden
        className="text-fg-subtle mr-1 size-3.5 shrink-0"
      />
      {row.matches ? (
        <MarkedLabel
          label={row.label}
          text={row.text}
          term={term}
          className={label}
        />
      ) : (
        <span data-label-part className={twMerge("truncate", label)}>
          {row.label}
        </span>
      )}
    </div>
  );
}
