import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { twMerge } from "tailwind-merge";

import { GesturesHelp } from "@/design-system/graph/GesturesHelp";
import { Pane } from "@/design-system/layout/Pane";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/design-system/ui/resizable";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { historyStep } from "@/frame/history";
import { NoticeLine } from "@/frame/notice";
import { type ArcSettings, ArcSettingsProvider } from "@/hierarchy/ArcSettings";
import { HierarchyLayout } from "@/hierarchy/HierarchyLayout";
import { useSelectedIds } from "@/hierarchy/selection";

import {
  FILTER_PARAMS,
  FOCUS_PARAMS,
  IGNORED_PARAMS,
  ignoredIn,
  KINDS_PARAM,
  VIEW_INDEPENDENT_FILTER_PARAMS,
} from "./dependencyFilters";
import { DependencyListPane } from "./DependencyList";
import {
  DEPENDENCY_GESTURES,
  DEPENDENCY_LEGEND,
  DependencyTrees,
  DIRECTION_PARAM,
  DirectionModeSwitch,
  selectionName,
  selectionNames,
  TREE_ROW_PARAMS,
  useDirection,
} from "./DependencyTrees";
import { KindFilterButton } from "./KindFilter";
import { ListHighlightContext, NO_HIGHLIGHT } from "./listHighlight";
import { PICK_PARAMS, useDropAllPicks } from "./picks";
import { dependencySetQueryOptions } from "./queries";
import { SELF_REFERENCES_PARAM, useSelfReferences } from "./selfReferences";
import { SelfReferencesMenu } from "./SelfReferencesMenu";
import { useArcPicking } from "./useArcPicking";
import { useDependencyFilters } from "./useDependencyFilters";
import { useKeepHierarchyExpansion } from "./useKeepHierarchyExpansion";

// The dependency list's tabs, for the start route's
// `dependency_list_direction`.
export { DEPENDENCY_LIST_TABS } from "./DependencyList";
export { DIRECTION_MODES } from "./DependencyTrees";
// The dependency filters' params, for the start route and the screen list.
export { FOCUS_DIRECTION_VALUES, parseKindList } from "./dependencyFilters";
// The dependency table's params, for the start route.
export { type ListSearch, parseListSearch } from "./listState";
// The self-references' param, for the start route.
export { parseSelfReferences } from "./selfReferences";

// What the start screen keeps when another hierarchy view is chosen: the
// kind filter, the choice of self-references and a chosen direction view.
export const VIEW_INDEPENDENT_PARAMS: readonly string[] = [
  ...VIEW_INDEPENDENT_FILTER_PARAMS,
  SELF_REFERENCES_PARAM,
  DIRECTION_PARAM,
];

// What the start screen derives from the tree's selection, cleared with a
// new one: the picks in the dependency trees, their open rows and the
// Selection tree's marks (the kinds and the other trees' marks stay while
// walking through the hierarchy), and the list's tab (a chosen direction
// view stays).
export const START_SELECTION_PARAMS: readonly string[] = [
  ...Object.values(PICK_PARAMS),
  ...TREE_ROW_PARAMS,
  "dependency_list_direction",
];

