import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Focus,
  ListChevronsDownUp,
  ListChevronsUpDown,
  LocateFixed,
  MousePointerClick,
} from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

import type { Gesture } from "@/design-system/graph/GesturesHelp";
import { MarkedLabel } from "@/design-system/graph/MarkedLabel";
import { QualifiedName } from "@/design-system/graph/QualifiedName";
import {
  rowsAbove,
  type TreeSearchResult,
  type TreeSearchRow,
} from "@/design-system/graph/searchResult";
import { NodeIcon } from "@/design-system/graph/treeIcons";
import {
  ordersChildren,
  treeNodeKind,
  treeNodeLabel,
} from "@/design-system/graph/treeLabels";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/design-system/ui/context-menu";
import { CopyNodeSubmenu } from "@/frame/CopyMenu";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { historyStep, VIEW_STATE } from "@/frame/history";
import {
  dependencyPickPathQueryOptions,
  hierarchyTreeChildrenQueryOptions,
  hierarchyTreeRootQueryOptions,
} from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";
import {
  isSearchShortcut,
  SEARCH_SHORTCUT,
  TreeSearchesContext,
  useOpenSearch,
  useSearchState,
} from "@/hierarchy/treeSearches";

import {
  AUTO_EXPAND_BUDGET,
  type DependencyFilters,
  type EditView,
  filtersFromSearch,
  FOCUS_DIRECTION_PARAM,
  FOCUS_DIRECTION_VALUES,
  hasFocus,
  hasMarks,
  nodeMatches,
  SELECTION_FILTER_PARAMS,
  toServerFilter,
  TREE_SIDES,
  TREE_TITLES,
  type TreeSide,
} from "./dependencyFilters";
import { DependencySearch } from "./DependencySearch";
import { ListHighlightContext } from "./listHighlight";
import { LIST_EXPANSION_PARAMS } from "./listState";
import {
  type DependencyTreePicks,
  nextPicks,
  PICK_PARAMS,
  type PickKey,
  pickParam,
  useDependencyTreePicks,
} from "./picks";
import {
  type DependencyDirection,
  dependencyDirectionSizesQueryOptions,
  dependencyListQueryOptions,
  type DependencyNode,
  type DependencyPicks,
  dependencySetChildrenQueryOptions,
  dependencySetQueryOptions,
  type DependencySide,
  ignoreMarkQueryOptions,
  type MarkedNode,
  type SearchedSets,
} from "./queries";
import { type SelfReferences, useSelfReferences } from "./selfReferences";
import {
  EditControls,
  type FoundRow,
  IgnoreButton,
  SearchButton,
  SearchField,
  TreeColumnContext,
} from "./TreeFilter";
import { type CheckboxState, checkboxState } from "./treeMarks";
import {
  type DependencyFiltersState,
  type PlacedEnd,
  type TreeMarkInfo,
  useDependencyFilters,
  useIgnoredDependencies,
  useNormalizedMarks,
  useTreeMarks,
} from "./useDependencyFilters";

// Each tree's open rows, also in the URL, so a link restores them (#85). The
// hidden tops are always open; the Selection tree shows its tops, the
// selected nodes, closed until opened, and keeps them here like any row.
export const OPEN_PARAMS = {
  usedBy: "used_by_expanded_ids",
  part: "selection_expanded_ids",
  uses: "uses_expanded_ids",
} as const satisfies Record<PickKey, string>;

// The selection a URL names, as one string: its nodes or its cycle.
function selectionKey(search: Record<string, unknown>): string {
  const ids = (value: unknown) =>
    Array.isArray(value) ? value.map(String).join(",") : "";
  return `${ids(search.selected_ids)}|${ids(search.selected_cycle_ids)}`;
}

// Everything that keeps the trees' rows: they belong to one selection. The
// Selection tree's marks too: they name content of the old selection. And
// the dependency table's open groups and rows.
export const TREE_ROW_PARAMS = [
  ...Object.values(OPEN_PARAMS),
  ...SELECTION_FILTER_PARAMS,
  ...LIST_EXPANSION_PARAMS,
];

// The filters' side of each tree.
const TREE_SIDE: Record<PickKey, TreeSide> = {
  usedBy: "used_by",
  part: "selection",
  uses: "uses",
};

const SIDE_KEY: Record<TreeSide, PickKey> = {
  used_by: "usedBy",
  selection: "part",
  uses: "uses",
};

// The start page's params the dependency trees read (see the start route).
type DependencySearch = {
  selected_ids?: unknown;
  selected_cycle_ids?: unknown;
};

// The selection as named on the page: a node by its label, a group by its
// size (each name in `selectionNames`).
export function selectionName(selection: DependencyNode[]): string {
  return selection.length === 1
    ? treeNodeLabel(selection[0].type, selection[0].text, undefined)
    : `${selection.length} nodes`;
}

export function selectionNames(selection: DependencyNode[]): string {
  return selection
    .map((node) => treeNodeLabel(node.type, node.text, undefined))
    .join(", ");
}

// Which sides of the selection the page shows, the view: incoming, both or
// outgoing (`dependency_direction`; the route validates it). Without the
// param the view is automatic, by the selection's sizes without filters:
// both for a selection with incoming and outgoing dependencies, otherwise
// the one side it has (incoming for one without any). A chosen view is in
// the URL and stays for every node; the page never writes or removes it.
// One direction empties the other side's column, its heading muted, and
// hides the list's other tab.
export const DIRECTION_MODES = ["incoming", "both", "outgoing"] as const;
export type DirectionMode = (typeof DIRECTION_MODES)[number];

export const DIRECTION_PARAM = "dependency_direction";

export type Direction = {
  mode: DirectionMode;
  // In the URL, chosen by the user (or the Focus's view, not `auto`).
  chosen: boolean;
  // The Focus's view, over the page's own.
  focused: boolean;
};

// The Focus's view, while a Focus is on and has one: a view, or `auto`.
function focusView(
  search: Record<string, unknown>,
): DirectionMode | "auto" | undefined {
  const param = search[FOCUS_DIRECTION_PARAM];
  if (!(FOCUS_DIRECTION_VALUES as readonly unknown[]).includes(param))
    return undefined;
  return hasFocus(filtersFromSearch(search))
    ? (param as DirectionMode | "auto")
    : undefined;
}

// `load: false` reads the selection's sizes only once something else (the
// dependency pane) has loaded them: the automatic view is incoming until
// then.
export function useDirection(load = true): Direction {
  const search: Record<string, unknown> = useSearch({
    strict: false,
  });
  const scope = useGraphScope();
  const selectedIds = useSelectedIds();
  const self = useSelfReferences();
  // A Focus's view goes over the page's own.
  const focus = focusView(search);
  const param = focus ?? search.dependency_direction;
  const chosen = (DIRECTION_MODES as readonly unknown[]).includes(param)
    ? (param as DirectionMode)
    : undefined;
  const focused = focus !== undefined;
  // The selection's sizes; while a new selection's load, the last one's
  // view stays.
  const sizes = useQuery({
    ...dependencySetQueryOptions(
      scope ?? { generation: "", view: undefined, viewsVersion: null },
      selectedIds ?? [],
      self,
    ),
    enabled:
      load &&
      chosen === undefined &&
      scope !== undefined &&
      selectedIds !== undefined,
    placeholderData: keepPreviousData,
  });
  if (chosen) return { mode: chosen, chosen: true, focused };
  return {
    mode: automaticMode(sizes.data ?? undefined),
    chosen: false,
    focused,
  };
}

// The view for a selection's sizes: the sides it has, both if it has both;
// incoming without any, or while they load.
export function automaticMode(
  sizes: DirectionSizes | undefined,
): DirectionMode {
  if (!sizes) return "incoming";
  if (sizes.incoming > 0 && sizes.outgoing > 0) return "both";
  return sizes.outgoing > 0 ? "outgoing" : "incoming";
}

export function useDirectionMode(): DirectionMode {
  return useDirection().mode;
}

export type DirectionSizes = Record<DependencyDirection, number>;

// The selection's two sets: their sizes without filters and with the kind
// filter and the ignored nodes (no picks); `undefined` while loading.
export function useDirectionSizes(): {
  unfiltered: DirectionSizes | undefined;
  filtered: DirectionSizes | undefined;
} {
  const scope = useGraphScope();
  const selectedIds = useSelectedIds();
  const self = useSelfReferences();
  const { filters } = useDependencyFilters();
  const blank = { generation: "", view: undefined, viewsVersion: null };
  const set = useQuery({
    ...dependencySetQueryOptions(scope ?? blank, selectedIds ?? [], self),
    enabled: scope !== undefined && selectedIds !== undefined,
  });
  const incomingFilter = toServerFilter(filters, "incoming");
  const outgoingFilter = toServerFilter(filters, "outgoing");
  const filteredOnly = incomingFilter !== null || outgoingFilter !== null;
  const filtered = useQuery({
    ...dependencyDirectionSizesQueryOptions(
      scope ?? blank,
      selectedIds ?? [],
      self,
      incomingFilter,
      outgoingFilter,
    ),
    enabled: filteredOnly && scope !== undefined && selectedIds !== undefined,
  });
  const unfiltered = set.data
    ? { incoming: set.data.incoming, outgoing: set.data.outgoing }
    : undefined;
  return {
    unfiltered,
    filtered: filteredOnly ? filtered.data : unfiltered,
  };
}

const MODE_LABELS: Record<DirectionMode, string> = {
  incoming: "Incoming",
  both: "Both",
  outgoing: "Outgoing",
};

const MODE_TITLES: Record<DirectionMode, string> = {
  incoming: "Only what uses the selection",
  both: "What uses the selection and what it uses",
  outgoing: "Only what the selection uses",
};

// A pick's history step: `Pick hierograph-graphstore in Uses`, with ⌘
// `Add … to the picks in Uses`, a pick dropped `Unpick … in Uses`.
function pickStep(
  name: string,
  side: TreeSide,
  added: boolean,
  add: boolean,
): string {
  const tree = TREE_TITLES[side];
  if (!added) return `Unpick ${name} in ${tree}`;
  return add
    ? `Add ${name} to the picks in ${tree}`
    : `Pick ${name} in ${tree}`;
}

// Sets the view: the Focus's while one is on (the page's own stays, back
// when the Focus goes), otherwise the page's.
// The view's history step (`Direction: outgoing only`).
const DIRECTION_STEPS: Record<DirectionMode | "auto", string> = {
  incoming: "Direction: incoming only",
  both: "Direction: both",
  outgoing: "Direction: outgoing only",
  auto: "Direction: Auto",
};

