import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";

import { useGraphScope } from "@/frame/GraphScope";
import { historyStep } from "@/frame/history";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";
import { idList } from "@/hierarchy/selection";

import {
  clearedFilterParams,
  type DependencyFilters,
  type DependencySetName,
  FILTER_PARAMS,
  filtersFromSearch,
  FOCUS_DIRECTION_PARAM,
  FOCUS_PARAMS,
  IGNORED_PARAMS,
  KEPT_PARAMS,
  KINDS_PARAM,
  type ListFilter,
  setSides,
  toServerFilter,
  TREE_SIDES,
  TREE_TITLES,
  type TreeMarks,
  type TreeSide,
} from "./dependencyFilters";
import { normalizeKinds, orderedKinds } from "./dependencyKinds";
import { PICK_PARAMS, pickParam } from "./picks";
import {
  type DependencyEnd,
  dependencyKindsQueryOptions,
  ignoredDependenciesQueryOptions,
  type IgnoreEffectSet,
  ignoreMarkQueryOptions,
  type MarkedNode,
} from "./queries";
import { useSelfReferences } from "./selfReferences";
import {
  ignoreMarksOf,
  nodeState,
  normalizeMarks,
  type PathOf,
  sameMarks,
  toggleMarksOf,
} from "./treeMarks";

// The picks of each tree, by their URL param (see `PICK_PARAMS`).
const PICK_OF_TREE: Record<TreeSide, string> = {
  used_by: PICK_PARAMS.usedBy,
  selection: PICK_PARAMS.part,
  uses: PICK_PARAMS.uses,
};

// A row of a tree with its predecessors, nearest first.
export type PlacedEnd = DependencyEnd & { path: readonly string[] };

// Nodes in a history step: one by name, several by count.
function namesOf(nodes: readonly DependencyEnd[]): string {
  return nodes.length === 1 ? nodes[0].text : `${nodes.length} nodes`;
}

// A Focus's history step, its trees in order: `Focus KindFilter →
// KindAliases`; `Drop the focus` without.
function focusStep(ends: readonly FocusEnd[] | null): string {
  if (ends === null) return "Drop the focus";
  const named = TREE_SIDES.flatMap((side) =>
    ends
      .filter((end) => end.side === side && end.nodes.length > 0)
      .map((end) => namesOf(end.nodes)),
  );
  return `Focus ${named.join(" → ")}`;
}

// The nodes a Focus keeps in one tree, with their paths where known (a
// group's node may come without one: it is looked up).
export type FocusEnd = {
  side: TreeSide;
  nodes: readonly (DependencyEnd & { path?: readonly string[] })[];
};

export type DependencyFiltersState = {
  filters: DependencyFilters;
  // The graph's kinds, once loaded (only asked for while a kind filter is set
  // or `wantKinds`).
  graphKinds: string[] | undefined;
  setKinds: (kinds: string[] | null) => Promise<void>;
  // Toggles rows of a tree together (one, or the picked ones; `path`: a
  // row's predecessors, nearest first): ticked becomes ignored, unticked and
  // mixed become kept, all as the first one.
  toggle: (
    side: TreeSide,
    nodes: readonly PlacedEnd[],
    pathOf: PathOf,
  ) => Promise<void>;
  // Ignores nodes of a tree with everything below them, whatever their
  // state (the list's `Ignore`).
  ignore: (
    side: TreeSide,
    nodes: readonly PlacedEnd[],
    pathOf: PathOf,
  ) => Promise<void>;
  // Removes every mark of a tree.
  resetMarks: (side: TreeSide) => Promise<void>;
  // Sets the Focus, replacing any before (`null` drops it): per tree the
  // nodes it keeps, and the view while it is on, its dependencies'
  // direction (the page's own view back when it goes).
  setFocus: (
    ends: readonly FocusEnd[] | null,
    direction?: DependencySetName,
  ) => Promise<void>;
  // Focuses each tree on its picks (`picks`, by tree; a tree without any
  // stays whole), the picks set to them too, in one step named `step`; the
  // page's view stays.
  focusPicks: (
    picks: Readonly<Record<TreeSide, readonly string[]>>,
    step: string,
  ) => Promise<void>;
  // Clears the given filters at once (one history entry); the others stay.
  clearFilters: (cleared: readonly ListFilter[]) => Promise<void>;
  clearAll: () => Promise<void>;
};

