import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  ListMinus,
  ListPlus,
  LocateFixed,
  PanelLeftClose,
  Repeat2,
  Search,
  SquareMinus,
  SquarePlus,
} from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

import {
  type Gesture,
  GesturesHelp,
  KEYBOARD_GESTURES,
  SELECTION_GESTURES,
} from "@/design-system/graph/GesturesHelp";
import { MarkedLabel } from "@/design-system/graph/MarkedLabel";
import { MiddleTruncated } from "@/design-system/graph/MiddleTruncated";
import {
  rowsAbove,
  type TreeSearchResult,
  type TreeSearchRow,
} from "@/design-system/graph/searchResult";
import { SelectionAnnouncement } from "@/design-system/graph/SelectionStatus";
import { NodeIcon } from "@/design-system/graph/treeIcons";
import {
  ordersChildren,
  treeNodeKind,
  treeNodeLabel,
} from "@/design-system/graph/treeLabels";
import { Pane } from "@/design-system/layout/Pane";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/design-system/ui/context-menu";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import { Message } from "@/design-system/ui/message";
import { CopyNodeSubmenu } from "@/frame/CopyMenu";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { historyStep, VIEW_STATE } from "@/frame/history";
import { useNotify } from "@/frame/notice";

import { useArcSettings } from "./ArcSettings";
import {
  HierarchySearch,
  SEARCH_SHORTCUT,
  type SearchState,
  useSearchState,
} from "./HierarchySearch";
import {
  dependencyPickPathQueryOptions,
  hierarchyTreeChildrenQueryOptions,
  hierarchyTreeRootQueryOptions,
  type TreeLevelData,
  type TreeNode,
  useMergedPackage,
} from "./queries";
import { idList, selectedFocus } from "./selection";
import {
  type ArcFocus,
  ArcFocusMenu,
  focusHolds,
  rowFocus,
  sameFocus,
  TreeArcs,
} from "./TreeArcs";

// What every row needs from the tree: which nodes are open, what is
// selected (a row or a cycle bar), whose dependency arcs are drawn, and where
// the keyboard is.
type TreeControls = {
  expanded: ReadonlySet<string>;
  // Opens the first of the ids, or, when any is open, closes them all: a
  // merged row is open under its module's id or its package's.
  toggle: (ids: readonly string[]) => Promise<void>;
  selected: ArcFocus | null;
  // The rows above the selected ones; a collapsed one hides the selection.
  selectionPath: ReadonlySet<string>;
  // Expands the rows down to the selected ones.
  revealSelection: () => Promise<void>;
  // Adds a row to the selected rows, or takes it out (⌘- or Ctrl-click).
  toggleSelected: (id: string) => Promise<void>;
  // The row the keyboard is on, and whether the tree is used by keyboard:
  // only then the row is marked.
  cursorId: string | undefined;
  keyboard: boolean;
  // The DOM id of a row's tree item, for the tree's active descendant.
  domId: (id: string) => string;
  // The screen's items in a row's or a cycle bar's menu.
  menu: TreeMenu | undefined;
  // The row the search went to, while it is marked.
  found: FoundRow | null;
};

// The row the search went to, and the term that found it, marked in the
// row's label until the selection or the keyboard moves on.
type FoundRow = { id: string; term: string };

// The selected rows a row would take the place of: those above it and those
// below it (a row's display ancestors tell, as the trees fold them).
function displacedBy(
  id: string,
  members: readonly string[],
  above: (id: string) => readonly string[],
): string[] {
  const mine = above(id);
  return members.filter(
    (member) =>
      member !== id && (mine.includes(member) || above(member).includes(id)),
  );
}

// Why rows left the selection for `id`: they hold it, or lie inside it, and
// a node and one inside it aren't selected together.
function displacedReason(
  id: string,
  displaced: readonly string[],
  mine: readonly string[],
): string {
  const name = rowLabel(id);
  const holding = displaced.filter((member) => mine.includes(member)).length;
  const why =
    holding === displaced.length
      ? `${displaced.length === 1 ? "It contains" : "They contain"} ${name}`
      : holding === 0
        ? `${displaced.length === 1 ? "It lies" : "They lie"} inside ${name}`
        : `They contain ${name} or lie inside it`;
  return `${why}: a node and one inside it can't be selected together.`;
}

// Selected rows by name, for a notice or a menu item: one by its name,
// several by count.
function rowNames(ids: readonly string[]): string {
  return ids.length === 1 ? rowLabel(ids[0]) : `${ids.length} nodes`;
}

type SelectionItemProps = {
  id: string;
  selected: boolean;
  controls: TreeControls;
};

// `Add to the selection`, or `Remove from the selection`; a row above or
// below a selected one takes its place, and says so: `Select instead of
// hierograph-server` (WP2). The rows' ancestors load once the menu is open.
function SelectionItem({ id, selected, controls }: SelectionItemProps) {
  const scope = useGraphScope();
  const members =
    controls.selected?.kind === "rows" ? controls.selected.ids : [];
  const paths = useQueries({
    queries: scope
      ? [id, ...members].map((node) =>
          dependencyPickPathQueryOptions(scope, node),
        )
      : [],
  });
  const pathOf = new Map(
    [id, ...members].map((node, index) => [node, paths[index]?.data ?? []]),
  );
  const displaced = selected
    ? []
    : displacedBy(id, members, (node) => pathOf.get(node) ?? []);
  return (
    <ContextMenuItem onSelect={() => controls.toggleSelected(id)}>
      {selected ? <ListMinus /> : <ListPlus />}
      {selected
        ? "Remove from the selection"
        : displaced.length > 0
          ? `Select instead of ${rowNames(displaced)}`
          : "Add to the selection"}
      <ContextMenuShortcut>⌘-click</ContextMenuShortcut>
    </ContextMenuItem>
  );
}