// The list keeps its tab (WP2): a one-sided view shows its side's tab, and
// both directions again show the tab shown before (the side of a one-sided
// view, or the tab chosen).
function useSetView(): (view: DirectionMode | "auto") => Promise<void> {
  const navigate = useNavigate();
  const { mode } = useDirection(false);
  const tabOf = (side: DirectionMode) =>
    side === "outgoing" ? "outgoing" : undefined;
  return async (view) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        // The page's own view and list tab stay for after the Focus.
        ...(focusView(previous) !== undefined
          ? { [FOCUS_DIRECTION_PARAM]: view }
          : {
              [DIRECTION_PARAM]: view === "auto" ? undefined : view,
              dependency_list_direction:
                view === "incoming" || view === "outgoing"
                  ? tabOf(view)
                  : mode === "both"
                    ? previous.dependency_list_direction
                    : tabOf(mode),
            }),
      }),
      ...historyStep(DIRECTION_STEPS[view]),
    } as never);
  };
}

// Chooses a view: in the URL, also the one the automatic view shows. The
// picks stay: one on a side that goes is ignored while it is hidden and back
// with its side; the list shows the tab of the direction. While a Focus is
// on, the Focus's view.
export function useChooseDirection(): (next: DirectionMode) => Promise<void> {
  const setView = useSetView();
  return (next) => setView(next);
}

// Goes back to the automatic view: the URL forgets the chosen one, and the
// list shows the tab of the direction, as choosing does. While a Focus is
// on, the Focus's view is the automatic one.
export function useAutomaticDirection(): () => Promise<void> {
  const setView = useSetView();
  return () => setView("auto");
}

const AUTO_RULE =
  "Automatic view: both directions if the selection has incoming and outgoing dependencies, otherwise the one it has.";

// The switch between the views, in the pane's title bar, in one outline:
// `Auto`, a toggle for who decides the view, then the three views as icons,
// `Incoming` and `Outgoing` with the size of their set under the filters.
// The view shown is always the selected one of the three, chosen or not;
// with `Auto` on, the selection decides it. Choosing a view turns `Auto`
// off and keeps that view, also the one shown; `Auto` off keeps the view
// shown. The selected one is on the secondary selection's fill (not the
// blue of a filter: a view is none), the names are the tooltips. The views
// are a radio group: one tab stop, the arrow keys move between them (and
// choose, as radios do), Home and End to the ends.
export function DirectionModeSwitch() {
  const { mode, chosen, focused } = useDirection();
  const { filtered } = useDirectionSizes();
  const choose = useChooseDirection();
  const automatic = useAutomaticDirection();
  const group = useRef<HTMLDivElement>(null);
  const select = async (next: DirectionMode) => {
    if (chosen && next === mode) return;
    await choose(next);
  };
  const toggleAuto = async () => {
    await (chosen ? automatic() : choose(mode));
  };
  const move = async (event: KeyboardEvent) => {
    const at = MODE_ORDER.indexOf(mode);
    const step: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      Home: 0,
      End: MODE_ORDER.length - 1,
    };
    if (!(event.key in step)) return;
    event.preventDefault();
    const index = (step[event.key] + MODE_ORDER.length) % MODE_ORDER.length;
    const radios =
      group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[index]?.focus();
    await select(MODE_ORDER[index]);
  };
  const segments = MODE_ORDER.map((id) => (
    <ModeSegment
      key={id}
      id={id}
      checked={id === mode}
      automatic={!chosen}
      count={id === "both" ? undefined : filtered?.[id]}
      onChoose={() => select(id)}
    />
  ));
  return (
    <div
      // While a Focus is on, the view is the Focus's.
      title={
        focused
          ? "The Focus's view: the view before it comes back when the Focus goes"
          : undefined
      }
      // Apart from the pane's ?, which isn't one of them.
      className="border-border-strong mr-2 flex items-center gap-px rounded-[5px] border p-px normal-case"
    >
      <AutoToggle on={!chosen} onToggle={toggleAuto} />
      <span aria-hidden className="bg-border mx-0.5 h-3.5 w-px" />
      <div
        ref={group}
        role="radiogroup"
        aria-label="Directions"
        onKeyDown={move}
        className="flex items-center gap-px"
      >
        {segments}
      </div>
    </div>
  );
}

const MODE_ORDER = ["incoming", "both", "outgoing"] as const;

// A segment of the switch: its own selected state, not the hover's (the
// secondary selection's fill, edged, the content dark); the focus ring for
// the keyboard only.
function segmentClassName(checked: boolean): string {
  return twMerge(
    "text-fg-subtle hover:bg-state-hover hover:text-fg-muted focus-visible:ring-ring flex h-5 min-w-6 items-center justify-center gap-1 rounded-[3px] px-1 text-[12px] whitespace-nowrap outline-none focus-visible:ring-2",
    checked &&
      "bg-state-selected-secondary-bg hover:bg-state-selected-secondary-bg text-fg hover:text-fg shadow-[inset_0_0_0_1px_var(--hg-border-strong)]",
  );
}

type AutoToggleProps = {
  // The selection decides the view.
  on: boolean;
  onToggle: () => Promise<void>;
};

// `Auto`, before the views: a toggle, on while the selection decides the
// view; off, muted.
function AutoToggle({ on, onToggle }: AutoToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label="Automatic view"
      title={
        on
          ? `${AUTO_RULE} Click to keep the view shown for every node.`
          : `${AUTO_RULE} Click to let the selection choose again.`
      }
      onClick={onToggle}
      className={twMerge(segmentClassName(on), !on && "text-fg-muted")}
    >
      Auto
    </button>
  );
}

type ModeSegmentProps = {
  id: DirectionMode;
  checked: boolean;
  // The view is automatic: a click keeps this one, its title says so.
  automatic: boolean;
  // `Incoming` and `Outgoing`: the size of the set (`undefined` while
  // loading, and for `Both`).
  count: number | undefined;
  onChoose: () => Promise<void>;
};

function ModeSegment({
  id,
  checked,
  automatic,
  count,
  onChoose,
}: ModeSegmentProps) {
  const label = MODE_LABELS[id];
  const title = `${label}: ${MODE_TITLES[id].toLowerCase()}.${
    automatic ? " Click to keep this view for every node." : ""
  }`;
  const countText = count !== undefined && (
    <span
      className={twMerge(
        "tabular-nums",
        count === 0 ? "text-fg-subtle" : "text-fg-muted",
      )}
    >
      {count}
    </span>
  );
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={
        count === undefined
          ? label
          : `${label}, ${count} ${count === 1 ? "dependency" : "dependencies"}`
      }
      // Roving: only the selected one is a tab stop.
      tabIndex={checked ? 0 : -1}
      title={title}
      onClick={onChoose}
      className={segmentClassName(checked)}
    >
      {/* The counts outside, the icons together in the middle:
          `46 [in] [both] [out] 274`. */}
      {id === "incoming" && countText}
      <ModeIcon id={id} />
      {id !== "incoming" && countText}
    </button>
  );
}

type ModeIconProps = {
  id: DirectionMode;
};

// The selection as a line, its dependencies as one arrow read left to right,
// as the trees are: up to it (incoming), past it (both), away from it
// (outgoing). Drawn like a Lucide icon.
const MODE_PATHS: Record<DirectionMode, string> = {
  incoming: "M19 5v14M4 12h11M11 8l4 4-4 4",
  both: "M11 5v14M3 12h4M15 12h6M17 8l4 4-4 4",
  outgoing: "M5 5v14M9 12h11M16 8l4 4-4 4",
};

function ModeIcon({ id }: ModeIconProps) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4"
    >
      <path d={MODE_PATHS[id]} />
    </svg>
  );
}

// What the trees' marks mean, in the pane's `?` (above the gestures).
export const DEPENDENCY_LEGEND =
  "With a node picked in one tree, the rows of the other trees that aren't connected to it are faded.";

// The gestures of the dependency trees, in the pane's `?`.
export const DEPENDENCY_GESTURES: Gesture[] = [
  { keys: "Click", action: "Pick: what it connects to stays dark elsewhere" },
  { keys: "Click again", action: "Drop the pick" },
  {
    keys: "⌘-click, Ctrl-click",
    action:
      "Add to the picks, or take out: several in a tree; a node above or below one goes. Used by and Uses keep their picks side by side",
  },
  { keys: "Chevron", action: "Expand or collapse" },
  {
    keys: "Right-click",
    action:
      "Focus (the three trees on their picks), Ignore nodes…, Expand all, Collapse all, Select, Copy",
  },
  {
    keys: "Arrow between trees",
    action:
      "Show that direction alone (leaves Auto); a muted one shows both again. The list keeps its tab",
  },
  {
    keys: "Esc",
    action: "Step back: drop the picks, then clear the selection",
  },
  { keys: "Clear button", action: "Clear the selection" },
  {
    keys: `Magnifier in a heading, ${SEARCH_SHORTCUT} in a tree`,
    action: "Search in the tree: ↑ ↓ to a match, Enter picks it",
  },
  {
    keys: "Eye in a heading, /",
    action: "Tick the nodes to keep, untick the ones to ignore",
  },
  {
    keys: "Right-click › Ignore",
    action: "Take a node and everything below it out",
  },
  { keys: "Funnel in the header", action: "Choose the kinds of dependency" },
  {
    keys: "Self in the header",
    action:
      "Hide or show the self-references, dependencies from the selection to itself",
  },
  {
    keys: "Auto in the directions",
    action: "Let the selection choose the view",
  },
];

// The dependencies of the tree's selection (#77) as three trees, read left
// to right from source to target: what uses the selection (the sources of
// its incoming dependencies), the selection, reduced to its parts with a
// dependency, and what it uses (the targets of its outgoing dependencies).
// All are folded and labelled as the hierarchy tree is (#63). Picking a node
// in a tree keeps what it connects to dark in the others, the rest greyed, which stay
// complete: a user or a used node marks the parts of the selection connected
// to it (to any of them, when both sides are picked); a part marks its users
// and what it uses.
export function DependencyTrees() {
  const scope = useGraphScope();
  const search: DependencySearch = useSearch({ strict: false });
  const picks = useDependencyTreePicks();
  const selectedIds = useSelectedIds();
  if (selectedIds === undefined) {
    return (
      <Hint>
        {search.selected_cycle_ids === undefined
          ? "Select a node in the hierarchy to see its dependencies."
          : "Select a single node in the hierarchy to see its dependencies."}
      </Hint>
    );
  }
  if (!scope) return null;
  return (
    <DependencyTreesFor scope={scope} selectedIds={selectedIds} picks={picks} />
  );
}

