import { useNavigate, useSearch } from "@tanstack/react-router";

import { historyStep } from "@/frame/history";
import { idList } from "@/hierarchy/selection";

// The nodes picked in the three trees (start route), each a set (#96): the
// nodes that use the selection (`used_by_pick_ids`), parts of the selection
// (`selection_pick_ids`), and the nodes the selection uses
// (`uses_pick_ids`). Empty: nothing picked in that tree.
export type DependencyTreePicks = {
  usedBy: string[];
  part: string[];
  uses: string[];
};

export const PICK_PARAMS = {
  usedBy: "used_by_pick_ids",
  part: "selection_pick_ids",
  uses: "uses_pick_ids",
} as const;

export type PickKey = keyof typeof PICK_PARAMS;

// The picks in the URL.
export function useDependencyTreePicks(): DependencyTreePicks {
  const search: Record<string, unknown> = useSearch({ strict: false });
  return {
    usedBy: idList(search[PICK_PARAMS.usedBy]),
    part: idList(search[PICK_PARAMS.part]),
    uses: idList(search[PICK_PARAMS.uses]),
  };
}

// Sets the picks of one or more trees at once (an empty list drops a tree's
// picks), as a click in a tree does: a navigation step, labelled `step`.
export function useSetPicks(): (
  changes: Partial<Record<PickKey, readonly string[]>>,
  step: string,
) => Promise<void> {
  const navigate = useNavigate();
  return async (changes, step) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...Object.fromEntries(
          Object.entries(changes).map(([key, ids]) => [
            PICK_PARAMS[key as PickKey],
            pickParam(ids),
          ]),
        ),
      }),
      ...historyStep(step),
    } as never);
  };
}

// The step back from the picks (Esc): drops the picks of all three trees and
// nothing else; `undefined` while no tree has any.
export function useDropAllPicks(): (() => Promise<void>) | undefined {
  const picks = useDependencyTreePicks();
  const navigate = useNavigate();
  const any =
    picks.usedBy.length > 0 || picks.part.length > 0 || picks.uses.length > 0;
  if (!any) return undefined;
  return async () => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...Object.fromEntries(
          Object.values(PICK_PARAMS).map((param) => [param, undefined]),
        ),
      }),
      ...historyStep("Drop all picks"),
    } as never);
  };
}

// A tree's picks as its URL param: none without.
export function pickParam(ids: readonly string[]): string[] | undefined {
  return ids.length > 0 ? [...ids] : undefined;
}

// A tree's picks after a click on `id`. A plain click picks it alone, or
// drops it if it is the only pick. With ⌘ or Ctrl (`add`) it joins the
// picks, or leaves them if it is one; joining, it replaces a pick above or
// below it in the tree, as the hierarchy tree's ⌘-click does (`pathOf`: a
// node's display ancestors).
export async function nextPicks(
  current: readonly string[],
  id: string,
  add: boolean,
  pathOf: (id: string) => Promise<readonly string[]>,
): Promise<string[]> {
  if (!add) return current.length === 1 && current[0] === id ? [] : [id];
  if (current.includes(id)) return current.filter((pick) => pick !== id);
  const above = new Set(await pathOf(id));
  const paths = await Promise.all(current.map((pick) => pathOf(pick)));
  const kept = current.filter(
    (pick, index) => !above.has(pick) && !paths[index].includes(id),
  );
  return [...kept, id];
}
