import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useGraphScope } from "@/frame/GraphScope";
import type { ArcPicking, SelectionArc } from "@/hierarchy/ArcSettings";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";

import {
  DIRECTION_PARAM,
  OPEN_PARAMS,
  PICK_PARAMS,
  useDependencyTreePicks,
  useDirection,
} from "./DependencyTrees";

// The trees an arc picks in: the other end's tree, by the arc's direction.
const OTHER_SIDE = { outgoing: "uses", incoming: "usedBy" } as const;

// A click on an arc in the hierarchy tree narrows the dependencies to it
// (#95), as picks do; the tree's selection stays. The arc's other end is
// picked in its tree: an outgoing arc's target under Uses, an incoming arc's
// source under Used by. Its end in the selection is picked in the Selection
// tree when it is a row below a selected one, so the list shows just the
// arc's dependency; on a selected row itself, the Selection tree's pick goes.
// With both directions shown, the other side's pick goes too, as with a pick
// in a tree; with the arc's direction hidden, both are shown. The trees open
// down to the picked nodes. A click on the arc that is picked drops its picks.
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
    return {
      key: OTHER_SIDE[arc.direction],
      other: outgoing ? arc.target : arc.source,
      // `undefined`: the arc ends on a selected row, the whole selection.
      part: selectedIds.includes(inner) ? undefined : inner,
    };
  };

  const isPicked = (arc: SelectionArc) => {
    const { key, other, part } = ends(arc);
    const shown = mode === "both" || mode === arc.direction;
    return shown && picks[key] === other && picks.part === part;
  };

  // The rows above a node, in its tree, to open; none without a graph.
  const pathTo = async (id: string): Promise<string[]> =>
    scope
      ? queryClient.fetchQuery(dependencyPickPathQueryOptions(scope, id))
      : [];

  const toggle = async (arc: SelectionArc) => {
    const { key, other, part } = ends(arc);
    if (isPicked(arc)) {
      await navigate({
        to: ".",
        search: (previous: Record<string, unknown>) => ({
          ...previous,
          [PICK_PARAMS[key]]: undefined,
          [PICK_PARAMS.part]: undefined,
        }),
        replace: true,
      } as never);
      return;
    }
    const [otherPath, partPath] = await Promise.all([
      pathTo(other),
      part === undefined ? Promise.resolve([]) : pathTo(part),
    ]);
    const both = mode !== arc.direction;
    const opposite = key === "uses" ? "usedBy" : "uses";
    await navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [PICK_PARAMS[key]]: other,
        [PICK_PARAMS.part]: part,
        [OPEN_PARAMS[key]]: opened(previous[OPEN_PARAMS[key]], otherPath),
        ...(part === undefined
          ? {}
          : {
              [OPEN_PARAMS.part]: opened(previous[OPEN_PARAMS.part], partPath),
            }),
        ...(both
          ? {
              [PICK_PARAMS[opposite]]: undefined,
              dependency_list_direction:
                arc.direction === "outgoing" ? "outgoing" : undefined,
            }
          : {}),
        ...(mode === "both" || mode === arc.direction
          ? {}
          : { [DIRECTION_PARAM]: "both" }),
      }),
      replace: true,
    } as never);
  };

  return { isPicked, toggle };
}

// A tree's open rows with the rows down to a pick added.
function opened(previous: unknown, path: string[]): string[] {
  const before = Array.isArray(previous) ? previous.map(String) : [];
  return [...new Set([...before, ...path])];
}