// The selection in the trees' sentences: a node by its name, a group of
// them as the selected nodes.
type Wording = {
  name: string;
  group: boolean;
};

function wordingOf(selection: DependencyNode[]): Wording {
  return selection.length === 1
    ? { name: selectionName(selection), group: false }
    : { name: "the selected nodes", group: true };
}

// Makes nodes the selection from a menu (a tree's row, the list's): one, or
// picked ones taken together, as selecting them in the hierarchy tree would.
// The picks and the trees' open rows go with the old selection; the kind
// filter and a chosen direction stay; the hierarchy tree opens down to the
// new one (its display ancestors), so it shows there and scrolls to it. A
// navigation step, `Select <name>`.
export function useSelectNodes(
  scope: GraphScope,
): (ids: string[], name: string) => Promise<void> {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async (ids: string[], name: string) => {
    const path = (
      await Promise.all(
        ids.map((id) =>
          queryClient.fetchQuery(dependencyPickPathQueryOptions(scope, id)),
        ),
      )
    ).flat();
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => {
        const before = Array.isArray(previous.expanded_ids)
          ? (previous.expanded_ids as unknown[]).map(String)
          : [];
        return {
          ...previous,
          selected_ids: ids,
          selected_cycle_ids: undefined,
          dependency_list_direction: undefined,
          expanded_ids: [...new Set([...before, ...path])],
          ...Object.fromEntries(
            [...Object.values(PICK_PARAMS), ...TREE_ROW_PARAMS].map((param) => [
              param,
              undefined,
            ]),
          ),
        };
      },
      ...historyStep(`Select ${name}`),
    } as never);
  };
}

// What `Used by` and `Uses` hold, and what an empty one says, by what is
// shown of the self-references.
function sideWords({ name, group }: Wording, self: SelfReferences) {
  switch (self) {
    case "exclude":
      return {
        usedBy: `The nodes outside ${name} whose types depend on types in ${name}.`,
        unused: group
          ? "Nothing outside the selected nodes depends on them."
          : `Nothing outside ${name} depends on it.`,
        uses: `The nodes outside ${name} that types in ${name} depend on.`,
        usesNothing: group
          ? "The selected nodes depend on nothing outside them."
          : `${name} depends on nothing outside itself.`,
      };
    case "include":
      return {
        usedBy: `The nodes whose types depend on types in ${name}, its own among them.`,
        unused: `Nothing depends on ${name}.`,
        uses: `The nodes that types in ${name} depend on, its own among them.`,
        usesNothing: group
          ? "The selected nodes depend on nothing."
          : `${name} depends on nothing.`,
      };
    case "only": {
      const nothing = `Nothing in ${name} depends on anything else in it.`;
      return {
        usedBy: `The nodes in ${name} whose types depend on types in ${name}.`,
        unused: nothing,
        uses: `The nodes in ${name} that types in ${name} depend on.`,
        usesNothing: nothing,
      };
    }
  }
}

type DependencyTreesForProps = {
  scope: GraphScope;
  selectedIds: string[];
  picks: DependencyTreePicks;
};

function DependencyTreesFor({
  scope,
  selectedIds,
  picks,
}: DependencyTreesForProps) {
  const self = useSelfReferences();
  const query = useQuery(dependencySetQueryOptions(scope, selectedIds, self));
  const navigate = useNavigate();
  const mode = useDirectionMode();
  const queryClient = useQueryClient();
  const select = useSelectNodes(scope);
  if (query.isPending) return <Hint>Loading the dependencies…</Hint>;
  if (query.isError) {
    return (
      <p className="text-status-error text-[13px]">
        The dependencies can't be loaded.
      </p>
    );
  }
  if (!query.data) {
    return (
      <Hint>
        {selectedIds.length === 1
          ? "The selected node isn't in this hierarchy view."
          : "A selected node isn't in this hierarchy view."}
      </Hint>
    );
  }
  const { selection, root, incoming, outgoing } = query.data;
  const wording = wordingOf(selection);
  // A click picks a node alone (or drops it, the tree's only pick); with ⌘
  // or Ctrl (`add`) it joins the tree's picks or leaves them (#96, see
  // `nextPicks`). The picks of Used by and Uses coexist (WP2, D4): a Used by
  // pick narrows the incoming list, a Uses pick the outgoing one. With both
  // directions shown, a new pick on a side opens that side's tab of the dependency list,
  // which it narrows (`dependency_list_direction`, the first tab without a
  // param). With one shown, the hidden side's picks stay for its return. The
  // parts stay: they belong to both directions.
  const listTab = (key: PickKey) =>
    key === "part" || mode !== "both"
      ? {}
      : {
          dependency_list_direction: key === "usedBy" ? undefined : "outgoing",
        };
  const pick = async (key: PickKey, id: string, add: boolean, name: string) => {
    const next = await nextPicks(picks[key], id, add, (node) =>
      queryClient.fetchQuery(dependencyPickPathQueryOptions(scope, node)),
    );
    const added = next.includes(id);
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [PICK_PARAMS[key]]: pickParam(next),
        ...(added ? listTab(key) : {}),
      }),
      ...historyStep(pickStep(name, TREE_SIDE[key], added, add)),
    } as never);
  };
  // Picks the row a tree's search went to, alone, and opens the rows above it,
  // in one step. Picked already, it stays so: it is only brought into view.
  const pickFound: PickFound = async (side, id, name, above) => {
    const key = SIDE_KEY[side];
    const param = OPEN_PARAMS[key];
    const only = picks[key].length === 1 && picks[key][0] === id;
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => {
        const before = Array.isArray(previous[param])
          ? (previous[param] as unknown[]).map(String)
          : [];
        const open = [...new Set([...before, ...above])];
        return {
          ...previous,
          [param]: open.length > 0 ? open : undefined,
          ...(only ? {} : { [PICK_PARAMS[key]]: pickParam([id]) }),
          ...listTab(key),
        };
      },
      ...(only ? VIEW_STATE : historyStep(pickStep(name, side, true, false))),
    } as never);
  };
  // The selection, complete, as the hierarchy tree has it. Dark (the rest
  // greyed), its parts connected to the picked users (incoming) or the
  // picked used nodes (outgoing); to either when both sides are picked.
  const partEmphasis: LevelSource[] = [];
  // Only from the sides shown.
  if (incoming > 0 && mode !== "outgoing" && picks.usedBy.length > 0)
    partEmphasis.push({
      direction: "incoming",
      picks: { source: picks.usedBy },
      side: "TARGET",
    });
  if (outgoing > 0 && mode !== "incoming" && picks.uses.length > 0)
    partEmphasis.push({
      direction: "outgoing",
      picks: { target: picks.uses },
      side: "SOURCE",
    });
  const base = {
    scope,
    selectionIds: selection.map((node) => node.id),
    self,
    picks,
    pick,
    select,
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <DependencyColumns
        // Another selection opens its trees afresh.
        key={base.selectionIds.join(",")}
        wording={wording}
        incoming={incoming}
        outgoing={outgoing}
        selection={selection}
        root={root}
        base={base}
        pickFound={pickFound}
        partEmphasis={partEmphasis}
      />
    </div>
  );
}

// Goes to a row a search found: `above`, the rows above it.
type PickFound = (
  side: TreeSide,
  id: string,
  name: string,
  above: string[],
) => Promise<void>;

type DependencyColumnsProps = {
  pickFound: PickFound;
  wording: Wording;
  incoming: number;
  outgoing: number;
  selection: DependencyNode[];
  root: DependencyNode;
  base: Pick<
    TreeContext,
    "scope" | "selectionIds" | "self" | "picks" | "pick" | "select"
  >;
  partEmphasis: LevelSource[];
};

// The three trees side by side.
function DependencyColumns({
  pickFound,
  wording,
  incoming,
  outgoing,
  selection,
  root,
  base,
  partEmphasis,
}: DependencyColumnsProps) {
  const filterState = useDependencyFilters();
  const treeBase = { ...base, filterState };
  // The marks in the URL in normal form, once their paths are known.
  useNormalizedMarks("used_by", base.selectionIds);
  useNormalizedMarks("selection", base.selectionIds);
  useNormalizedMarks("uses", base.selectionIds);
  const { picks } = base;
  const { name, group } = wording;
  const words = sideWords(wording, base.self);
  const directions = useDirectionMode();
  const automatic = !useDirection(false).chosen;
  const { filtered } = useDirectionSizes();
  const choose = useChooseDirection();
  // The Selection tree's rows: the ends of the sets on display on the
  // selection's side, with their counts.
  const selectionSources = treeSources("selection", directions, {
    incoming,
    outgoing,
  });
  const usedBy = (
    <TreeColumn
      side="used_by"
      scope={base.scope}
      pickFound={pickFound}
      sources={
        incoming === 0
          ? []
          : treeSources("used_by", directions, { incoming, outgoing })
      }
      selectionIds={base.selectionIds}
      filterState={filterState}
      title="Used by"
      explanation={words.usedBy}
    >
      {incoming === 0 ? (
        <Hint>{words.unused}</Hint>
      ) : (
        <DependencyTree
          {...treeBase}
          pickKey="usedBy"
          sources={treeSources("used_by", directions, { incoming, outgoing })}
          cycleSource={
            directions === "both" && outgoing > 0
              ? { direction: "outgoing", picks: {}, side: "TARGET" }
              : null
          }
          emphasis={
            picks.part.length === 0
              ? []
              : [
                  {
                    direction: "incoming",
                    picks: { target: picks.part },
                    side: "SOURCE",
                  },
                ]
          }
          tops={[root]}
          showTop={false}
          label="Used by"
        />
      )}
    </TreeColumn>
  );
  const selectionColumn = (
    <TreeColumn
      side="selection"
      scope={base.scope}
      pickFound={pickFound}
      sources={selectionSources}
      countColumns={directions === "both"}
      selectionIds={base.selectionIds}
      filterState={filterState}
      title="Selection"
      explanation={
        group
          ? "The selected nodes and the nodes in them that take part in their dependencies."
          : `${name} and the nodes in it that take part in its dependencies.`
      }
    >
      <DependencyTree
        {...treeBase}
        pickKey="part"
        sources={selectionSources}
        splitCounts={directions === "both"}
        cycleSource={null}
        emphasis={partEmphasis}
        tops={selection}
        showTop
        label="Selection"
      />
    </TreeColumn>
  );
  const uses = (
    <TreeColumn
      side="uses"
      scope={base.scope}
      pickFound={pickFound}
      sources={
        outgoing === 0
          ? []
          : treeSources("uses", directions, { incoming, outgoing })
      }
      selectionIds={base.selectionIds}
      filterState={filterState}
      title="Uses"
      explanation={words.uses}
    >
      {outgoing === 0 ? (
        <Hint>{words.usesNothing}</Hint>
      ) : (
        <DependencyTree
          {...treeBase}
          pickKey="uses"
          sources={treeSources("uses", directions, { incoming, outgoing })}
          cycleSource={
            directions === "both" && incoming > 0
              ? { direction: "incoming", picks: {}, side: "SOURCE" }
              : null
          }
          emphasis={
            picks.part.length === 0
              ? []
              : [
                  {
                    direction: "outgoing",
                    picks: { source: picks.part },
                    side: "TARGET",
                  },
                ]
          }
          tops={[root]}
          showTop={false}
          label="Uses"
        />
      )}
    </TreeColumn>
  );
  // Three columns in every view, so nothing moves when it changes: a side
  // the view leaves out keeps its column, its heading muted and its tree
  // gone.
  const mode = directions;
  return (
    <div
      className="grid min-h-0 flex-1 gap-1.5"
      style={{
        gridTemplateColumns:
          "minmax(0,1fr) auto minmax(0,1fr) auto minmax(0,1fr)",
      }}
    >
      {mode === "outgoing" ? (
        <HiddenColumn
          side="usedBy"
          count={filtered?.incoming}
          onShow={() => choose("both")}
        />
      ) : (
        usedBy
      )}
      <DirectionArrow
        direction="incoming"
        mode={mode}
        automatic={automatic}
        onChoose={choose}
      />
      {selectionColumn}
      <DirectionArrow
        direction="outgoing"
        mode={mode}
        automatic={automatic}
        onChoose={choose}
      />
      {mode === "incoming" ? (
        <HiddenColumn
          side="uses"
          count={filtered?.outgoing}
          onShow={() => choose("both")}
        />
      ) : (
        uses
      )}
    </div>
  );
}

