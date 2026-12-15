import { useQuery, useQueryClient } from "@tanstack/react-query";
import { use } from "react";

import type { GraphScope } from "@/frame/GraphScope";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";

import { toServerFilter, type TreeSide } from "./dependencyFilters";
import { treeSources, useDirectionMode } from "./DependencyTrees";
import {
  type DependencyEnd,
  dependencySetChildrenQueryOptions,
  dependencySetQueryOptions,
} from "./queries";
import { TreeEditorsContext } from "./TreeFilter";
import {
  type PlacedEnd,
  useDependencyFilters,
  useTreeMarks,
} from "./useDependencyFilters";

// What the dependency list's menus do to the trees' filters, a shortcut to
// the trees' own menus: a node of the list (a type, a group's module or
// package) lies in one tree, `Used by` or `Uses` for the other side, the
// Selection tree for the selection's side.
export type ListIgnore = {
  // Whether the node can be ignored there: a selected node can't.
  canIgnore: (side: TreeSide, id: string) => boolean;
  // Ignores the node with everything below it, as the tree's `Ignore`
  // would (a mixed node too, which the tree's checkbox would keep).
  ignore: (side: TreeSide, node: DependencyEnd) => Promise<void>;
  // Ignores everything of the tree but the node and the rows above it, as
  // the tree's `Ignore others`.
  ignoreOthers: (side: TreeSide, node: DependencyEnd) => Promise<void>;
  // Switches the tree into its edit mode; `undefined` while the tree isn't
  // shown.
  editTree: (side: TreeSide) => (() => void) | undefined;
};

export function useListIgnore(
  scope: GraphScope,
  selectionIds: string[],
): ListIgnore {
  const queryClient = useQueryClient();
  const filterState = useDependencyFilters();
  const directions = useDirectionMode();
  const editors = use(TreeEditorsContext);
  const set = useQuery(dependencySetQueryOptions(scope, selectionIds));
  const pathOfSide: Record<TreeSide, (id: string) => readonly string[]> = {
    used_by: useTreeMarks("used_by").pathOf,
    selection: useTreeMarks("selection").pathOf,
    uses: useTreeMarks("uses").pathOf,
  };
  // The node with its path as the trees place it: its display ancestors,
  // up to the root (the trees' cached pick paths).
  const placed = async (node: DependencyEnd): Promise<PlacedEnd> => ({
    id: node.id,
    text: node.text,
    type: node.type,
    path: await queryClient.fetchQuery(
      dependencyPickPathQueryOptions(scope, node.id),
    ),
  });
  // A row's children in the tree, as its level shows them (the trees'
  // cached queries): the union of the tree's sources'.
  const childrenOf = async (side: TreeSide, parent: string) => {
    const sources = treeSources(side, directions, {
      incoming: set.data?.incoming ?? 0,
      outgoing: set.data?.outgoing ?? 0,
    });
    const levels = await Promise.all(
      sources.map((source) =>
        queryClient.fetchQuery(
          dependencySetChildrenQueryOptions(
            scope,
            selectionIds,
            source.direction,
            source.picks,
            parent,
            source.side,
            toServerFilter(filterState.filters, source.direction),
          ),
        ),
      ),
    );
    return [
      ...new Map(levels.flat().map((child) => [child.id, child])).values(),
    ];
  };
  // Where the tree starts: the selected nodes, or the root.
  const topIds = (side: TreeSide) =>
    side === "selection" ? selectionIds : set.data ? [set.data.root.id] : [];
  const canIgnore = (side: TreeSide, id: string) =>
    !(side === "selection" && selectionIds.includes(id));
  return {
    canIgnore,
    ignore: async (side, node) => {
      if (!canIgnore(side, node.id)) return;
      const row = await placed(node);
      await filterState.ignore(side, [row], pathOfSide[side]);
    },
    // The others: the siblings of the node and those of every row above
    // it, up to the tree's top, as the tree shows them.
    ignoreOthers: async (side, node) => {
      if (!canIgnore(side, node.id)) return;
      const row = await placed(node);
      const keep = new Set([row.id, ...row.path]);
      const tops = topIds(side);
      const others = new Map<string, PlacedEnd>();
      for (const [index, parentId] of row.path.entries()) {
        for (const sibling of await childrenOf(side, parentId)) {
          if (!keep.has(sibling.id)) {
            others.set(sibling.id, {
              ...sibling,
              path: row.path.slice(index),
            });
          }
        }
        if (tops.includes(parentId)) break;
      }
      await filterState.ignoreOthers(
        side,
        [row],
        [...others.values()],
        pathOfSide[side],
      );
    },
    editTree: (side) => {
      const shown =
        side === "selection" ||
        (side === "used_by"
          ? directions !== "outgoing"
          : directions !== "incoming");
      if (!shown || !editors) return undefined;
      return () => editors.get(side)?.();
    },
  };
}