// The screen's items in the menu of a row (with its node) or of a cycle bar
// (without); nothing for none.
export type TreeMenu = (focus: ArcFocus, node: TreeNode | null) => ReactNode;

// The tree's gestures: every graph's, without the pin (a click here always
// selects: what to look at is explored in the dependency pane); it neither
// zooms nor pans.
const TREE_GESTURES: Gesture[] = [
  ...SELECTION_GESTURES.filter((gesture) => gesture.keys !== "Pin button"),
  {
    keys: "⌘-click, Ctrl-click",
    action:
      "Add to the selection, or take out: the rows are taken together; a row above or below one goes",
  },
  { keys: "↑ ↓", action: "Move between rows" },
  { keys: "→ ←", action: "Expand, collapse; the first child, the parent" },
  { keys: `${SEARCH_SHORTCUT}, /`, action: "Search in the hierarchy" },
  ...KEYBOARD_GESTURES,
];

// Where a click on an arc does something (#95): the screen's.
const ARC_PICK_GESTURES: Gesture[] = [
  {
    keys: "Click an arrow",
    action: "Show only its dependency beside the tree; the selection stays",
  },
  { keys: "Click it again", action: "Show all dependencies again" },
  {
    keys: "⌘-click, Ctrl-click an arrow",
    action: "Add its dependency to the ones shown, or take it out",
  },
];

// What the arcs beside the tree mean, in the tree's ?: the colours as the
// light theme's tokens resolve them (`--hg-accent`, `--hg-fg-muted`).
const TREE_ARCS_LEGEND =
  "Arrows show what the selection uses (blue) and what uses it (grey). A dashed arrow runs against the tree's order. A thicker arrow carries more references. A bar on the left joins rows that form a cycle.";

// The hierarchy of the current hierarchy view (or the scanned hierarchy
// without one) as a tree, loaded level by level as nodes are expanded. Each
// level's siblings are in dependency order (those depending on the others on
// top), its dependency cycles marked. The tree ends at the types: their
// members' dependencies aren't resolved yet, so they would have no arcs.
// Beside the tree, arcs show the dependencies of the selected row or cycle
// between the visible rows. It follows the design system's interaction model
// (docs/design-system.md, "Interaction"), without zoom and pan. The open rows
// and the selection are in the URL, so the screen comes back as it was left.
type HierarchyTreeProps = {
  // Collapses the pane to a rail, where the layout can (a wide screen).
  onCollapse?: () => void;
  // The screen's params that belong to a selection: a new one clears them.
  selectionParams?: readonly string[];
  // The screen's params that outlive a change of the selection but not its
  // clearing: a cleared selection clears them too.
  clearedParams?: readonly string[];
  // The screen's items in the rows' and the cycle bars' menus.
  menu?: TreeMenu;
  // Whether the tree opens down to a link's selection, when the link has no
  // open rows (`expanded_ids`), and writes them into the URL (#78). The
  // structure screen opens it by its own rule, with the map.
  opensToLink?: boolean;
  // The search, where the layout keeps it (it opens it on ⌘K); else the
  // tree's own.
  treeSearch?: SearchState;
};