type HiddenColumnProps = {
  side: "usedBy" | "uses";
  // The size of its set under the filters (`undefined` while loading).
  count: number | undefined;
  onShow: () => Promise<void>;
};

// The column of a side the view leaves out: its heading, muted, over an
// empty column; a click on the heading shows both sides.
function HiddenColumn({ side, count, onShow }: HiddenColumnProps) {
  const title = side === "uses" ? "Uses" : "Used by";
  return (
    <div className="flex min-w-0 flex-col">
      <div className="mb-1.5 flex h-6 shrink-0 items-center px-1">
        <button
          type="button"
          onClick={onShow}
          aria-label={
            count === undefined
              ? `Show ${title}`
              : `Show ${title}, ${count} ${count === 1 ? "dependency" : "dependencies"}`
          }
          title={
            side === "uses"
              ? "Show what the selection uses"
              : "Show what uses the selection"
          }
          // Lighter than the subtle text, back to it on hover or focus.
          className="text-fg-subtle hover:text-fg-muted focus-visible:ring-ring -mx-1 min-h-6 rounded-[3px] px-1 text-[12px] font-medium opacity-45 outline-none hover:underline hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2"
        >
          {title}
        </button>
      </div>
    </div>
  );
}

type HintProps = {
  children: ReactNode;
};

function Hint({ children }: HintProps) {
  return <p className="text-fg-muted text-[13px]">{children}</p>;
}

type TreeColumnProps = {
  side: TreeSide;
  scope: GraphScope;
  // Where its tree's rows come from: none, no tree to search.
  sources: LevelSource[];
  pickFound: PickFound;
  selectionIds: string[];
  filterState: DependencyFiltersState;
  title: string;
  // What the column holds, in a line under the title, and at length in the
  // title's tooltip.
  explanation: string;
  // The rows' counts in two columns, incoming and outgoing, labelled `in`
  // and `out` above them (the Selection tree with both directions shown).
  countColumns?: boolean;
  children: ReactNode;
};

// One tree under its title (what it holds, at length, as the title's
// tooltip), scrolling on its own; unframed, the pane is the frame. The
// heading has the search (#104, also ⌘K inside the column), whose field takes
// the heading's place, and ends with the ignore button, which switches the tree into edit
// mode (also `/` inside the column, and the rows' menu): checkboxes on the
// rows, a search field above them, `Reset` and `Done` in the heading.
// Edit mode and the term are the column's own state, never in the URL.
function TreeColumn({
  side,
  scope,
  sources,
  pickFound,
  selectionIds,
  filterState,
  title,
  explanation,
  countColumns,
  children,
}: TreeColumnProps) {
  const marks = filterState.filters.trees[side];
  const removed = useIgnoredDependencies(
    side,
    selectionIds,
    useDirectionMode(),
  );
  const [editing, setEditing] = useState(false);
  const [term, setTerm] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  // Where the focus goes once edit mode has begun or ended: done after the
  // render that shows (or removes) the field.
  const focusTarget = useRef<"field" | "button" | null>(null);
  useEffect(() => {
    const element =
      focusTarget.current === "field"
        ? input.current
        : focusTarget.current === "button"
          ? button.current
          : null;
    if (!element) return;
    element.focus();
    focusTarget.current = null;
  });
  // The search, one at a time on the screen; it goes with the column.
  const searches = use(TreeSearchesContext);
  const ownSearch = useOpenSearch();
  const search = useSearchState(side, searches?.openSearch ?? ownSearch);
  const searchable = sources.length > 0;
  const searching = search.isOpen && searchable && !editing;
  const closeSearch = useEffectEvent(search.close);
  useEffect(() => () => closeSearch(), []);
  const searched: SearchedSets = Object.fromEntries(
    sources.map(({ direction }) => [
      direction,
      toServerFilter(filterState.filters, direction),
    ]),
  );
  const [found, setFound] = useState<FoundRow | null>(null);
  // A row of the search's result: the tree opens down to it, and it is picked
  // as a click picks it, and takes the focus.
  const jumpTo = async (row: TreeSearchRow, result: TreeSearchResult) => {
    setFound({ id: row.id, term: result.term });
    await pickFound(
      side,
      row.id,
      row.label,
      rowsAbove(result.rows, row.id).map((parent) => parent.id),
    );
  };
  const enterEdit = () => {
    search.close();
    focusTarget.current = "field";
    setEditing(true);
    // Already editing: the render changes nothing, so focus it now.
    input.current?.focus();
  };
  // Leaving drops the term.
  const leaveEdit = () => {
    focusTarget.current = "button";
    setEditing(false);
    setTerm("");
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    // This tree's search, not the hierarchy's; in edit mode its own field.
    if (isSearchShortcut(event) && (editing || searchable)) {
      event.preventDefault();
      if (editing) enterEdit();
      else search.open();
      return;
    }
    if (event.key === "Escape" && editing) {
      // Not the Esc that clears the selection.
      event.preventDefault();
      event.stopPropagation();
      leaveEdit();
      return;
    }
    if (event.key !== "/") return;
    if (
      target.closest(
        "input[type='text'], textarea, select, [contenteditable='true']",
      )
    ) {
      return;
    }
    event.preventDefault();
    enterEdit();
  };
  const firstCheckbox = () =>
    tree.current
      ?.querySelector<HTMLInputElement>("input[type='checkbox']:not(:disabled)")
      ?.focus();
  return (
    <TreeColumnContext
      value={{
        side,
        editing,
        term,
        enterEdit,
        found,
        leaveFound: () => setFound(null),
      }}
    >
      <section
        // The search's window floats over the column.
        data-pane
        aria-label={title}
        aria-description={explanation}
        onKeyDown={keyDown}
        className="group/column flex h-full min-h-0 min-w-0 flex-col"
      >
        <div className="mb-1.5 flex h-6 shrink-0 items-center gap-1 px-1">
          {searching && (
            <DependencySearch
              scope={scope}
              selectionIds={selectionIds}
              side={side}
              sets={searched}
              state={search}
              onJump={jumpTo}
            />
          )}
          {/* Hidden, not gone: the focus returns to where it was. */}
          <div className={searching ? "hidden" : "contents"}>
            <div title={explanation} className="min-w-0 flex-1">
              <h3 className="text-fg-muted truncate text-[12px] font-medium">
                {title}
              </h3>
            </div>
            {editing ? (
              <EditControls
                marked={hasMarks(marks)}
                onReset={() => filterState.resetMarks(side)}
                onDone={leaveEdit}
              />
            ) : (
              <>
                {searchable && (
                  <SearchButton side={side} onClick={search.open} />
                )}
                <IgnoreButton
                  side={side}
                  ignored={marks.ignoredIds.length}
                  removed={removed}
                  buttonRef={button}
                  onClick={enterEdit}
                />
              </>
            )}
          </div>
        </div>
        {editing && (
          <SearchField
            side={side}
            value={term}
            inputRef={input}
            onCommit={setTerm}
            onLeave={leaveEdit}
            onEnterTree={firstCheckbox}
          />
        )}
        <div ref={tree} className="min-h-0 flex-1 overflow-auto">
          {countColumns ? (
            <CountColumns tree={tree}>{children}</CountColumns>
          ) : (
            children
          )}
        </div>
      </section>
    </TreeColumnContext>
  );
}

type DirectionArrowProps = {
  // The dependencies it stands for: incoming between Used by and the
  // Selection, outgoing between the Selection and Uses.
  direction: Exclude<DirectionMode, "both">;
  mode: DirectionMode;
  // Whether the view is the automatic one, which a click leaves.
  automatic: boolean;
  onChoose: (mode: DirectionMode) => Promise<void>;
};

// Between two columns, in the title row: the direction of the dependencies,
// from what depends to what it depends on. A shortcut to the views: with
// both shown, a click shows its direction alone; in the other direction's
// view it is muted, and a click shows both again. In its own view it is
// only the arrow. A mouse shortcut: the direction switch in the pane's
// title bar is the keyboard's way, so it takes no tab stop.
function DirectionArrow({
  direction,
  mode,
  automatic,
  onChoose,
}: DirectionArrowProps) {
  const arrow = <ArrowRight className="size-4" />;
  // One line of the titles' text, the arrow centred on it.
  const place = "flex h-6 min-w-6 items-center justify-center text-[12px]";
  if (mode === direction) {
    return (
      <div aria-hidden className={twMerge(place, "text-fg-subtle")}>
        {arrow}
      </div>
    );
  }
  const alone = mode === "both";
  const label = alone
    ? `Show only the ${direction} dependencies`
    : `Show the ${direction} dependencies too`;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={automatic ? `${label} (leaves Auto)` : label}
      onClick={() => onChoose(alone ? direction : "both")}
      className={twMerge(
        place,
        "text-fg-subtle hover:bg-state-hover hover:text-fg rounded-[3px] outline-none",
        // Lighter than the subtle text, as the hidden side's heading.
        !alone && "opacity-45 hover:opacity-100",
      )}
    >
      {arrow}
    </button>
  );
}