// The dependency filters of the start page, read from the URL and normalised
// (unknown kinds dropped once the graph's kinds are known), with one setter
// per change. No filter state lives outside the URL.
export function useDependencyFilters(
  wantKinds = false,
): DependencyFiltersState {
  const scope = useGraphScope();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const raw = filtersFromSearch(search);
  const kindsQuery = useQuery({
    ...dependencyKindsQueryOptions(
      scope ?? { generation: "", view: undefined, viewsVersion: null },
    ),
    enabled: scope !== undefined && (raw.kinds !== null || wantKinds),
  });
  const graphKinds = kindsQuery.data;
  const kinds =
    graphKinds === undefined
      ? raw.kinds
      : normalizeKinds(raw.kinds, graphKinds);
  // The graph's root, which the Focus needs: the end of a focused node's
  // path (the marks' cached name query, seeded by the Focus).
  const focused = TREE_SIDES.flatMap((side) => raw.focus[side])[0];
  const focusNode = useQuery({
    ...ignoreMarkQueryOptions(
      scope ?? { generation: "", view: undefined, viewsVersion: null },
      focused ?? "",
    ),
    enabled: scope !== undefined && focused !== undefined,
  });
  const root = focused === undefined ? undefined : focusNode.data?.path.at(-1);
  const filters: DependencyFilters = { ...raw, kinds, root };

  // Every filter change is a navigation step, labelled (`step`): Undo takes
  // it back. (The URL's normalizations below replace the entry: they change
  // nothing.)
  const update = async (changes: Record<string, unknown>, step: string) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...changes,
      }),
      ...historyStep(step),
    } as never);
  };

  // A URL whose kinds the graph doesn't know, or that names all of them, is
  // rewritten to its normal form.
  const stored =
    typeof search[KINDS_PARAM] === "string" ? search[KINDS_PARAM] : undefined;
  const normal = kinds === null ? undefined : kinds.join(",");
  const needsRewrite = graphKinds !== undefined && stored !== normal;
  useEffect(() => {
    if (!needsRewrite) return;
    navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [KINDS_PARAM]: normal,
      }),
      replace: true,
    } as never).catch(() => undefined);
  }, [needsRewrite, normal, navigate]);

  const setKinds = async (next: string[] | null) => {
    const all = graphKinds ?? [];
    const value =
      next === null || (graphKinds !== undefined && next.length >= all.length)
        ? undefined
        : (graphKinds === undefined
            ? next
            : orderedKinds(all).filter((kind) => next.includes(kind))
          ).join(",");
    const count = value?.split(",").length ?? 0;
    const step =
      value === undefined
        ? "Kinds: all"
        : graphKinds === undefined
          ? `Kinds: ${count}`
          : `Kinds: ${count} of ${all.length}`;
    await update({ [KINDS_PARAM]: value === "" ? undefined : value }, step);
  };

  const marksParams = (side: TreeSide, marks: TreeMarks) => ({
    [IGNORED_PARAMS[side]]:
      marks.ignoredIds.length > 0 ? marks.ignoredIds : undefined,
    [KEPT_PARAMS[side]]: marks.keptIds.length > 0 ? marks.keptIds : undefined,
  });

  // The tree's picks param without the picks that one of `ignored` is or
  // lies above; `{}` when none goes.
  const dropPick = async (side: TreeSide, ignored: readonly string[]) => {
    const param = PICK_OF_TREE[side];
    const picks = idList(search[param]);
    if (ignored.length === 0 || picks.length === 0 || !scope) return {};
    const paths = await Promise.all(
      picks.map((pick) =>
        queryClient.fetchQuery(dependencyPickPathQueryOptions(scope, pick)),
      ),
    );
    const kept = picks.filter(
      (pick, index) =>
        !ignored.includes(pick) &&
        !paths[index].some((id) => ignored.includes(id)),
    );
    return kept.length === picks.length ? {} : { [param]: pickParam(kept) };
  };

  // A new mark's path is known: no round trip before the checkboxes show
  // it.
  const seed = (node: DependencyEnd, path: readonly string[]) => {
    if (!scope) return;
    const seeded: MarkedNode = {
      id: node.id,
      text: node.text,
      type: node.type,
      path: [...path],
    };
    queryClient.setQueryData<MarkedNode | null>(
      ignoreMarkQueryOptions(scope, node.id).queryKey,
      seeded,
    );
  };

  // Ignoring a node takes the tree's pick with it when the pick is the node
  // or lies below it.
  const toggle = async (
    side: TreeSide,
    nodes: readonly PlacedEnd[],
    pathOf: PathOf,
  ) => {
    const next = toggleMarksOf(nodes, filters.trees[side], pathOf);
    const ignored = nodes.filter(
      (node) => nodeState(node.id, node.path, next) === "ignored",
    );
    for (const node of nodes) seed(node, node.path);
    await update(
      {
        ...marksParams(side, next),
        ...(await dropPick(
          side,
          ignored.map((node) => node.id),
        )),
      },
      `${ignored.length > 0 ? "Ignore" : "Keep"} ${namesOf(nodes)} in ${TREE_TITLES[side]}`,
    );
  };

  const ignore = async (
    side: TreeSide,
    nodes: readonly PlacedEnd[],
    pathOf: PathOf,
  ) => {
    const next = ignoreMarksOf(nodes, filters.trees[side], pathOf);
    for (const node of nodes) seed(node, node.path);
    await update(
      {
        ...marksParams(side, next),
        ...(await dropPick(
          side,
          nodes.map((node) => node.id),
        )),
      },
      `Ignore ${namesOf(nodes)} in ${TREE_TITLES[side]}`,
    );
  };

  const resetMarks = async (side: TreeSide) => {
    await update(
      marksParams(side, { ignoredIds: [], keptIds: [] }),
      `Reset the ignored nodes in ${TREE_TITLES[side]}`,
    );
  };

  const clearFilters = async (cleared: readonly ListFilter[]) => {
    await update(clearedFilterParams(cleared), "Clear filters");
  };

  const setFocus = async (
    ends: readonly FocusEnd[] | null,
    direction?: DependencySetName,
  ) => {
    for (const end of ends ?? []) {
      for (const node of end.nodes) {
        if (node.path !== undefined) seed(node, node.path);
      }
    }
    await update(
      {
        ...Object.fromEntries(
          TREE_SIDES.map((side) => {
            const ids =
              ends
                ?.filter((end) => end.side === side)
                .flatMap((end) => end.nodes.map((node) => node.id)) ?? [];
            return [FOCUS_PARAMS[side], ids.length > 0 ? ids : undefined];
          }),
        ),
        [FOCUS_DIRECTION_PARAM]: ends === null ? undefined : direction,
      },
      focusStep(ends),
    );
  };

  const focusPicks = async (
    picks: Readonly<Record<TreeSide, readonly string[]>>,
    step: string,
  ) => {
    await update(
      {
        ...Object.fromEntries(
          TREE_SIDES.flatMap((side) => {
            const ids = picks[side].length > 0 ? [...picks[side]] : undefined;
            return [
              [FOCUS_PARAMS[side], ids],
              [PICK_OF_TREE[side], ids],
            ];
          }),
        ),
        [FOCUS_DIRECTION_PARAM]: undefined,
      },
      step,
    );
  };

  const clearAll = async () => {
    await update(
      Object.fromEntries(FILTER_PARAMS.map((param) => [param, undefined])),
      "Clear all filters",
    );
  };

  return {
    filters,
    graphKinds,
    setKinds,
    toggle,
    ignore,
    resetMarks,
    setFocus,
    focusPicks,
    clearFilters,
    clearAll,
  };
}

