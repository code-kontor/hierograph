import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useGraphScope } from "@/frame/GraphScope";
import { historyStep } from "@/frame/history";
import type { ArcPicking, SelectionArc } from "@/hierarchy/ArcSettings";
import { rowLabel } from "@/hierarchy/HierarchyTree";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";

import { DIRECTION_PARAM, OPEN_PARAMS, useDirection } from "./DependencyTrees";
import {
  nextPicks,
  PICK_PARAMS,
  pickParam,
  useDependencyTreePicks,
} from "./picks";

// The trees an arc picks in: the other end's tree, by the arc's direction.
const OTHER_SIDE = { outgoing: "uses", incoming: "usedBy" } as const;

// A click on an arc in the hierarchy tree narrows the dependencies to it
// (#95), as picks do; the tree's selection stays. The arc's other end is
// picked in its tree: an outgoing arc's target under Uses, an incoming arc's
// source under Used by. Its end in the selection is picked in the Selection
// tree when it is a row below a selected one; on a selected row itself the
// arc stands for the whole selection, so the Selection tree has no pick.
//
// A plain click shows the arc alone (with both directions shown, the other
// side's picks go), or, if it is shown alone, shows all again. ⌘ or Ctrl
// (#96) add the arc to what is shown, or take it out: its other end joins
// its tree's picks or leaves them. Adding never narrows what is shown: an
// arc from a selected row drops the Selection tree's picks, and a part
// joins them only if they narrow already. As picks narrow a tree at a time,
// the arcs shown are all those between the picked nodes, which may be more
// than the arcs clicked; an arc counts as picked when its dependency is
// shown. With the arc's direction hidden, both are shown. The trees open
// down to the picked nodes.
// The tree a pick lies in, for the history step.
const PICK_TREES = { usedBy: "Used by", uses: "Uses" } as const;

