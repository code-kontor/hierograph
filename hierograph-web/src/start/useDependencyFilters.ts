import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";

import { useGraphScope } from "@/frame/GraphScope";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";

import {
  type DependencyFilters,
  FILTER_PARAMS,
  filtersFromSearch,
  IGNORED_PARAMS,
  KEPT_PARAMS,
  KINDS_PARAM,
  setSides,
  toServerFilter,
  type TreeMarks,
  type TreeSide,
} from "./dependencyFilters";
import { normalizeKinds, orderedKinds } from "./dependencyKinds";
import {
  type DependencyEnd,
  dependencyKindsQueryOptions,
  ignoredDependenciesQueryOptions,
  type IgnoreEffectSet,
  ignoreMarkQueryOptions,
  type MarkedNode,
} from "./queries";
import {
  ignoreOthers as ignoreOtherMarks,
  nodeState,
  normalizeMarks,
  type PathOf,
  sameMarks,
  toggleMarks,
} from "./treeMarks";

// The pick of each tree, by its URL param (see `PICK_PARAMS`).
const PICK_OF_TREE: Record<TreeSide, string> = {
  used_by: "used_by_pick_id",
  selection: "selection_pick_id",
  uses: "uses_pick_id",
};

export type DependencyFiltersState = {
  filters: DependencyFilters;
  // The graph's kinds, once loaded (only asked for while a kind filter is set
  // or `wantKinds`).
  graphKinds: string[] | undefined;
  setKinds: (kinds: string[] | null) => Promise<void>;
  // Toggles a row of a tree (`path`: its predecessors, nearest first):
  // ticked becomes ignored, unticked and mixed become kept.
  toggle: (
    side: TreeSide,
    node: DependencyEnd,
    path: readonly string[],
    pathOf: PathOf,
  ) => Promise<void>;
  // Ignores everything of a tree but `node` (`others`: its siblings and
  // those of the rows above it, each with its path).
  ignoreOthers: (
    side: TreeSide,
    node: DependencyEnd,
    path: readonly string[],
    others: readonly (DependencyEnd & { path: readonly string[] })[],
    pathOf: PathOf,
  ) => Promise<void>;
  // Removes every mark of a tree.
  resetMarks: (side: TreeSide) => Promise<void>;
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
  const filters: DependencyFilters = { ...raw, kinds };

  const update = async (changes: Record<string, unknown>) => {
    await navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...changes,
      }),
      replace: true,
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
    await update({ [KINDS_PARAM]: value === "" ? undefined : value });
  };

  const marksParams = (side: TreeSide, marks: TreeMarks) => ({
    [IGNORED_PARAMS[side]]:
      marks.ignoredIds.length > 0 ? marks.ignoredIds : undefined,
    [KEPT_PARAMS[side]]: marks.keptIds.length > 0 ? marks.keptIds : undefined,
  });

  // The tree's pick param, to drop when one of `ignored` is the pick or
  // lies above it; `{}` otherwise.
  const dropPick = async (side: TreeSide, ignored: readonly string[]) => {
    const pickParam = PICK_OF_TREE[side];
    const pick = search[pickParam];
    if (ignored.length === 0 || pick === undefined || pick === null || !scope) {
      return {};
    }
    const pickId = String(pick);
    if (ignored.includes(pickId)) return { [pickParam]: undefined };
    const pickPath = await queryClient.fetchQuery(
      dependencyPickPathQueryOptions(scope, pickId),
    );
    return pickPath.some((id) => ignored.includes(id))
      ? { [pickParam]: undefined }
      : {};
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
    node: DependencyEnd,
    path: readonly string[],
    pathOf: PathOf,
  ) => {
    const next = toggleMarks(node.id, path, filters.trees[side], pathOf);
    const ignoring = nodeState(node.id, path, next) === "ignored";
    seed(node, path);
    await update({
      ...marksParams(side, next),
      ...(await dropPick(side, ignoring ? [node.id] : [])),
    });
  };

  const ignoreOthers = async (
    side: TreeSide,
    node: DependencyEnd,
    path: readonly string[],
    others: readonly (DependencyEnd & { path: readonly string[] })[],
    pathOf: PathOf,
  ) => {
    const next = ignoreOtherMarks(
      { id: node.id, path },
      others,
      filters.trees[side],
      pathOf,
    );
    seed(node, path);
    for (const other of others) seed(other, other.path);
    await update({
      ...marksParams(side, next),
      ...(await dropPick(
        side,
        others.map((other) => other.id),
      )),
    });
  };

  const resetMarks = async (side: TreeSide) => {
    await update(marksParams(side, { ignoredIds: [], keptIds: [] }));
  };

  const clearAll = async () => {
    await update(
      Object.fromEntries(FILTER_PARAMS.map((param) => [param, undefined])),
    );
  };

  return {
    filters,
    graphKinds,
    setKinds,
    toggle,
    ignoreOthers,
    resetMarks,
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
      effect("incoming"),
      effect("outgoing"),
    ),
    enabled: scope !== undefined && selectionIds !== undefined && active,
  });
  return active ? query.data : undefined;
}