export type TreeMarkInfo = {
  marks: TreeMarks;
  // Every marked node by id, once all are loaded (`null`: unknown to the
  // graph); `undefined` before.
  nodes: Map<string, MarkedNode | null> | undefined;
  pathOf: PathOf;
};

// The marked nodes of a tree, with their names and paths.
export function useTreeMarks(side: TreeSide): TreeMarkInfo {
  const scope = useGraphScope();
  const { filters } = useDependencyFilters();
  const marks = filters.trees[side];
  const ids = [...new Set([...marks.ignoredIds, ...marks.keptIds])];
  const results = useQueries({
    queries: ids.map((id) => ({
      ...ignoreMarkQueryOptions(
        scope ?? { generation: "", view: undefined, viewsVersion: null },
        id,
      ),
      enabled: scope !== undefined,
    })),
  });
  const loaded = results.every((result) => result.data !== undefined);
  const byId = new Map<string, MarkedNode | null>();
  ids.forEach((id, index) => {
    const data = results[index]?.data;
    if (data !== undefined) byId.set(id, data);
  });
  return {
    marks,
    nodes: loaded ? byId : undefined,
    pathOf: (id) => byId.get(id)?.path ?? [],
  };
}

// Brings a tree's marks in the URL into normal form once their paths are
// known: unknown ids dropped, redundant marks removed; in the Selection tree
// a selected node can't be ignored.
export function useNormalizedMarks(
  side: TreeSide,
  selectedIds: readonly string[],
): void {
  const navigate = useNavigate();
  const { marks, nodes } = useTreeMarks(side);
  let normal: TreeMarks | undefined;
  if (nodes !== undefined) {
    const paths = new Map<string, readonly string[]>();
    for (const [id, node] of nodes) {
      if (node && !(side === "selection" && selectedIds.includes(id))) {
        paths.set(id, node.path);
      }
    }
    normal = normalizeMarks(marks, paths);
  }
  const rewrite =
    normal !== undefined && !sameMarks(normal, marks)
      ? JSON.stringify(normal)
      : undefined;
  useEffect(() => {
    if (rewrite === undefined) return;
    const next = JSON.parse(rewrite) as TreeMarks;
    navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [IGNORED_PARAMS[side]]:
          next.ignoredIds.length > 0 ? next.ignoredIds : undefined,
        [KEPT_PARAMS[side]]: next.keptIds.length > 0 ? next.keptIds : undefined,
      }),
      replace: true,
    } as never).catch(() => undefined);
  }, [rewrite, side, navigate]);
}