export function HierarchyTree({
  onCollapse,
  selectionParams,
  clearedParams,
  menu,
  opensToLink,
  treeSearch,
}: HierarchyTreeProps) {
  const scope = useGraphScope();
  const ownSearch = useSearchState();
  const searchState = treeSearch ?? ownSearch;
  const searching = scope !== undefined && searchState.isOpen;
  const view = scope?.view ?? "";
  const search: TreeSearch = useSearch({ strict: false });
  const setSearch = useSetTreeSearch();
  const selected = selectedFocus(search);
  const picking = useArcSettings().picking;
  // Selecting is a navigation step: Undo takes it back.
  const onSelect = async (focus: ArcFocus | null) => {
    const same =
      focus === null
        ? selected === null
        : selected !== null && sameFocus(focus, selected);
    if (same) return;
    await setSearch(
      {
        selected_ids: focus?.kind === "rows" ? focus.ids : undefined,
        selected_cycle_ids: focus?.kind === "cycle" ? focus.members : undefined,
        // What the screen derived from the old selection goes with it;
        // clearing it, also what the screen keeps from node to node.
        ...Object.fromEntries(
          [
            ...(selectionParams ?? []),
            ...(focus === null ? (clearedParams ?? []) : []),
          ].map((param) => [param, undefined]),
        ),
      },
      selectionStep(selected, focus),
    );
  };
  // Where the search went last. Its row is marked once it is the selection
  // (`arrived`), and no longer when another one is.
  const [found, setFound] = useState<FoundRow | null>(null);
  const [arrived, setArrived] = useState(false);
  const atFound = found !== null && isOnlySelected(selected, found.id);
  if (atFound && !arrived) setArrived(true);
  if (found !== null && !atFound && arrived) setFound(null);
  // A row of the search's result: a jump to it, the tree opened down to it.
  const jumpTo = async (row: TreeSearchRow, result: TreeSearchResult) => {
    setArrived(false);
    setFound({ id: row.id, term: result.term });
    const expanded = [
      ...new Set([
        ...idList(search.expanded_ids),
        ...rowsAbove(result.rows, row.id).map((above) => above.id),
      ]),
    ];
    const expanded_ids = expanded.length > 0 ? expanded : undefined;
    if (isOnlySelected(selected, row.id)) {
      // Selected already: only brought into view.
      await setSearch({ expanded_ids });
      return;
    }
    await setSearch(
      {
        selected_ids: [row.id],
        selected_cycle_ids: undefined,
        expanded_ids,
        ...Object.fromEntries(
          (selectionParams ?? []).map((param) => [param, undefined]),
        ),
      },
      `Select ${row.label}`,
    );
  };
  // The selection's name, as the tree draws it.
  const [selectedLabel, setSelectedLabel] = useState("");
  const toolbar = (
    <>
      {/* The dependencies' heading names the selection, with its clear
          button; here it is only announced. */}
      <SelectionAnnouncement label={selected === null ? "" : selectedLabel} />
      {/* Hidden while the field is open, which returns the focus to it. */}
      {scope && (
        <button
          type="button"
          hidden={searching}
          aria-label="Search in the hierarchy"
          title={`Search in the hierarchy (${SEARCH_SHORTCUT})`}
          onClick={searchState.open}
          className={twMerge(ghostIconTriggerClassName, searching && "hidden")}
        >
          <Search className="size-4" />
        </button>
      )}
      {onCollapse && (
        <button
          type="button"
          aria-label="Collapse the hierarchy"
          title="Collapse the hierarchy"
          onClick={onCollapse}
          className={ghostIconTriggerClassName}
        >
          <PanelLeftClose className="size-4" />
        </button>
      )}
      {/* The ? last, at the right edge, as in the dependencies' pane. */}
      <GesturesHelp
        gestures={
          picking ? [...TREE_GESTURES, ...ARC_PICK_GESTURES] : TREE_GESTURES
        }
        legend={TREE_ARCS_LEGEND}
      />
    </>
  );
  return (
    // The view is named on its card and in the header already.
    <Pane
      title="Hierarchy"
      // The search takes the title's place while it is open.
      titleBar={
        scope && searching ? (
          <HierarchySearch scope={scope} state={searchState} onJump={jumpTo} />
        ) : undefined
      }
      toolbar={toolbar}
      bodyClassName="flex flex-col p-1.5"
    >
      {scope ? (
        // A new view starts collapsed.
        <TreeRoot
          key={view}
          scope={scope}
          selected={selected}
          onSelect={onSelect}
          onSelectedLabel={setSelectedLabel}
          menu={menu}
          opensToLink={opensToLink === true}
          onSearch={searchState.open}
          found={atFound ? found : null}
          onLeaveFound={() => setFound(null)}
        />
      ) : (
        <p className="text-fg-muted p-1.5 text-[13px]">
          No graph is loaded, so there is no hierarchy to show yet.
        </p>
      )}
    </Pane>
  );
}

// Whether the row is the whole selection.
function isOnlySelected(selected: ArcFocus | null, id: string): boolean {
  return selected !== null && sameFocus(selected, rowFocus(id));
}

// A row as drawn, or a package merged into its module's row: that row.
function rowElement(id: string): HTMLElement | null {
  const escaped = CSS.escape(id);
  return document.querySelector<HTMLElement>(
    `[data-node-id="${escaped}"], [data-merged-id="${escaped}"]`,
  );
}

// A row's label as drawn, or its id while it isn't. A package merged into
// its module's row is named by that row. For a history step's name too.
export function rowLabel(id: string): string {
  return rowElement(id)?.dataset.label ?? id;
}

function selectionLabel(focus: ArcFocus): string {
  if (focus.kind === "cycle") {
    return `cycle of ${focus.members.map(rowLabel).join(", ")}`;
  }
  return focus.ids.length === 1
    ? rowLabel(focus.ids[0])
    : `${focus.ids.length} nodes: ${focus.ids.map(rowLabel).join(", ")}`;
}

// The history step of a new selection (`historyStep`): what changed, by
// name.
function selectionStep(previous: ArcFocus | null, next: ArcFocus | null) {
  if (next === null) return "Clear selection";
  if (previous?.kind === "rows" && next.kind === "rows") {
    const added = next.ids.filter((id) => !previous.ids.includes(id));
    const removed = previous.ids.filter((id) => !next.ids.includes(id));
    if (removed.length === 0 && added.length === 1) {
      return `Add ${rowLabel(added[0])} to the selection`;
    }
    if (added.length === 0 && removed.length === 1) {
      return `Remove ${rowLabel(removed[0])} from the selection`;
    }
  }
  return `Select ${selectionLabel(next)}`;
}

// The tree's params (see the screens' routes): the selection, and the open
// rows under the param the screen names. A lone numeric id may come in as a
// number; ids are compared as strings.
type TreeSearch = Record<string, unknown> & {
  selected_ids?: (string | number)[];
  selected_cycle_ids?: (string | number)[];
};

function useSetTreeSearch() {
  const navigate = useNavigate();
  // A selection is a navigation step, with its label; open rows are view
  // state (`undefined`), which replaces the entry.
  return async (change: Record<string, unknown>, step?: string) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...change,
      }),
      ...(step === undefined ? VIEW_STATE : historyStep(step)),
    } as never);
  };
}