export function useArcPicking(): ArcPicking {
  const scope = useGraphScope();
  const selectedIds = useSelectedIds() ?? [];
  const picks = useDependencyTreePicks();
  const { mode } = useDirection(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const ends = (arc: SelectionArc) => {
    const outgoing = arc.direction === "outgoing";
    const inner = outgoing ? arc.source : arc.target;
    const key = OTHER_SIDE[arc.direction];
    return {
      key,
      opposite: key === "uses" ? ("usedBy" as const) : ("uses" as const),
      other: outgoing ? arc.target : arc.source,
      // `undefined`: the arc ends on a selected row, the whole selection.
      part: selectedIds.includes(inner) ? undefined : inner,
    };
  };

  const shown = (arc: SelectionArc) =>
    mode === "both" || mode === arc.direction;

  // The rows above each pick: a pick the hierarchy doesn't show (below a
  // closed row) counts for the row above it that it shows (WP5).
  const pickIds = [...new Set([...picks.usedBy, ...picks.uses, ...picks.part])];
  const pickPaths = useQueries({
    queries: scope
      ? pickIds.map((id) => dependencyPickPathQueryOptions(scope, id))
      : [],
  });
  const above = new Map(
    pickIds.map((id, index) => [id, pickPaths[index]?.data ?? []]),
  );
  // Whether `ids` pick the row: it, a row above it (`lineage`), or a node
  // below it.
  const covers = (
    ids: readonly string[],
    row: string,
    lineage: readonly string[] = [],
  ) =>
    ids.includes(row) ||
    ids.some((id) => lineage.includes(id) || above.get(id)?.includes(row));

  // Whether the arc's dependency is among those shown.
  const isPicked = (arc: SelectionArc) => {
    const { key, other, part } = ends(arc);
    return (
      shown(arc) &&
      covers(picks[key], other, arc.otherLineage) &&
      (picks.part.length === 0 ||
        (part !== undefined && covers(picks.part, part)))
    );
  };

  // Whether picks narrow its direction and leave the arc's dependency out:
  // a pick in its other end's tree that isn't that end, or Selection picks
  // that don't hold its part.
  const isMuted = (arc: SelectionArc) => {
    const { key, other, part } = ends(arc);
    if (!shown(arc)) return false;
    if (picks[key].length === 0 && picks.part.length === 0) return false;
    return !(
      (picks[key].length === 0 ||
        covers(picks[key], other, arc.otherLineage)) &&
      (picks.part.length === 0 ||
        (part !== undefined && covers(picks.part, part)))
    );
  };

  // Whether the arc is shown alone.
  const isAlone = (arc: SelectionArc) => {
    const { key, opposite, other, part } = ends(arc);
    return (
      shown(arc) &&
      picks[key].length === 1 &&
      picks[key][0] === other &&
      picks.part.join() === (part ?? "") &&
      (mode !== "both" || picks[opposite].length === 0)
    );
  };

  // The rows above a node, in its tree; none without a graph.
  const pathTo = async (id: string): Promise<string[]> =>
    scope
      ? queryClient.fetchQuery(dependencyPickPathQueryOptions(scope, id))
      : [];

  const toggle = async (arc: SelectionArc, add: boolean) => {
    const { key, opposite, other, part } = ends(arc);
    // Out again: plain on the arc shown alone, ⌘ on a picked one. Its part
    // goes with it; the Selection tree's picks all go once no picks are left
    // on either side.
    if (add ? isPicked(arc) : isAlone(arc)) {
      const rest = add ? picks[key].filter((id) => id !== other) : [];
      const parts =
        rest.length === 0 && (!add || picks[opposite].length === 0)
          ? []
          : picks.part.filter((id) => id !== part);
      await navigate({
        to: ".",
        resetScroll: false,
        search: (previous: Record<string, unknown>) => ({
          ...previous,
          [PICK_PARAMS[key]]: pickParam(rest),
          [PICK_PARAMS.part]: pickParam(parts),
        }),
        ...historyStep(`Unpick ${rowLabel(other)} in ${PICK_TREES[key]}`),
      } as never);
      return;
    }
    const sidePicks = add
      ? await nextPicks(picks[key], other, true, pathTo)
      : [other];
    const anyPicked =
      picks.usedBy.length > 0 || picks.uses.length > 0 || picks.part.length > 0;
    const partPicks =
      part === undefined
        ? []
        : !add
          ? [part]
          : anyPicked && picks.part.length === 0
            ? []
            : [...new Set([...picks.part, part])];
    const [otherPath, partPath] = await Promise.all([
      pathTo(other),
      part === undefined ? Promise.resolve([]) : pathTo(part),
    ]);
    const hidden = !shown(arc);
    const both = mode === "both" || hidden;
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [PICK_PARAMS[key]]: pickParam(sidePicks),
        [PICK_PARAMS.part]: pickParam(partPicks),
        [OPEN_PARAMS[key]]: opened(previous[OPEN_PARAMS[key]], otherPath),
        ...(part === undefined
          ? {}
          : {
              [OPEN_PARAMS.part]: opened(previous[OPEN_PARAMS.part], partPath),
            }),
        ...(both
          ? {
              ...(add ? {} : { [PICK_PARAMS[opposite]]: undefined }),
              dependency_list_direction:
                arc.direction === "outgoing" ? "outgoing" : undefined,
            }
          : {}),
        ...(hidden ? { [DIRECTION_PARAM]: "both" } : {}),
      }),
      ...historyStep(
        add
          ? `Add ${rowLabel(other)} to the picks in ${PICK_TREES[key]}`
          : `Pick ${rowLabel(other)} in ${PICK_TREES[key]}`,
      ),
    } as never);
  };

  return { isPicked, isMuted, isAlone, toggle };
}

// A tree's open rows with the rows down to a pick added.
function opened(previous: unknown, path: string[]): string[] {
  const before = Array.isArray(previous) ? previous.map(String) : [];
  return [...new Set([...before, ...path])];
}