function isExternal(node: DependencyNode): boolean {
  return treeNodeKind(node.type, node.text) === "external";
}

// Whether the trees go below a node: not below a type (#77 stops at types).
function expandable(node: DependencyNode): boolean {
  const kind = treeNodeKind(node.type, node.text);
  return node.hasChildren && kind !== "type" && kind !== "member";
}

// Where a tree's levels come from: the children holding an end on `side` of
// the dependencies in the set of `direction`, narrowed by `picks` (and the
// filters of that set).
export type LevelSource = {
  direction: DependencyDirection;
  picks: DependencyPicks;
  side: DependencySide;
};

// A tree's sources, without picks: `Used by` the users' ends of the incoming
// set, `Uses` the used ends of the outgoing one; the Selection tree the
// selection's ends of the sets on display that hold any.
export function treeSources(
  side: TreeSide,
  directions: DirectionMode,
  sizes: { incoming: number; outgoing: number },
): LevelSource[] {
  if (side === "used_by")
    return [{ direction: "incoming", picks: {}, side: "SOURCE" }];
  if (side === "uses")
    return [{ direction: "outgoing", picks: {}, side: "TARGET" }];
  const sources: LevelSource[] = [];
  if (directions !== "outgoing" && sizes.incoming > 0)
    sources.push({ direction: "incoming", picks: {}, side: "TARGET" });
  if (directions !== "incoming" && sizes.outgoing > 0)
    sources.push({ direction: "outgoing", picks: {}, side: "SOURCE" });
  return sources;
}

type TreeContext = {
  scope: GraphScope;
  // The selected nodes, one or a group: whose dependency sets these are.
  selectionIds: string[];
  // What the sets do with its self-references (#110).
  self: SelfReferences;
  // A level is the union of its sources' children, their counts added up.
  sources: LevelSource[];
  // `Used by` and `Uses` with both directions shown: the other tree's
  // source; a row that is in its level under the same parent is in a cycle
  // with the selection (#92), unless it holds the selection.
  cycleSource: LevelSource | null;
  // The selected nodes' predecessors: rows that hold the selection, in both
  // trees for its siblings' sake, not for a cycle.
  selectionAncestors: ReadonlySet<string>;
  // The rows connected to the picks in the other trees, the others greyed rather
  // than filtered: the children any of `emphasis` yields.
  emphasis: LevelSource[];
  picks: DependencyTreePicks;
  pickKey: PickKey;
  // A click on a row: picks it alone, or with ⌘ or Ctrl (`add`) adds it;
  // `name` for the history step.
  pick: (key: PickKey, id: string, add: boolean, name: string) => Promise<void>;
  // Makes nodes the selection (a row's menu, `useSelectNodes`), named in
  // the history step.
  select: (ids: string[], name: string) => Promise<void>;
  open: Set<string>;
  // The rows above this tree's picks (their display ancestors): a closed one
  // hides a pick and is marked for it.
  pickPath: ReadonlySet<string>;
  // Opens the rows down to the picks.
  revealPick: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  expandAll: (node: DependencyNode) => Promise<void>;
  collapseAll: (node: DependencyNode) => Promise<void>;
  // The Selection tree with both directions shown: a row's incoming and
  // outgoing dependencies in two columns, not their sum.
  splitCounts?: boolean;
  // The dependency filters of the page.
  filters: DependencyFilters;
  // This tree in edit mode (its marks don't apply to its own rows, its
  // search narrows them); `undefined` outside.
  edit: EditView | undefined;
  // The search term in edit mode ("" without).
  term: string;
  // This tree's marks, with the paths of the marked nodes.
  marks: TreeMarkInfo;
  // The Selection tree: its pick and the rows above it stay when they stop
  // taking part.
  keepsPick: boolean;
  // Rows that hold matches but don't match themselves, offered for opening
  // on their own (up to the budget).
  autoExpand: (ids: string[]) => void;
  // Toggles a row's mark (`path`: its predecessors, nearest first).
  // With `picked`, the picked rows it is one of (the row's menu), not
  // the row's checkbox alone.
  toggleMark: (
    node: DependencyNode,
    path: readonly string[],
    picked: boolean,
  ) => Promise<void>;
  // Narrows the three trees to their picks (a row's menu, `Focus`): the
  // row joins its tree's picks, unless it is one; `name` for the step.
  focusPicks: (node: DependencyNode, name: string) => Promise<void>;
};

// The filter of a level source's set.
function sourceFilter(context: TreeContext, source: LevelSource) {
  return toServerFilter(context.filters, source.direction, {
    edit: context.edit,
  });
}

type DependencyTreeProps = Omit<
  TreeContext,
  | "open"
  | "pickPath"
  | "revealPick"
  | "toggle"
  | "expandAll"
  | "collapseAll"
  | "filters"
  | "edit"
  | "term"
  | "marks"
  | "keepsPick"
  | "selectionAncestors"
  | "autoExpand"
  | "toggleMark"
  | "focusPicks"
> & {
  filterState: DependencyFiltersState;
  // Where the tree starts: the selected nodes, shown and open, or the root,
  // whose children are the top rows.
  tops: DependencyNode[];
  showTop: boolean;
  label: string;
};

// The rows a tree opened on its own for its search, and those of them the
// user closed again: never in the URL.
type AutoOpen = { term: string; ids: string[]; closed: string[] };

// One dependency tree, loaded a level at a time as rows are opened. Its pick
// in the URL when it is shown (a link) is opened down to.
function DependencyTree({
  tops,
  showTop,
  label,
  filterState,
  ...rest
}: DependencyTreeProps) {
  const side = TREE_SIDE[rest.pickKey];
  const { filters } = filterState;
  const column = use(TreeColumnContext);
  const editing = column?.editing ?? false;
  const term = editing ? (column?.term ?? "") : "";
  const edit: EditView | undefined = editing ? { side, term } : undefined;
  const marks = useTreeMarks(side);
  // The predecessors of the selected nodes (cached: the trees' pick paths).
  const selectionPaths = useQueries({
    queries:
      rest.cycleSource === null
        ? []
        : rest.selectionIds.map((id) =>
            dependencyPickPathQueryOptions(rest.scope, id),
          ),
  });
  const selectionAncestors = new Set(
    selectionPaths.flatMap((result) => result.data ?? []),
  );
  const [linked] = useState(() => rest.picks[rest.pickKey]);
  const linkedPaths = useQueries({
    queries: linked.map((id) => dependencyPickPathQueryOptions(rest.scope, id)),
  });
  // The rows down to the linked picks, once all are known.
  const linkedDown = linkedPaths.every((result) => result.data !== undefined)
    ? [...new Set(linkedPaths.flatMap((result) => result.data ?? []))]
    : undefined;
  const search: Record<string, unknown> = useSearch({ strict: false });
  const navigate = useNavigate();
  const param = OPEN_PARAMS[rest.pickKey];
  const stored = Array.isArray(search[param])
    ? (search[param] as unknown[]).map(String)
    : undefined;
  // Without open rows in the URL, the rows down to the linked picks are open,
  // until the first toggle, which takes them over (closing every row leaves
  // no param, and must not open them again).
  const [toggled, setToggled] = useState(false);
  const topIds = tops.map((top) => top.id);
  // The user's open rows: in the URL. Hidden tops are always open; shown
  // ones (the selected nodes) only once opened, kept in the URL with the
  // other rows.
  const userOpen = new Set([
    ...(showTop ? [] : topIds),
    ...(stored ?? (toggled ? [] : (linkedDown ?? []))),
  ]);
  // The rows opened for the search: a new term starts afresh, and
  // without one there are none.
  const [autoOpen, setAutoOpen] = useState<AutoOpen>({
    term: "",
    ids: [],
    closed: [],
  });
  const auto: AutoOpen =
    autoOpen.term === term ? autoOpen : { term, ids: [], closed: [] };
  const open = new Set([...userOpen, ...(term === "" ? [] : auto.ids)]);
  const autoExpand = (ids: string[]) => {
    if (term === "") return;
    setAutoOpen((previous) => {
      const base =
        previous.term === term ? previous : { term, ids: [], closed: [] };
      const room = AUTO_EXPAND_BUDGET - base.ids.length;
      const added = ids.filter(
        (id) => !base.ids.includes(id) && !base.closed.includes(id),
      );
      if (room <= 0 || added.length === 0) return base;
      return { ...base, ids: [...base.ids, ...added.slice(0, room)] };
    });
  };
  const queryClient = useQueryClient();
  // A row's children, as its level shows them: the union of the sources'
  // (cached, the same queries as the levels').
  const childrenOf = async (node: { id: string }) => {
    const levels = await Promise.all(
      rest.sources.map((source) =>
        queryClient.fetchQuery(
          dependencySetChildrenQueryOptions(
            rest.scope,
            rest.selectionIds,
            rest.self,
            source.direction,
            source.picks,
            node.id,
            source.side,
            toServerFilter(filters, source.direction, { edit }),
          ),
        ),
      ),
    );
    return [
      ...new Map(levels.flat().map((child) => [child.id, child])).values(),
    ];
  };
  // The rows below `node` that can open, down to the types; with `onlyOpen`,
  // only through the open ones.
  const openableBelow = async (
    node: DependencyNode,
    onlyOpen: boolean,
  ): Promise<string[]> => {
    const inner = (await childrenOf(node)).filter(
      (child) => expandable(child) && (!onlyOpen || open.has(child.id)),
    );
    const deeper = await Promise.all(
      inner.map((child) => openableBelow(child, onlyOpen)),
    );
    return [...inner.map((child) => child.id), ...deeper.flat()];
  };
  // Closing a row the search opened keeps it closed for this term.
  const forgetAuto = (ids: Iterable<string>) => {
    const gone = [...ids].filter((id) => auto.ids.includes(id));
    if (gone.length === 0) return;
    setAutoOpen({
      ...auto,
      ids: auto.ids.filter((id) => !gone.includes(id)),
      closed: [...auto.closed, ...gone],
    });
  };
  const toggle = async (id: string) => {
    const next = new Set(userOpen);
    if (open.has(id)) {
      next.delete(id);
      forgetAuto([id]);
    } else next.add(id);
    await store(next);
  };
  // The row and everything in it, opened (loaded level by level, then
  // opened at once) or closed.
  const expandAll = async (node: DependencyNode) => {
    const below = await openableBelow(node, false);
    await store(new Set([...userOpen, node.id, ...below]));
  };
  const collapseAll = async (node: DependencyNode) => {
    const closed = new Set([node.id, ...(await openableBelow(node, true))]);
    forgetAuto(closed);
    await store(new Set([...userOpen].filter((id) => !closed.has(id))));
  };
  // The open rows in the URL: the shown tops among them, not hidden ones.
  // Only while the URL still names this tree's selection: a write that
  // finishes after the selection changed (the link's opening awaits the
  // children) would bring the old selection's rows back.
  const ownSelection = selectionKey(search);
  // Open rows are view state: they replace the history entry.
  const store = async (next: Set<string>) => {
    if (!showTop) for (const id of topIds) next.delete(id);
    setToggled(true);
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) =>
        selectionKey(previous) !== ownSelection
          ? previous
          : {
              ...previous,
              [param]: next.size > 0 ? [...next] : undefined,
            },
      ...VIEW_STATE,
    } as never);
  };
  // The rows above the current picks, for the mark on a closed one and to
  // open them again.
  const pickPaths = useQueries({
    queries: rest.picks[rest.pickKey].map((id) =>
      dependencyPickPathQueryOptions(rest.scope, id),
    ),
  });
  const above = [...new Set(pickPaths.flatMap((result) => result.data ?? []))];
  const revealPick = async () => {
    await store(new Set([...userOpen, ...above]));
  };
  // A link's picks without open rows (#78): the tree opens down to them, and
  // each pick down to the types behind the dependency (only below it, so the
  // tree stays small), and writes them into the URL, so a reload or a copied
  // link keeps them. Once, before the first toggle.
  const linkOpened = useRef(false);
  const openLink = async () => {
    const below = await Promise.all(
      linked.map(async (id, index) => {
        const down = linkedPaths[index].data ?? [];
        const parent = down[0] ?? tops[0]?.id;
        const node = parent
          ? (await childrenOf({ id: parent })).find((child) => child.id === id)
          : undefined;
        return node && expandable(node)
          ? [node.id, ...(await openableBelow(node, false))]
          : [];
      }),
    );
    await store(new Set([...userOpen, ...(linkedDown ?? []), ...below.flat()]));
  };
  useEffect(() => {
    if (linkOpened.current || toggled || linked.length === 0) return;
    if (stored !== undefined || linkedDown === undefined) return;
    linkOpened.current = true;
    openLink().catch((error: unknown) => console.error(error));
  });
  // The rows a row's Ignore, Keep and Ignore others act on (#96): the row,
  // or, if it is one of several picks, all picked rows, the row first. A
  // selected node can't be ignored, so in the Selection tree it is left
  // out.
  const marked = async (
    node: DependencyNode,
    nodePath: readonly string[],
  ): Promise<PlacedEnd[]> => {
    const row: PlacedEnd = { ...node, path: nodePath };
    const picked = rest.picks[rest.pickKey];
    if (picked.length < 2 || !picked.includes(node.id)) return [row];
    const others = await Promise.all(
      picked
        .filter((id) => id !== node.id && !rest.selectionIds.includes(id))
        .map((id) =>
          queryClient.fetchQuery(ignoreMarkQueryOptions(rest.scope, id)),
        ),
    );
    return [
      row,
      ...others.filter((other): other is MarkedNode => other !== null),
    ];
  };
  const context: TreeContext = {
    ...rest,
    open,
    pickPath: new Set(above),
    revealPick,
    toggle,
    expandAll,
    collapseAll,
    filters,
    edit,
    term,
    marks,
    keepsPick: rest.pickKey === "part",
    selectionAncestors,
    autoExpand,
    toggleMark: async (node, nodePath, picked) =>
      filterState.toggle(
        side,
        picked ? await marked(node, nodePath) : [{ ...node, path: nodePath }],
        marks.pathOf,
      ),
    focusPicks: async (node, name) => {
      const picks = rest.picks;
      const byTree: Record<TreeSide, readonly string[]> = {
        used_by: picks.usedBy,
        selection: picks.part,
        uses: picks.uses,
      };
      const own = byTree[side];
      const focused = {
        ...byTree,
        [side]: own.includes(node.id) ? own : [node.id],
      };
      const n = TREE_SIDES.reduce((sum, tree) => sum + focused[tree].length, 0);
      await filterState.focusPicks(
        focused,
        n === 1 ? `Focus on ${name}` : `Focus on the ${n} picked`,
      );
    },
  };
  // The Selection tree's tops, the selected nodes: always shown.
  const topRows = tops.map((top) => (
    <TopRow key={top.id} context={context} node={top} group={tops.length > 1} />
  ));
  return (
    <ul role="tree" aria-label={label}>
      {showTop ? (
        topRows
      ) : (
        <Level
          context={context}
          parent={tops[0]}
          parentPath={[]}
          depth={0}
          emphasized
          underMatch={false}
        />
      )}
    </ul>
  );
}