type TreeRootProps = {
  scope: GraphScope;
  selected: ArcFocus | null;
  onSelect: (focus: ArcFocus | null) => Promise<void>;
  // Tells the selection's name, again whenever the rows change.
  onSelectedLabel: (label: string) => void;
  menu: TreeMenu | undefined;
  opensToLink: boolean;
  // Opens the search (`/`).
  onSearch: () => void;
  // The row the search went to, marked until the keyboard leaves it.
  found: FoundRow | null;
  onLeaveFound: () => void;
};

// What a click in the tree is on: a cycle bar, a row, an arc, or the empty
// space around them.
function targetOf(target: EventTarget | null): ArcFocus | "arc" | null {
  if (!(target instanceof Element)) return null;
  const bar = target.closest<HTMLElement>("[data-cycle-bar]");
  if (bar) {
    return { kind: "cycle", members: (bar.dataset.members ?? "").split(",") };
  }
  const row = target.closest<HTMLElement>("[data-node-id]");
  if (row) return rowFocus(row.dataset.nodeId ?? "");
  if (target.closest("[data-arrow-hit]")) return "arc";
  return null;
}

// Whether a click on a row is left of its name: on its indent, its chevron
// or its icon, which expand it.
function inExpander(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  if (target.closest("[data-expander]")) return true;
  // On the row itself, not on what is in it: its indent, or a gap.
  if (!target.hasAttribute("data-node-id")) return false;
  const label = target.querySelector("[data-tree-label]");
  return label ? event.clientX < label.getBoundingClientRect().left : false;
}

// The rows' elements, top to bottom, and how they nest.
function rowElements(tree: HTMLElement): HTMLElement[] {
  return Array.from(tree.querySelectorAll<HTMLElement>("[data-node-id]"));
}

function itemOf(row: HTMLElement): HTMLElement | null {
  return row.closest<HTMLElement>("[data-tree-node]");
}

function parentRowOf(row: HTMLElement): HTMLElement | null {
  const parent =
    itemOf(row)?.parentElement?.closest<HTMLElement>("[data-tree-node]");
  return parent?.querySelector<HTMLElement>("[data-node-id]") ?? null;
}