// The start screen: the hierarchy tree of the current hierarchy view, and
// beside it the dependencies of its selection (#77), as three trees and,
// below them, as a list. The view is chosen in the
// header, and the server's state is in the header's status panel. It needs no
// graph: the tree says when there is none.
export function StartPage() {
  const scope = useGraphScope();
  // Undo and Redo leave the hierarchy's open rows as they are.
  useKeepHierarchyExpansion();
  // The nodes of the list's selected line: the trees fade the others.
  const [highlight, setHighlight] = useState(NO_HIGHLIGHT);
  const selectedIds = useSelectedIds();
  // The tree's arcs follow the dependencies' direction view and kind filter.
  // A click on an arc narrows the dependencies to it (#95).
  const filters = useDependencyFilters().filters;
  const arcs: ArcSettings = {
    mode: useDirection(false).mode,
    kinds: filters.kinds,
    picking: useArcPicking(),
    // An arc to a node ignored in its tree is drawn faint (WP5).
    ignoredIn: (direction, lineage) => ignoredIn(filters, direction, lineage),
    // Esc drops the picks first, then clears the selection.
    stepBack: useDropAllPicks(),
  };
  return (
    <ArcSettingsProvider settings={arcs}>
      <ListHighlightContext value={{ ids: highlight, set: setHighlight }}>
        <HierarchyLayout
          autoSaveId="start-columns"
          selectionParams={START_SELECTION_PARAMS}
          // Without a selection, the filters go too: the kinds and the trees'
          // marks stay only from node to node.
          clearedParams={CLEARED_PARAMS}
          opensToLink
          railSelection={
            scope &&
            selectedIds !== undefined && (
              <SelectionName scope={scope} ids={selectedIds} />
            )
          }
          narrow={
            <>
              <div className="h-[420px]">
                <DependencyPane />
              </div>
              <div className="h-[320px]">
                <DependencyListPane />
              </div>
            </>
          }
        >
          <ResizablePanelGroup
            orientation="vertical"
            autoSaveId="start-dependencies"
          >
            <ResizablePanel id="trees" defaultSize="40%" minSize="20%">
              <DependencyPane />
            </ResizablePanel>
            <ResizableHandle
              aria-label="Resize the dependency list"
              // Drawn 6 px; the pointer finds it in 12 px.
              className="my-0.5 rounded-[4px] after:absolute after:inset-x-0 after:-inset-y-[3px] aria-[orientation=horizontal]:h-1.5"
            />
            <ResizablePanel id="list" defaultSize="60%" minSize="15%">
              <DependencyListPane />
            </ResizablePanel>
          </ResizablePanelGroup>
        </HierarchyLayout>
      </ListHighlightContext>
    </ArcSettingsProvider>
  );
}

type SelectionNameProps = {
  scope: GraphScope;
  ids: string[];
};

// The selection's name, as the dependency pane has it (the same query).
function SelectionName({ scope, ids }: SelectionNameProps) {
  const query = useQuery(
    dependencySetQueryOptions(scope, ids, useSelfReferences()),
  );
  const selection = query.data?.selection;
  if (!selection) return null;
  return (
    <span
      data-testid="rail-selection"
      title={selectionNames(selection)}
      className="text-fg min-h-0 rotate-180 truncate font-mono text-[12px] [writing-mode:vertical-rl]"
    >
      {selectionName(selection)}
    </span>
  );
}

// The dependency pane's title: whose dependencies these are, so the trees
// can't be taken for the hierarchy (with the hierarchy collapsed, "Used by"
// sits where it was).
// What goes with the selection, cleared in the pane's title or in the
// hierarchy: the filters, the self-references (hidden again) and a chosen direction (back to Auto); a new
// selection keeps the direction.
const CLEARED_PARAMS: readonly string[] = [
  ...FILTER_PARAMS,
  SELF_REFERENCES_PARAM,
  DIRECTION_PARAM,
];

function DependencyPaneTitle() {
  const scope = useGraphScope();
  const search: { selected_cycle_ids?: unknown } = useSearch({
    strict: false,
  });
  const navigate = useNavigate();
  const selectedIds = useSelectedIds();
  // With picks, Esc drops them, not the selection.
  const picked = useDropAllPicks() !== undefined;
  const anything =
    selectedIds !== undefined || search.selected_cycle_ids !== undefined;
  // As clearing it in the hierarchy tree: the picks, the trees' open rows
  // and the filters go with it.
  const clear = async () => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        selected_ids: undefined,
        selected_cycle_ids: undefined,
        ...Object.fromEntries(
          [
            ...Object.values(PICK_PARAMS),
            ...TREE_ROW_PARAMS,
            ...CLEARED_PARAMS,
          ].map((param) => [param, undefined]),
        ),
      }),
      ...historyStep("Clear selection"),
    } as never);
  };
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span role="heading" aria-level={2} className="truncate">
        Dependencies
        {scope && selectedIds !== undefined && (
          <PaneSelectionName scope={scope} ids={selectedIds} />
        )}
      </span>
      {anything && (
        <button
          type="button"
          aria-label="Clear selection"
          title={picked ? "Clear selection" : "Clear selection (Esc)"}
          onClick={clear}
          className={twMerge(
            ghostIconTriggerClassName,
            "size-6 shrink-0 normal-case",
          )}
        >
          <X className="size-3.5" />
        </button>
      )}
      {/* Without a selection there is no view to reset. */}
      {anything && <ResetViewButton />}
    </span>
  );
}