// A tree left empty by the filters.
function NothingMatches() {
  return <Hint>Nothing matches the filters.</Hint>;
}

// A tree in edit mode whose search finds nothing.
function NoNodeMatches() {
  return <Hint>No node matches.</Hint>;
}

// A row's counts per set, for the Selection tree's tooltip.
type SetCounts = { dependencies: number; references: number };

// A row of a dependency tree, with its counts (summed over the tree's sets)
// and, in the Selection tree, each set's share.
type CountedNode = DependencyNode & {
  byDirection?: Partial<Record<DependencyDirection, SetCounts>>;
};

// The union of a level's sources' children: a node in several adds its
// counts, one in a single result keeps that result's counts. With both sets,
// the sum counts a self-reference twice; each set's share (`byDirection`) is
// what shows then.
function mergeLevels(
  sources: readonly LevelSource[],
  levels: readonly DependencyNode[][],
): CountedNode[] {
  const merged = new Map<string, CountedNode>();
  levels.forEach((level, index) => {
    const direction = sources[index]?.direction;
    for (const node of level) {
      const counts = {
        dependencies: node.dependencies ?? 0,
        references: node.references ?? 0,
      };
      const before = merged.get(node.id);
      merged.set(node.id, {
        ...(before ?? node),
        dependencies: (before?.dependencies ?? 0) + counts.dependencies,
        references: (before?.references ?? 0) + counts.references,
        byDirection: {
          ...before?.byDirection,
          ...(direction ? { [direction]: counts } : {}),
        },
      });
    }
  });
  return [...merged.values()];
}

type TopRowProps = {
  context: TreeContext;
  node: DependencyNode;
  // One of a group of selected nodes.
  group: boolean;
};

// A selected node, the top of the Selection tree: always shown, with its
// count, which comes from its parent's level of the same sets. The picks
// elsewhere connect to the selection: alone, it is connected; in a group,
// if its own dependencies reach a pick on either side (as a level marks its
// rows).
function TopRow({ context, node, group }: TopRowProps) {
  const path = useQuery(dependencyPickPathQueryOptions(context.scope, node.id));
  const parentId = path.data?.[0];
  const levels = useQueries({
    queries: context.sources.map((source) => ({
      ...dependencySetChildrenQueryOptions(
        context.scope,
        context.selectionIds,
        context.self,
        source.direction,
        source.picks,
        parentId ?? "",
        source.side,
        sourceFilter(context, source),
      ),
      enabled: parentId !== undefined,
    })),
  });
  const reach = useQueries({
    queries: (group ? context.emphasis : []).map((source) =>
      // As the list asks for it: the same request, often already cached.
      dependencyListQueryOptions(
        context.scope,
        context.selectionIds,
        context.self,
        source.direction,
        source.side === "TARGET"
          ? { ...source.picks, target: [node.id] }
          : { ...source.picks, source: [node.id] },
        sourceFilter(context, source),
      ),
    ),
  });
  const emphasized =
    context.emphasis.length > 0 &&
    (!group || reach.some((result) => (result.data?.total ?? 0) > 0));
  const counted: CountedNode = mergeLevels(
    context.sources,
    levels.map((result) =>
      (result.data ?? []).filter((child) => child.id === node.id),
    ),
  )[0] ?? {
    ...node,
    dependencies: 0,
    references: 0,
    byDirection: Object.fromEntries(
      context.sources.map((source) => [
        source.direction,
        { dependencies: 0, references: 0 },
      ]),
    ),
  };
  return (
    <Row
      context={context}
      node={counted}
      label={treeNodeLabel(node.type, node.text, undefined)}
      path={path.data ?? []}
      depth={0}
      emphasized={emphasized}
      underMatch={false}
      variant="normal"
      top
      inCycle={false}
    />
  );
}

type LevelProps = {
  context: TreeContext;
  parent: DependencyNode;
  // The parent's predecessors, nearest first, as far as the tree shows them.
  parentPath: readonly string[];
  depth: number;
  // Whether the parent is connected to the pick: only then can its children
  // be.
  emphasized: boolean;
  // Whether the parent or a row above it matches the search itself: then
  // everything below it passes.
  underMatch: boolean;
};