function TreeRoot({
  scope,
  selected,
  onSelect,
  onSelectedLabel,
  menu,
  opensToLink,
  onSearch,
  found,
  onLeaveFound,
}: TreeRootProps) {
  const query = useQuery(hierarchyTreeRootQueryOptions(scope));
  const search: TreeSearch = useSearch({ strict: false });
  const setSearch = useSetTreeSearch();
  const expandedIds = idList(search.expanded_ids);
  const expanded = new Set(expandedIds);
  const [cursor, setCursorId] = useState<string | undefined>(undefined);
  // The keyboard goes on from the row the search went to.
  const [foundBefore, setFoundBefore] = useState(found);
  if (found !== foundBefore) {
    setFoundBefore(found);
    if (found) setCursorId(found.id);
  }
  const setCursor = (id: string) => {
    setCursorId(id);
    if (found && id !== found.id) onLeaveFound();
  };
  const [keyboard, setKeyboard] = useState(false);
  const domPrefix = useId();
  const domId = (id: string) => `${domPrefix}row-${id}`;
  const tree = useRef<HTMLDivElement>(null);
  // The rows load level by level: the selection's name is read from them
  // whenever they change.
  useEffect(() => {
    const element = tree.current;
    const update = () =>
      onSelectedLabel(selected === null ? "" : selectionLabel(selected));
    update();
    if (!element) return;
    const mutations = new MutationObserver(update);
    mutations.observe(element, { subtree: true, childList: true });
    return () => mutations.disconnect();
  });
  const toggle = async (ids: readonly string[]) => {
    const next = ids.some((id) => expanded.has(id))
      ? expandedIds.filter((other) => !ids.includes(other))
      : [...expandedIds, ids[0]];
    await setSearch({ expanded_ids: next.length > 0 ? next : undefined });
  };
  // A row joins the selected rows, or leaves them (none left: no
  // selection). A row can't be taken together with one above or below it:
  // those go (a row's display ancestors tell, as the trees fold them).
  const queryClient = useQueryClient();
  const notify = useNotify();
  const toggleSelected = async (id: string) => {
    const members = selected?.kind === "rows" ? selected.ids : [];
    if (members.includes(id)) {
      const rest = members.filter((member) => member !== id);
      await onSelect(rest.length > 0 ? { kind: "rows", ids: rest } : null);
      return;
    }
    const paths = new Map(
      await Promise.all(
        [id, ...members].map(
          async (node) =>
            [
              node,
              await queryClient.fetchQuery(
                dependencyPickPathQueryOptions(scope, node),
              ),
            ] as const,
        ),
      ),
    );
    const displaced = displacedBy(id, members, (node) => paths.get(node) ?? []);
    const names = rowNames(displaced);
    await onSelect({
      kind: "rows",
      ids: [...members.filter((member) => !displaced.includes(member)), id],
    });
    // Not silently (WP2).
    if (displaced.length > 0) {
      // At the row that took their place.
      notify(`${names} left the selection`, {
        detail: displacedReason(id, displaced, paths.get(id) ?? []),
        anchor: () =>
          rowElement(id)?.querySelector("[data-tree-label]") ?? null,
      });
    }
  };
  // The rows above the selected ones (their display ancestors): a collapsed
  // one hides a selected row and is marked for it.
  const selectedIds =
    selected === null
      ? []
      : selected.kind === "rows"
        ? selected.ids
        : selected.members;
  const paths = useQueries({
    queries: selectedIds.map((id) => dependencyPickPathQueryOptions(scope, id)),
  });
  const above = paths.flatMap((path) => path.data ?? []);
  const revealSelection = async () => {
    const next = [...new Set([...expandedIds, ...above])];
    await setSearch({ expanded_ids: next.length > 0 ? next : undefined });
  };
  // A link's selection without open rows (#78): the tree opens down to it
  // and writes them into the URL, so a reload or a copied link keeps them.
  // Once, for the selection the tree starts with.
  const [linked] = useState(
    () =>
      opensToLink &&
      search.expanded_ids === undefined &&
      selectedIds.length > 0,
  );
  const linkOpened = useRef(false);
  const pathsLoaded = paths.every((path) => path.data !== undefined);
  useEffect(() => {
    if (!linked || linkOpened.current || !pathsLoaded) return;
    linkOpened.current = true;
    if (search.expanded_ids !== undefined || above.length === 0) return;
    revealSelection().catch((error: unknown) => console.error(error));
  });
  // The row the keyboard is on; it may have been collapsed away meanwhile.
  const cursorId = cursor;
  const controls: TreeControls = {
    expanded,
    toggle,
    selected,
    selectionPath: new Set(above),
    revealSelection,
    toggleSelected,
    cursorId,
    keyboard,
    domId,
    menu,
    found,
  };

  // Whether a row can be expanded: its tree item says whether it is.
  const expandable = (id: string) =>
    document.getElementById(domId(id))?.hasAttribute("aria-expanded") ?? false;
  // The ids a row is open under: its own, and a merged package's.
  const openIds = (id: string): string[] => {
    const merged = document.getElementById(domId(id))?.dataset.mergedNode;
    return merged ? [id, merged] : [id];
  };

  // A click left of a row's name (on its indent, its chevron or its icon)
  // expands or collapses it, so the row's expander is easy to hit; anywhere
  // else, a click selects the row or cycle bar under the pointer, or clears
  // the selection if it is the selected one or the empty space; an arc's click
  // is the screen's (`ArcSettings.picking`), never the selection's, and a
  // click that misses an arc in their column does nothing (a hand that moves
  // while it clicks an arc doesn't select the row beneath). The second click of a double-click is left to the
  // double-click. Clicks in a context menu (a portal) reach the tree too, but
  // aren't in it.
  const click = async (event: MouseEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.button !== 0 || event.detail > 1) return;
    setKeyboard(false);
    const target = targetOf(event.target);
    if (target === "arc" || inArcColumn(event)) return;
    // ⌘ or Ctrl: the row joins the selected rows or leaves them.
    if (event.ctrlKey || event.metaKey) {
      if (target?.kind !== "rows") return;
      setCursor(target.ids[0]);
      await toggleSelected(target.ids[0]);
      return;
    }
    if (target?.kind === "rows") {
      const [id] = target.ids;
      setCursor(id);
      if (inExpander(event) && expandable(id)) {
        await toggle(openIds(id));
        return;
      }
    }
    const same =
      target !== null && selected !== null && sameFocus(target, selected);
    await onSelect(target === null || same ? null : target);
  };
  // A double-click on a row's name expands or collapses it, and leaves it
  // selected. Left of the name, the first click expanded it already.
  const doubleClick = async (event: MouseEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    const target = targetOf(event.target);
    if (target === null || target === "arc" || target.kind !== "rows") return;
    if (inArcColumn(event)) return;
    if (event.ctrlKey || event.metaKey || inExpander(event)) return;
    if (expandable(target.ids[0])) await toggle(openIds(target.ids[0]));
    await onSelect(target);
  };
  // The keyboard walks the visible rows as a tree: ↑ ↓ Home End move, →
  // expands or goes to the first child, ← collapses or goes to the parent;
  // + and − expand and collapse, as on every graph; Enter and Space select.
  const keyDown = async (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.defaultPrevented || event.altKey) return;
    // With ⌘ or Ctrl, only Enter and Space: they add the row or take it out.
    const toggling = event.ctrlKey || event.metaKey;
    if (toggling && event.key !== "Enter" && event.key !== " ") return;
    const rows = rowElements(event.currentTarget);
    if (rows.length === 0) return;
    const ids = rows.map((row) => row.dataset.nodeId ?? "");
    const index = cursorId === undefined ? -1 : ids.indexOf(cursorId);
    const row = index < 0 ? undefined : rows[index];
    const state = row ? itemOf(row)?.getAttribute("aria-expanded") : null;
    const start =
      selected?.kind === "rows" && ids.includes(selected.ids[0])
        ? selected.ids[0]
        : ids[0];
    let next: string | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = row ? ids[Math.min(index + 1, ids.length - 1)] : start;
        break;
      case "ArrowUp":
        next = row ? ids[Math.max(index - 1, 0)] : start;
        break;
      case "Home":
        next = ids[0];
        break;
      case "End":
        next = ids[ids.length - 1];
        break;
      case "ArrowRight":
        if (!row || cursorId === undefined) next = start;
        else if (state === "false") {
          event.preventDefault();
          setKeyboard(true);
          await toggle(openIds(cursorId));
          return;
        } else if (
          state === "true" &&
          rows[index + 1] &&
          parentRowOf(rows[index + 1]) === row
        ) {
          next = ids[index + 1];
        }
        break;
      case "ArrowLeft":
        if (!row || cursorId === undefined) next = start;
        else if (state === "true") {
          event.preventDefault();
          setKeyboard(true);
          await toggle(openIds(cursorId));
          return;
        } else next = parentRowOf(row)?.dataset.nodeId;
        break;
      // Expands the row.
      case "+":
      case "=":
        event.preventDefault();
        setKeyboard(true);
        if (row && cursorId !== undefined && state === "false") {
          await toggle(openIds(cursorId));
        }
        return;
      // Collapses the row, or, in a row that isn't open, the row it lies in,
      // which the cursor moves to.
      case "-": {
        event.preventDefault();
        setKeyboard(true);
        if (!row || cursorId === undefined) return;
        if (state === "true") {
          await toggle(openIds(cursorId));
          return;
        }
        const parent = parentRowOf(row)?.dataset.nodeId;
        if (parent === undefined) return;
        setCursor(parent);
        await toggle(openIds(parent));
        return;
      }
      // The search; in the dependency columns `/` is their edit mode.
      case "/":
        event.preventDefault();
        onSearch();
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        setKeyboard(true);
        if (cursorId !== undefined && toggling) {
          await toggleSelected(cursorId);
        } else if (cursorId !== undefined) {
          const focus = rowFocus(cursorId);
          const same = selected !== null && sameFocus(focus, selected);
          await onSelect(same ? null : focus);
        }
        return;
      default:
        return;
    }
    event.preventDefault();
    setKeyboard(true);
    if (next === undefined) return;
    setCursor(next);
    document
      .getElementById(domId(next))
      ?.querySelector("[data-node-id]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  if (query.isPending) {
    return <Message variant="loading" title="Loading the hierarchy…" />;
  }
  if (query.isError) {
    return (
      <Message variant="error" title="The hierarchy can't be loaded">
        {query.error.message}
      </Message>
    );
  }
  return (
    <div
      ref={tree}
      role="tree"
      aria-label="Hierarchy"
      tabIndex={0}
      aria-activedescendant={
        cursorId === undefined ? undefined : domId(cursorId)
      }
      // Takes the whole pane, so a click below the rows clears the selection.
      className="group/tree flex-1 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--hg-state-focus-ring)"
      onClick={click}
      onDoubleClick={doubleClick}
      onKeyDown={keyDown}
      onPointerDown={() => setKeyboard(false)}
    >
      <TreeArcs scope={scope} selected={selected} onSelect={onSelect}>
        <TreeLevel
          role="none"
          scope={scope}
          level={query.data}
          parentText=""
          depth={0}
          controls={controls}
        />
      </TreeArcs>
    </div>
  );
}

