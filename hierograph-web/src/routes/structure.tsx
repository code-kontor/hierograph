import { createFileRoute, redirect } from "@tanstack/react-router";

import { parseIdList, parseSingleId } from "@/routing/searchCodec";
import {
  STRUCTURE_SCREEN_ENABLED,
  StructurePage,
} from "@/structure/StructurePage";

// The hierarchy tree's params: its selection, which the map follows
// (`selected_ids`, one node or several, or `selected_cycle_ids`, a cycle's
// members; shared with the start screen), and whether it is collapsed
// (`hierarchy_collapsed`, on a wide screen). The tree and the map open the
// same nodes (`expanded_ids`). The structure map's own params: `root_id`, the node
// whose structure it shows, or `root_cycle_ids`, a cycle shown alone;
// `expanded_ids`, the
// expanded containers;
// `selected_id`, the selected box; `selection_pinned`, whether it is pinned;
// `dependency_ids`, dependencies
// handed to the map as `<source id>-<target id>` (a source with several
// targets grouped as `<source>-<target>.<target>`), drawn and listed beside
// it; and `given_only`, drawing only those. Unknown ids are kept; the map
// ignores them, and lists the dependencies' unknown ids.
type StructureSearch = {
  root_id?: string;
  root_cycle_ids?: string[];
  selected_ids?: string[];
  selected_cycle_ids?: string[];
  hierarchy_collapsed?: boolean;
  expanded_ids?: string[];
  selected_id?: string;
  selection_pinned?: boolean;
  dependency_ids?: string[];
  given_only?: boolean;
};

export const Route = createFileRoute("/structure")({
  validateSearch: (search: Record<string, unknown>): StructureSearch => ({
    root_id: parseSingleId(search.root_id),
    root_cycle_ids: parseIdList(search.root_cycle_ids),
    selected_ids: parseIdList(search.selected_ids),
    selected_cycle_ids: parseIdList(search.selected_cycle_ids),
    hierarchy_collapsed:
      search.hierarchy_collapsed === true ||
      search.hierarchy_collapsed === "true"
        ? true
        : undefined,
    expanded_ids: parseIdList(search.expanded_ids),
    selected_id: parseSingleId(search.selected_id),
    selection_pinned:
      search.selection_pinned === true || search.selection_pinned === "true"
        ? true
        : undefined,
    dependency_ids: parseIdList(search.dependency_ids),
    given_only:
      search.given_only === true || search.given_only === "true"
        ? true
        : undefined,
  }),
  // Switched off for this release: the URL goes to the start screen, keeping
  // the hierarchy view.
  beforeLoad: () => {
    if (!STRUCTURE_SCREEN_ENABLED) {
      throw redirect({
        to: "/",
        search: (previous: Record<string, unknown>) => ({
          view: previous.view,
        }),
      } as never);
    }
  },
  component: StructurePage,
});