// The children of an open row, from the tree's sources, in the hierarchy
// tree's order; labelled relative to the row as the hierarchy tree labels
// them. A node that takes no part in the sets on display isn't shown; in the
// Selection tree its pick and the rows above it stay all the same.
function Level({
  context,
  parent,
  parentPath,
  depth,
  emphasized,
  underMatch,
}: LevelProps) {
  // The path of each row of this level.
  const path = [parent.id, ...parentPath];
  const emphasis = emphasized ? context.emphasis : [];
  // The order of the hierarchy tree's level under the same parent (the same,
  // cached query): dependency order, a type's members in source order. The
  // top level is the root's.
  const order = useQuery(
    depth === 0
      ? hierarchyTreeRootQueryOptions(context.scope)
      : hierarchyTreeChildrenQueryOptions(
          context.scope,
          parent.id,
          ordersChildren(parent.type, parent.text),
        ),
  );
  const sources = context.sources;
  const results = useQueries({
    queries: [...sources, ...emphasis].map((source) =>
      dependencySetChildrenQueryOptions(
        context.scope,
        context.selectionIds,
        context.self,
        source.direction,
        source.picks,
        parent.id,
        source.side,
        sourceFilter(context, source),
      ),
    ),
  });
  // The other tree's level under the same parent, as it shows it.
  const cycleLevel = useQuery({
    ...dependencySetChildrenQueryOptions(
      context.scope,
      context.selectionIds,
      // A cycle is with something outside the selection: its own nodes,
      // in both trees with the self-references, are in none.
      "exclude",
      context.cycleSource?.direction ?? "incoming",
      {},
      parent.id,
      context.cycleSource?.side ?? "SOURCE",
      context.cycleSource
        ? toServerFilter(context.filters, context.cycleSource.direction)
        : null,
    ),
    enabled: context.cycleSource !== null,
  });
  const inCycle = new Set(
    context.cycleSource === null
      ? []
      : (cycleLevel.data ?? [])
          .map((node) => node.id)
          .filter((id) => !context.selectionAncestors.has(id)),
  );
  const loaded =
    results.every((result) => result.data !== undefined) &&
    order.data !== undefined;
  const all = results.map((result) => result.data ?? []);
  const participating = mergeLevels(sources, all.slice(0, sources.length));
  const marks = all.slice(sources.length);
  // Connected to a pick on either side (#96): the union of the marks.
  const connected = new Set(marks.flat().map((node) => node.id));
  const hierarchy = order.data?.nodes ?? [];
  const position = new Map(hierarchy.map((node, index) => [node.id, index]));
  const at = (node: DependencyNode) =>
    position.get(node.id) ?? Number.MAX_SAFE_INTEGER;
  // As in the hierarchy tree, External Types goes last at the top level.
  const ordered = <T extends DependencyNode>(nodes: T[]): T[] => {
    const sorted = [...nodes].sort((a, b) => at(a) - at(b));
    return depth === 0
      ? [
          ...sorted.filter((node) => !isExternal(node)),
          ...sorted.filter(isExternal),
        ]
      : sorted;
  };
  const label = (node: DependencyNode) =>
    treeNodeLabel(node.type, node.text, parent.text);
  const selfMatch = (node: DependencyNode) =>
    context.term !== "" && nodeMatches(context.term, node, label(node));
  const taking = new Set(participating.map((node) => node.id));
  // The Selection tree's pick, and the rows above it, stay when a filter or
  // the direction makes them stop taking part: muted, counted 0.
  const stale: CountedNode[] = !context.keepsPick
    ? []
    : hierarchy
        .filter(
          (node) =>
            !taking.has(node.id) &&
            (context.picks.part.includes(node.id) ||
              context.pickPath.has(node.id)),
        )
        .map((node) => ({ ...node, dependencies: 0, references: 0 }));
  const staleIds = new Set(stale.map((node) => node.id));
  const children: CountedNode[] = loaded
    ? ordered([...participating, ...stale])
    : [];
  // The rows shown only because they hold matches open on their own.
  const toOpen =
    context.term === "" || underMatch
      ? []
      : children
          .filter((node) => expandable(node) && !selfMatch(node))
          .map((node) => node.id);
  const toOpenKey = toOpen.join(",");
  const { autoExpand } = context;
  useEffect(() => {
    if (toOpenKey !== "") autoExpand(toOpenKey.split(","));
    // `autoExpand` changes with every render of the tree; the rows decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toOpenKey]);
  if (!loaded) return null;
  const filtered = context.sources.some(
    (source) => sourceFilter(context, source) !== null,
  );
  // Directly below the tops of a tree (the root's children, or a selected
  // node's): what an empty search or filter leaves.
  const atTop = depth === 0 || context.selectionIds.includes(parent.id);
  if (atTop && children.length === 0) {
    if (context.term !== "") {
      return (
        <li role="none">
          <NoNodeMatches />
        </li>
      );
    }
    if (depth === 0 && filtered) {
      return (
        <li role="none">
          <NothingMatches />
        </li>
      );
    }
  }
  const rows = children.map((node) => (
    <Row
      key={node.id}
      context={context}
      node={node}
      label={label(node)}
      path={path}
      depth={depth}
      emphasized={connected.has(node.id)}
      underMatch={underMatch}
      variant={staleIds.has(node.id) ? "stale" : "normal"}
      top={false}
      inCycle={inCycle.has(node.id)}
    />
  ));
  if (depth === 0) return <>{rows}</>;
  return rows.length > 0 ? <ul role="group">{rows}</ul> : null;
}

type RowProps = {
  context: TreeContext;
  node: CountedNode;
  label: string;
  // The row's predecessors, nearest first, as far as the tree shows them.
  path: readonly string[];
  depth: number;
  // Connected to the pick in another tree: not greyed.
  emphasized: boolean;
  // A row above matches the search itself.
  underMatch: boolean;
  // `stale`: the Selection tree's pick (or a row above it) that no longer
  // takes part: muted, counted 0.
  variant: "normal" | "stale";
  // A selected node, the top of the Selection tree.
  top: boolean;
  // In both `Used by` and `Uses`: in a cycle with the selection.
  inCycle: boolean;
};

// A row: clicking it picks it (again: drops the pick); the chevron opens it.
// In edit mode the row is the label of its checkbox: clicking it toggles its
// mark, and picking is suspended.
function Row({
  context,
  node,
  label,
  path,
  depth,
  emphasized,
  underMatch,
  variant,
  top,
  inCycle,
}: RowProps) {
  const editing = context.edit !== undefined;
  const canOpen = expandable(node);
  // With a line selected in the dependency list: whether its dependencies
  // run through the row. The others fade, as for a pick.
  const highlight = use(ListHighlightContext);
  const lineSelected = (highlight?.ids.size ?? 0) > 0;
  const listed = lineSelected && highlight?.ids.has(node.id) === true;
  // A node the Focus keeps in this tree: said in its description.
  const focused = context.filters.focus[TREE_SIDE[context.pickKey]].includes(
    node.id,
  );
  const isOpen = canOpen && context.open.has(node.id);
  const picked = context.picks[context.pickKey].includes(node.id);
  // Closed over the pick: the pick (a filter) is out of sight, so the row
  // shows it holds it.
  const holdsPick = canOpen && !isOpen && context.pickPath.has(node.id);
  const kind = treeNodeKind(node.type, node.text);
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  const toggle = () => context.toggle(node.id);
  const pick = (event: MouseEvent | KeyboardEvent) =>
    context.pick(
      context.pickKey,
      node.id,
      event.metaKey || event.ctrlKey,
      label,
    );
  const muted = variant !== "normal";
  const skipped = node.compactedFrom.map((package_) => package_.text);
  // With a search term: whether the row matches itself (its label marked),
  // and a row shown only for the matches it holds is drawn muted.
  const selfMatch =
    context.term !== "" && nodeMatches(context.term, node, label);
  const onlyHolds = context.term !== "" && !underMatch && !selfMatch;
  // How many of the selection's dependencies the row holds; in the
  // Selection tree with both directions, each set's share on a line.
  const count = node.dependencies ?? 0;
  const counted = countsText(node, count, context.sources.length > 1);
  // A picked row is scrolled into view, e.g. when a link opened the tree
  // down to it.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [picked]);
  // The row the search went to takes the focus and comes to the middle; it
  // is marked until the focus moves on.
  const column = use(TreeColumnContext);
  const found = column?.found?.id === node.id ? column.found : null;
  const itemRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!found) return;
    itemRef.current?.focus({ preventScroll: true });
    rowRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [found]);
  const blur = (event: FocusEvent<HTMLLIElement>) => {
    const item = event.currentTarget;
    // Still the focused one: only the browser's window lost the focus.
    if (event.target !== item || document.activeElement === item) return;
    if (found) column?.leaveFound();
  };
  // A focused row picks itself, as a click does.
  const keyDown = async (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    // Not the held Enter that chose it in the search.
    if (!event.repeat) await pick(event);
  };
  // A top of the Selection tree can't be ignored.
  const isTop = top;
  const term = selfMatch ? context.term : (found?.term ?? "");
  // The row's mark state; unknown until the marked nodes' paths are loaded.
  const state: CheckboxState | undefined =
    context.marks.nodes === undefined && hasMarks(context.marks.marks)
      ? undefined
      : checkboxState(node.id, path, context.marks.marks, context.marks.pathOf);
  const unticked = editing && state === "ignored";
  const toggleMark = () => context.toggleMark(node, path, false);
  const RowElement = editing ? "label" : "div";
  return (
    <li
      ref={itemRef}
      role="treeitem"
      // Focused by a click or the search, not a tab stop.
      tabIndex={editing ? undefined : -1}
      className="outline-none"
      onBlur={blur}
      onKeyDown={editing ? undefined : keyDown}
      aria-level={depth + 1}
      aria-expanded={canOpen ? isOpen : undefined}
      aria-selected={picked}
      aria-label={label}
      data-found={found ? true : undefined}
      data-connected={emphasized || undefined}
      data-holds-pick={holdsPick || undefined}
      aria-description={
        [
          inCycle && "in a cycle with the selection",
          counted,
          skipped.length > 0 && `folded from ${skipped.join(", ")}`,
          holdsPick && "contains the picked node",
          focused && "in focus",
        ]
          .filter(Boolean)
          .join("; ") || undefined
      }
    >
      <RowMenu
        node={node}
        label={label}
        canOpen={canOpen}
        onReveal={holdsPick ? context.revealPick : undefined}
        // Every row can become the selection but the selection itself.
        onSelect={
          context.selectionIds.length === 1 &&
          node.id === context.selectionIds[0]
            ? null
            : () =>
                // A picked row among several: the picked ones together.
                picked && context.picks[context.pickKey].length > 1
                  ? context.select(
                      context.picks[context.pickKey],
                      `${context.picks[context.pickKey].length} nodes`,
                    )
                  : context.select([node.id], label)
        }
        pickCount={
          picked ? Math.max(context.picks[context.pickKey].length, 1) : 1
        }
        onExpandAll={() => context.expandAll(node)}
        onCollapseAll={() => context.collapseAll(node)}
        focusCount={
          (picked ? 0 : 1) +
          context.picks.usedBy.length +
          context.picks.part.length +
          context.picks.uses.length
        }
        onFocus={isTop ? null : () => context.focusPicks(node, label)}
      >
        <RowElement
          ref={rowRef as never}
          // A pick is a filter, not the hierarchy's selection: marked with a
          // bar rather than filled.
          className={twMerge(
            "hover:bg-state-hover flex h-6 cursor-default items-center gap-1 pr-2 text-[13px]",
            // The focus is the item's, with the rows below it: drawn on the
            // row alone; not on the one the search picked, whose mark and
            // pick show it.
            !(found && picked) &&
              "outline-(--hg-state-focus-ring) [li:focus-visible>&]:outline-2 [li:focus-visible>&]:-outline-offset-2",
            picked &&
              "bg-state-selected-secondary-bg hover:bg-state-selected-secondary-bg shadow-[inset_4px_0_0_0_var(--hg-state-selected-secondary-bar)]",
            // Holding the pick out of sight: the pick's bar, without its
            // fill.
            holdsPick &&
              "shadow-[inset_4px_0_0_0_var(--hg-state-selected-secondary-bar)]",
            // In a cycle with the selection: the cycle colour's bar at the
            // right, unless the pick's bar is on the row.
            inCycle &&
              !picked &&
              !holdsPick &&
              "shadow-[inset_-3px_0_0_0_var(--hg-dsm-cycle)]",
            // With a pick in another tree, what isn't connected to it
            // fades, name, icon and count alike, so the connected rows
            // stand out; weight carries no state. So does what the list's
            // selected line doesn't run through.
            ((context.emphasis.length > 0 && !emphasized) ||
              (lineSelected && !listed)) &&
              "opacity-35",
          )}
          style={{ paddingLeft: `${depth * 14 + 4}px` }}
          onClick={editing ? undefined : pick}
        >
          {canOpen ? (
            <button
              type="button"
              aria-label={isOpen ? `Collapse ${label}` : `Expand ${label}`}
              onClick={async (event) => {
                event.stopPropagation();
                await toggle();
              }}
              // Drawn 16 px; the pointer finds it in 24 px.
              className="text-fg-subtle relative flex size-4 shrink-0 items-center justify-center after:absolute after:-inset-1"
            >
              <Chevron className="size-3.5" />
            </button>
          ) : (
            <span className="size-4 shrink-0" />
          )}
          {editing && (
            <MarkCheckbox
              label={label}
              state={state}
              disabled={isTop}
              onToggle={toggleMark}
            />
          )}
          <NodeIcon
            type={node.type}
            text={node.text}
            aria-hidden
            className="text-fg-subtle size-3.5 shrink-0"
          />
          <span
            // As the hierarchy tree: the full name, and what a folded row
            // stands for.
            title={[
              node.text,
              skipped.length > 0 && `folded: ${skipped.join(", ")}`,
              emphasized && "connected to the node picked in another tree",
              inCycle && "in a cycle with the selection",
              holdsPick && "contains the picked node",
              lineSelected &&
                !listed &&
                "not in the dependency list's selected line",
            ]
              .filter(Boolean)
              .join("\n")}
            className={twMerge(
              "flex min-w-0",
              (kind === "type" || kind === "package") &&
                "font-mono text-[12px]",
              (onlyHolds || unticked || muted) && "text-fg-muted",
              inCycle && "text-[var(--hg-status-error)]",
            )}
          >
            {term !== "" ? (
              <MarkedLabel label={label} text={node.text} term={term} />
            ) : kind === "type" || kind === "package" ? (
              <QualifiedName name={label} />
            ) : (
              <span className="truncate">{label}</span>
            )}
          </span>
          {context.splitCounts ? (
            <SplitCounts
              node={node}
              title={counted}
              faded={unticked || muted}
            />
          ) : (
            <span
              title={counted}
              className={twMerge(
                "text-fg-muted ml-auto shrink-0 pl-2 text-[12px] tabular-nums",
                (unticked || muted) && "text-fg-subtle",
              )}
            >
              {count}
            </span>
          )}
        </RowElement>
      </RowMenu>
      {isOpen && (
        <Level
          context={context}
          parent={node}
          parentPath={path}
          depth={depth + 1}
          emphasized={emphasized}
          underMatch={underMatch || selfMatch}
        />
      )}
    </li>
  );
}