type CycleBarProps = {
  mark: CycleMark;
  depth: number;
  controls: TreeControls;
};

// One segment of the bar along a cycle's block, at the nodes' indent; the
// block's ends are inset, so two adjacent cycles read as two. A click selects
// the cycle, drawing the arcs that close it, and so does its context menu; a
// hit area wider than the bar makes it easy to hit. Selected, it is wider.
function CycleBar({ mark, depth, controls }: CycleBarProps) {
  const focus: ArcFocus = { kind: "cycle", members: mark.ids };
  const selected =
    controls.selected !== null && sameFocus(controls.selected, focus);
  const items = controls.menu?.(focus, null);
  return (
    <ArcFocusMenu focus={focus} items={items}>
      <span
        aria-hidden
        data-cycle-bar
        data-members={mark.ids.join(",")}
        data-selected={selected || undefined}
        // The bar's menu, not the row's.
        onContextMenu={(event) => event.stopPropagation()}
        className="absolute flex w-2 cursor-pointer justify-center"
        style={{
          left: `${depth * 14 - 3}px`,
          top: mark.first ? "4px" : "0",
          bottom: mark.last ? "4px" : "0",
        }}
      >
        <span
          className={twMerge(
            "bg-status-warning w-0.5 rounded-full",
            selected && "w-1",
          )}
        />
      </span>
    </ArcFocusMenu>
  );
}

function isExternal(node: TreeNode): boolean {
  return treeNodeKind(node.type, node.text) === "external";
}

type TreeLevelProps = {
  // The top level's list is no group: its items belong to the tree.
  role: "none" | "group";
  scope: GraphScope;
  level: TreeLevelData;
  parentText: string;
  depth: number;
  controls: TreeControls;
};

// Where a node sits in a cycle's contiguous block, to draw the block's bar.
type CycleMark = {
  first: boolean;
  last: boolean;
  // The other members, by label, for the row's description.
  others: string[];
  // All members, by id, for the arcs.
  ids: string[];
};

function cycleMarks(
  level: TreeLevelData,
  parentText: string,
): Map<string, CycleMark> {
  const labels = new Map(
    level.nodes.map((node) => [
      node.id,
      treeNodeLabel(node.type, node.text, parentText),
    ]),
  );
  const marks = new Map<string, CycleMark>();
  for (const cycle of level.cycles) {
    const cycleLabels = cycle.map((id) => labels.get(id) ?? id);
    cycle.forEach((id, index) => {
      marks.set(id, {
        first: index === 0,
        last: index === cycle.length - 1,
        others: cycleLabels.filter((_, other) => other !== index),
        ids: cycle,
      });
    });
  }
  return marks;
}