// How many dependencies a tree's ignored nodes remove, with every other
// filter applied and without picks: from its set, or for Selection from both
// sets shown (`directions`). `undefined` while loading, and without ignored
// nodes.
export function useIgnoredDependencies(
  side: TreeSide,
  selectionIds: readonly string[] | undefined,
  directions: "both" | "incoming" | "outgoing",
): number | undefined {
  const scope = useGraphScope();
  const { filters } = useDependencyFilters();
  const self = useSelfReferences();
  const active = filters.trees[side].ignoredIds.length > 0;
  const effect = (set: "incoming" | "outgoing"): IgnoreEffectSet => {
    const sides = setSides(set);
    if (sides.source !== side && sides.target !== side) return null;
    if (directions !== "both" && directions !== set) return null;
    return {
      with: toServerFilter(filters, set),
      without: toServerFilter(filters, set, { edit: { side, term: "" } }),
    };
  };
  const query = useQuery({
    ...ignoredDependenciesQueryOptions(
      scope ?? { generation: "", view: undefined, viewsVersion: null },
      [...(selectionIds ?? [])],
      self,
      effect("incoming"),
      effect("outgoing"),
    ),
    enabled: scope !== undefined && selectionIds !== undefined && active,
  });
  return active ? query.data : undefined;
}