// What Reset view clears: the picks, the trees' marks, the kind filter, the
// Focus, the self-references and a chosen direction; the selection, the hierarchy's and the
// trees' open rows stay.
const RESET_PARAMS: readonly string[] = [
  ...Object.values(PICK_PARAMS),
  ...FILTER_PARAMS,
  SELF_REFERENCES_PARAM,
  DIRECTION_PARAM,
];

// The number of ids in a param's value (a list, or one id).
function idCount(value: unknown): number {
  return Array.isArray(value) ? value.length : value == null ? 0 : 1;
}

// `Reset view` (WP7), after the clear button while anything narrows or
// steers the dependencies: one history step back to the selection's plain
// view. Its tooltip says what goes: `Clears 1 pick, 1 ignored node, the
// kind filter, the Focus and the outgoing view`.
function ResetViewButton() {
  const search: Record<string, unknown> = useSearch({ strict: false });
  const navigate = useNavigate();
  const count = (params: readonly string[]) =>
    params.reduce((sum, param) => sum + idCount(search[param]), 0);
  const picks = count(Object.values(PICK_PARAMS));
  const ignored = count(Object.values(IGNORED_PARAMS));
  const focus = count(Object.values(FOCUS_PARAMS)) > 0;
  const direction = search[DIRECTION_PARAM];
  const parts = [
    picks > 0 && `${picks} ${picks === 1 ? "pick" : "picks"}`,
    ignored > 0 && `${ignored} ignored ${ignored === 1 ? "node" : "nodes"}`,
    search[KINDS_PARAM] !== undefined && "the kind filter",
    focus && "the Focus",
    search[SELF_REFERENCES_PARAM] !== undefined && "the self-references",
    typeof direction === "string" && `the ${direction} view`,
  ].filter((part): part is string => typeof part === "string");
  // Kept nodes alone narrow nothing, yet the reset takes them too.
  if (!RESET_PARAMS.some((param) => search[param] !== undefined)) {
    return null;
  }
  const listed =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
      : (parts[0] ?? "the trees' marks");
  const reset = async () => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...Object.fromEntries(RESET_PARAMS.map((param) => [param, undefined])),
      }),
      ...historyStep("Reset view"),
    } as never);
  };
  return (
    <button
      type="button"
      title={`Reset view: clears ${listed}`}
      onClick={reset}
      className="text-fg-muted hover:bg-state-hover hover:text-fg focus-visible:ring-ring ml-1 flex h-6 shrink-0 items-center gap-1 rounded-[4px] px-1.5 font-sans text-[12px] tracking-normal normal-case outline-none focus-visible:ring-2"
    >
      <RotateCcw aria-hidden className="size-3.5" />
      Reset view
    </button>
  );
}

// " of <name>", the name as written, not in the title's capitals; a group's
// size, its names as the tooltip.
function PaneSelectionName({ scope, ids }: SelectionNameProps) {
  const query = useQuery(
    dependencySetQueryOptions(scope, ids, useSelfReferences()),
  );
  const selection = query.data?.selection;
  if (!selection) return null;
  return (
    <>
      {" of "}
      <span
        className="text-fg normal-case"
        title={selection.length > 1 ? selectionNames(selection) : undefined}
      >
        {selectionName(selection)}
      </span>
    </>
  );
}

// The dependencies of the tree's selection: what uses it, the selection, and
// what it uses, as three trees.
function DependencyPane() {
  return (
    <Pane
      title={<DependencyPaneTitle />}
      toolbar={
        <>
          <KindFilterButton />
          <SelfReferencesMenu />
          <DirectionModeSwitch />
          <GesturesHelp
            gestures={DEPENDENCY_GESTURES}
            legend={DEPENDENCY_LEGEND}
          />
        </>
      }
      bodyClassName="flex flex-col"
    >
      <div className="relative min-h-0 flex-1">
        {/* What a step also did, `hierograph-server left the selection ·
            Undo`: over the trees' top, so nothing moves. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center">
          <div className="pointer-events-auto max-w-[min(640px,100%)] pt-1">
            <NoticeLine />
          </div>
        </div>
        <DependencyTrees />
      </div>
    </Pane>
  );
}