function TreeLevel({
  role,
  scope,
  level,
  parentText,
  depth,
  controls,
}: TreeLevelProps) {
  const nodes = level.nodes;
  const marks = cycleMarks(level, parentText);
  // At the top level, External Types (the library types the code uses, not a
  // module or group of its own) goes last, below a separator: everything
  // depends on it, so the arcs to it run with the order.
  const ordered =
    depth === 0
      ? [
          ...nodes.filter((node) => !isExternal(node)),
          ...nodes.filter(isExternal),
        ]
      : nodes;
  const items = ordered.map((node) => (
    <TreeItem
      key={node.id}
      scope={scope}
      node={node}
      separated={depth === 0 && isExternal(node) && ordered.length > 1}
      cycle={marks.get(node.id)}
      parentText={parentText}
      depth={depth}
      controls={controls}
    />
  ));
  return (
    <ul role={role} className="flex flex-col">
      {items}
    </ul>
  );
}

type TreeItemProps = {
  scope: GraphScope;
  node: TreeNode;
  separated: boolean;
  cycle: CycleMark | undefined;
  parentText: string;
  depth: number;
  controls: TreeControls;
};

function TreeItem({
  scope,
  node,
  separated,
  cycle,
  parentText,
  depth,
  controls,
}: TreeItemProps) {
  const kind = treeNodeKind(node.type, node.text);
  // A type's members aren't shown: their dependencies aren't resolved yet.
  const expandable = node.hasChildren && kind !== "type";
  // A module drawn merged with its same-named package: the module's row,
  // the package's children below it. A link may name the package: its state
  // is the row's.
  const merged = useMergedPackage(scope, node);
  const ids = merged ? [node.id, merged.id] : [node.id];
  // The node whose children the row shows.
  const shown = merged ?? node;
  const open = expandable && ids.some((id) => controls.expanded.has(id));
  const children = useQuery({
    ...hierarchyTreeChildrenQueryOptions(
      scope,
      shown.id,
      ordersChildren(shown.type, shown.text),
    ),
    enabled: open,
  });
  const Chevron = open ? ChevronDown : ChevronRight;
  const label = treeNodeLabel(node.type, node.text, parentText);
  // A row with arcs: its children aren't shown (an open node still loading
  // them counts as closed, so the arcs don't flicker).
  const frontier = !(open && children.isSuccess);
  // A view group's children are named relative to the level above the group:
  // `app` below `locations` › `application`.
  const childParentText = kind === "group" ? parentText : shown.text;
  const focus = rowFocus(node.id);
  // One of the selected rows (under the module's id or the package's).
  const selectedId = ids.find((id) => focusHolds(controls.selected, id));
  const selected = selectedId !== undefined;
  // Collapsed over a selected row: the selection is out of sight, so the
  // row shows it holds it.
  const holdsSelection =
    expandable &&
    !open &&
    !selected &&
    ids.some((id) => controls.selectionPath.has(id));
  const atCursor = controls.keyboard && controls.cursorId === node.id;
  // The selected row is scrolled into view, also when it was selected
  // elsewhere (a link, the Selection tree's menu) and appears once its level
  // loads.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) {
      rowRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [selected]);
  // The row the search went to comes to the middle, where it is seen with
  // what is around it.
  const found =
    controls.found && ids.includes(controls.found.id) ? controls.found : null;
  useEffect(() => {
    if (found) {
      rowRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
    }
  }, [found]);
  const mono = kind === "type" || kind === "member" || kind === "package";
  // The full name, and the lone packages a folded row stands for; on the
  // label only, left of the arcs.
  const title = [
    merged
      ? `${node.text}\npackage ${foldedTitle(merged) ?? merged.text}`
      : (foldedTitle(node) ?? node.text),
    holdsSelection && "contains the selection",
  ]
    .filter(Boolean)
    .join("\n");
  // The row's menu: select it, add it to the selected rows or take it out,
  // expand or collapse it, and copy its names and paths.
  const menuItems = (
    <>
      <SelectionItem
        id={selectedId ?? node.id}
        selected={selected}
        controls={controls}
      />
      {holdsSelection && (
        <ContextMenuItem onSelect={controls.revealSelection}>
          <LocateFixed />
          Reveal the selection
        </ContextMenuItem>
      )}
      {expandable && (
        <ContextMenuItem onSelect={() => controls.toggle(ids)}>
          {open ? <SquareMinus /> : <SquarePlus />}
          {open ? "Collapse" : "Expand"}
          <ContextMenuShortcut>
            {open ? "− / Double-click" : "+ / Double-click"}
          </ContextMenuShortcut>
        </ContextMenuItem>
      )}
      <ScreenItems items={controls.menu?.(focus, node)} />
      <ContextMenuSeparator />
      <CopyNodeSubmenu node={node} />
    </>
  );
  return (
    <li
      role="treeitem"
      id={controls.domId(node.id)}
      aria-expanded={expandable ? open : undefined}
      aria-selected={selected}
      aria-label={label}
      // No tooltip on the row: it would cover the arcs.
      aria-description={rowDescription(
        node,
        merged,
        cycle?.others,
        holdsSelection,
      )}
      data-cycle={cycle ? "true" : undefined}
      data-holds-selection={holdsSelection || undefined}
      data-tree-node={node.id}
      // The package the row is merged with: the arcs and the keyboard take
      // it for the row.
      data-merged-node={merged?.id}
      className={twMerge(separated && "border-border mt-1 border-t pt-1")}
    >
      {/* A click selects the row (see `TreeRoot`); its context menu too. */}
      <ArcFocusMenu focus={focus} items={menuItems}>
        <div
          ref={rowRef}
          data-node-id={node.id}
          data-merged-id={merged?.id}
          data-label={label}
          data-text={node.text}
          data-type={node.type}
          data-frontier={frontier ? "true" : undefined}
          style={{ paddingLeft: `${depth * 14 + 4}px` }}
          // Not selectable: a double-click would select the word under the
          // pointer.
          className={twMerge(
            "hover:bg-state-hover relative flex w-full cursor-pointer items-center gap-1 rounded-[4px] py-[3px] text-left text-[13px] select-none",
            selected &&
              "bg-state-selected-bg text-state-selected-fg hover:bg-state-selected-bg",
            // Holding the selection out of sight: a bar in the selection's
            // colour, without its fill.
            holdsSelection &&
              "shadow-[inset_3px_0_0_0_var(--hg-state-selected-bar)]",
            atCursor &&
              "group-focus/tree:outline-2 group-focus/tree:-outline-offset-2 group-focus/tree:outline-(--hg-state-focus-ring)",
          )}
        >
          {cycle && <CycleBar mark={cycle} depth={depth} controls={controls} />}
          {expandable ? (
            <button
              type="button"
              // No tab stop: the keyboard expands with → and ←.
              tabIndex={-1}
              aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
              // A click on it expands or collapses the row (see `TreeRoot`).
              data-expander
              // Drawn 14 px; the pointer finds it in 24 px (WCAG 2.2 target size).
              className="text-fg-subtle hover:text-fg relative flex size-3.5 shrink-0 items-center justify-center after:absolute after:-inset-[5px]"
            >
              <Chevron className="size-3.5" />
            </button>
          ) : (
            <span className="size-3.5 shrink-0" />
          )}
          <NodeIcon
            type={node.type}
            text={node.text}
            aria-hidden
            // Left of the name: a click on it expands the row, too.
            data-expander
            className="text-fg-subtle size-3.5 shrink-0"
          />
          {found ? (
            <span data-tree-label title={title} className="flex min-w-0">
              <MarkedLabel
                label={label}
                text={shown.text}
                term={found.term}
                className={twMerge(mono && "font-mono text-[12px]")}
              />
            </span>
          ) : (
            <MiddleTruncated
              data-tree-label
              text={label}
              title={title}
              className={twMerge(mono && "font-mono text-[12px]")}
            />
          )}
          {cycle && (
            <Repeat2
              aria-hidden
              // Ends the label: the arcs start after it.
              data-tree-label
              className="text-status-warning size-3.5 shrink-0"
            />
          )}
          {/* The labels stop short of the arcs (see `TreeArcs`). */}
          <span
            aria-hidden
            className="shrink-0"
            style={{ width: "var(--arc-gutter, 0px)" }}
          />
        </div>
      </ArcFocusMenu>
      {open && (
        <TreeChildren
          scope={scope}
          query={children}
          childParentText={childParentText}
          depth={depth + 1}
          controls={controls}
        />
      )}
    </li>
  );
}