type RowMenuProps = {
  node: DependencyNode;
  label: string;
  canOpen: boolean;
  // Select; `null` disabled (the selection itself).
  onSelect: (() => Promise<void>) | null;
  // How many rows Select, Ignore, Keep and Ignore others act on: the row
  // (1), or the picked rows it is one of.
  pickCount: number;
  // Opens the rows down to the pick, when the row is closed over it.
  onReveal?: () => Promise<void>;
  onExpandAll: () => Promise<void>;
  onCollapseAll: () => Promise<void>;
  // How many nodes Focus keeps: the picks of the three trees, the row
  // among them.
  focusCount: number;
  // Narrows the trees to their picks; `null` disabled (a top of the
  // Selection tree, the selection itself).
  onFocus: (() => Promise<void>) | null;
  children: ReactNode;
};

// A row's context menu (right-click): focus the three trees on their picks,
// the row picked with them, or switch the tree into edit mode to ignore
// nodes; open it down to
// the pick it hides; open or close it with everything in it, down to the
// types; make it the selection (or the picked rows it is one of); copy its
// names and paths.
function RowMenu({
  node,
  label,
  canOpen,
  onSelect,
  pickCount,
  onReveal,
  onExpandAll,
  onCollapseAll,
  focusCount,
  onFocus,
  children,
}: RowMenuProps) {
  const column = use(TreeColumnContext);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${label} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <ContextMenuItem
          disabled={onFocus === null}
          onSelect={onFocus ?? undefined}
        >
          <Focus />
          {focusCount > 1 ? `Focus on the ${focusCount} picked` : "Focus"}
        </ContextMenuItem>
        {column && !column.editing && (
          <ContextMenuItem onSelect={column.enterEdit}>
            <EyeOff />
            Ignore nodes…
            <ContextMenuShortcut>/</ContextMenuShortcut>
          </ContextMenuItem>
        )}
        {(onReveal || canOpen) && <ContextMenuSeparator />}
        {onReveal && (
          <ContextMenuItem onSelect={onReveal}>
            <LocateFixed />
            Reveal the pick
          </ContextMenuItem>
        )}
        {canOpen && (
          <ContextMenuItem onSelect={onExpandAll}>
            <ListChevronsUpDown />
            Expand all
          </ContextMenuItem>
        )}
        {canOpen && (
          <ContextMenuItem onSelect={onCollapseAll}>
            <ListChevronsDownUp />
            Collapse all
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={onSelect === null}
          onSelect={onSelect ?? undefined}
        >
          <MousePointerClick />
          {pickCount > 1 ? `Select the ${pickCount} picked` : "Select"}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <CopyNodeSubmenu node={node} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

// The two columns of counts, `in` and `out`, each as wide as its widest
// number in the tree.
type CountColumn = "in" | "out";

const COUNT_COLUMNS: readonly CountColumn[] = ["in", "out"];

// Between the two columns of counts.
const COUNT_GAP = "gap-3";

type SplitCountsProps = {
  node: CountedNode;
  // Both sets' counts at length.
  title: string;
  // An ignored or stale row: subtle.
  faded: boolean;
};

// A row's incoming and outgoing dependencies, right-aligned in their
// columns; a side without any reads `0`, subtle.
function SplitCounts({ node, title, faded }: SplitCountsProps) {
  const counts: Record<CountColumn, number> = {
    in: node.byDirection?.incoming?.dependencies ?? 0,
    out: node.byDirection?.outgoing?.dependencies ?? 0,
  };
  const cells = COUNT_COLUMNS.map((column) => (
    <CountCell
      key={column}
      column={column}
      subtle={faded || counts[column] === 0}
    >
      {counts[column]}
    </CountCell>
  ));
  return (
    <span
      title={title}
      className={twMerge(
        "ml-auto flex shrink-0 pl-2 text-[12px] tabular-nums",
        COUNT_GAP,
      )}
    >
      {cells}
    </span>
  );
}

type CountCellProps = {
  column: CountColumn;
  subtle: boolean;
  children: ReactNode;
};

// One count, or a column's label, in its column: right-aligned, as wide as
// the column's widest (`--count-in`, `--count-out`, see `CountColumns`).
function CountCell({ column, subtle, children }: CountCellProps) {
  return (
    <span
      data-count={column}
      className={twMerge(
        "text-fg-muted text-right",
        subtle && "text-fg-subtle",
      )}
      style={{ minWidth: `var(--count-${column}, auto)` }}
    >
      <span data-count-content>{children}</span>
    </span>
  );
}

type CountColumnsProps = {
  // The tree's scrolling element: the numbers' widths are set on it.
  tree: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

// The tree with its counts in two columns: `in` and `out` above them, on a
// line that stays at the top as the tree scrolls; each column as wide as
// its widest visible number (or its label), measured whenever the rows
// change.
function CountColumns({ tree, children }: CountColumnsProps) {
  useEffect(() => {
    const element = tree.current;
    if (!element) return;
    const measure = () => {
      for (const column of COUNT_COLUMNS) {
        const width = Math.max(
          0,
          ...Array.from(
            element.querySelectorAll<HTMLElement>(
              `[data-count="${column}"] > [data-count-content]`,
            ),
          ).map((content) => content.getBoundingClientRect().width),
        );
        element.style.setProperty(`--count-${column}`, `${Math.ceil(width)}px`);
      }
    };
    measure();
    const mutations = new MutationObserver(measure);
    mutations.observe(element, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    return () => mutations.disconnect();
  }, [tree]);
  const labels = COUNT_COLUMNS.map((column) => (
    <CountCell key={column} column={column} subtle>
      <span className="text-[11px]">{column}</span>
    </CountCell>
  ));
  return (
    <>
      {/* The rows' right edge: the labels stand over the numbers. */}
      <div
        aria-hidden
        className={twMerge(
          "bg-panel sticky top-0 z-[1] flex h-4 items-end justify-end pr-2 text-[12px] leading-none",
          COUNT_GAP,
        )}
      >
        {labels}
      </div>
      {children}
    </>
  );
}

// A row's count as its tooltip says it: `5 dependencies, 12 references`, or
// with both sets one line each, `Incoming: …` and `Outgoing: …`.
function countsText(node: CountedNode, count: number, split: boolean): string {
  const text = (counts: SetCounts) =>
    `${counts.dependencies} ${counts.dependencies === 1 ? "dependency" : "dependencies"}, ${counts.references} ${counts.references === 1 ? "reference" : "references"}`;
  if (split && node.byDirection) {
    const none = { dependencies: 0, references: 0 };
    return [
      `Incoming: ${text(node.byDirection.incoming ?? none)}`,
      `Outgoing: ${text(node.byDirection.outgoing ?? none)}`,
    ].join("\n");
  }
  return text({ dependencies: count, references: node.references ?? 0 });
}

type MarkCheckboxProps = {
  // The row's name, the checkbox's accessible name.
  label: string;
  // `undefined` while the marks load: no state shown.
  state: CheckboxState | undefined;
  // A top of the Selection tree: the selection itself can't be ignored.
  disabled: boolean;
  onToggle: () => Promise<void>;
};

// A row's checkbox in edit mode: ticked kept, unticked ignored, mixed when a
// mark lies below the row.
function MarkCheckbox({ label, state, disabled, onToggle }: MarkCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "mixed";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={state === "kept"}
      disabled={disabled || state === undefined}
      title={disabled ? "The selection itself cannot be ignored" : undefined}
      onChange={onToggle}
      className="size-3.5 shrink-0 accent-[var(--hg-accent)]"
    />
  );
}
