import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { X } from "lucide-react";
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
  ignoredIn,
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

// What the start screen keeps when another hierarchy view is chosen: the
// kind filter and a chosen direction view.
export const VIEW_INDEPENDENT_PARAMS: readonly string[] = [
  ...VIEW_INDEPENDENT_FILTER_PARAMS,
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
          clearedParams={FILTER_PARAMS}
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
  const query = useQuery(dependencySetQueryOptions(scope, ids));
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
            ...FILTER_PARAMS,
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
    </span>
  );
}

// " of <name>", the name as written, not in the title's capitals; a group's
// size, its names as the tooltip.
function PaneSelectionName({ scope, ids }: SelectionNameProps) {
  const query = useQuery(dependencySetQueryOptions(scope, ids));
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