type TreeChildrenProps = {
  scope: GraphScope;
  query: { isPending: boolean; isError: boolean; data?: TreeLevelData };
  childParentText: string;
  depth: number;
  controls: TreeControls;
};

function TreeChildren({
  scope,
  query,
  childParentText,
  depth,
  controls,
}: TreeChildrenProps) {
  if (query.isError) {
    return (
      <p
        className="text-status-error py-[3px] text-[12px]"
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        The children can't be loaded.
      </p>
    );
  }
  if (query.isPending || !query.data) {
    return (
      <p
        className="text-fg-muted py-[3px] text-[12px]"
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        Loading…
      </p>
    );
  }
  return (
    <TreeLevel
      role="group"
      scope={scope}
      level={query.data}
      parentText={childParentText}
      depth={depth}
      controls={controls}
    />
  );
}

// What a folded row stands for: the lone packages above it, outermost first.
function foldedTitle(node: TreeNode): string | undefined {
  if (node.compactedFrom.length === 0) return undefined;
  const skipped = node.compactedFrom.map((package_) => package_.text);
  return `${node.text}\nfolded: ${skipped.join(", ")}`;
}

// A row's description for assistive technology: what it stands for when it
// is folded, the cycle it is in, and whether it hides the selection.
function rowDescription(
  node: TreeNode,
  merged: TreeNode | undefined,
  cycleOthers: string[] | undefined,
  holdsSelection: boolean,
): string | undefined {
  const parts: string[] = [];
  if (merged) parts.push(`package ${merged.text}`);
  const folded = merged ?? node;
  if (folded.compactedFrom.length > 0) {
    const skipped = folded.compactedFrom.map((package_) => package_.text);
    parts.push(`folded from ${skipped.join(", ")}`);
  }
  if (cycleOthers)
    parts.push(`in a dependency cycle with ${cycleOthers.join(", ")}`);
  if (holdsSelection) parts.push("contains the selection");
  return parts.length > 0 ? parts.join("; ") : undefined;
}

type ScreenItemsProps = {
  items: ReactNode;
};

// The screen's items in a row's menu, set apart from the tree's.
function ScreenItems({ items }: ScreenItemsProps) {
  if (items === null || items === undefined || items === false) return null;
  return (
    <>
      <ContextMenuSeparator />
      {items}
    </>
  );
}

// Whether a click lies in the column the arcs are drawn in (their SVG's
// width; none without arcs), across the whole tree's height.
function inArcColumn(event: MouseEvent<HTMLDivElement>): boolean {
  const arcs = event.currentTarget.querySelector(
    'svg[aria-label="Dependencies"]',
  );
  if (!arcs) return false;
  const { left, right } = arcs.getBoundingClientRect();
  return right > left && event.clientX >= left && event.clientX <= right;
}
