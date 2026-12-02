import { createFileRoute } from "@tanstack/react-router";

import { parseEnum, parseIdList, parseSingleId } from "@/routing/searchCodec";
import {
  DEPENDENCY_LIST_TABS,
  DIRECTION_MODES,
  parseKindList,
  StartPage,
} from "@/start/StartPage";

// The start screen's own params: the tree's, `expanded_ids`, its open rows,
// and the selection, one row or a group of rows taken together
// (`selected_ids`; a link's `selected_id`, one row, is read as it) or a
// cycle (`selected_cycle_ids`, its members); and the nodes
// picked in the dependency trees: one that uses the selection (`used_by_id`),
// a part of it (`selection_part_id`), one it uses (`uses_id`); and the open
// open rows of each dependency tree (`used_by_expanded_ids`,
// `selection_expanded_ids`, `uses_expanded_ids`), and which of the Selection
// tree's tops, all open without it, are closed (`selection_collapsed_ids`);
// and the open
// tab of the dependency list (`dependency_list`: `incoming`, `outgoing`), an
// unknown value dropped; which directions the dependencies show
// (`dependency_directions`: `incoming`, `both`, `outgoing`; chosen automatically without it); whether the hierarchy is collapsed to a rail
// (`hierarchy_collapsed`, on a wide screen); and the dependency filters: the
// kinds (`dependency_kinds`, comma-separated ids; every kind without it), and
// per tree the ignored nodes and the kept nodes below them
// (`used_by_ignored_ids`, `used_by_kept_ids`, `selection_ignored_ids`,
// `selection_kept_ids`, `uses_ignored_ids`, `uses_kept_ids`).
type StartSearch = {
  expanded_ids?: string[];
  selected_ids?: string[];
  selected_cycle_ids?: string[];
  used_by_id?: string;
  selection_part_id?: string;
  uses_id?: string;
  used_by_expanded_ids?: string[];
  selection_expanded_ids?: string[];
  uses_expanded_ids?: string[];
  selection_collapsed_ids?: string[];
  hierarchy_collapsed?: boolean;
  dependency_list?: (typeof DEPENDENCY_LIST_TABS)[number];
  dependency_directions?: (typeof DIRECTION_MODES)[number];
  dependency_kinds?: string;
  used_by_ignored_ids?: string[];
  used_by_kept_ids?: string[];
  selection_ignored_ids?: string[];
  selection_kept_ids?: string[];
  uses_ignored_ids?: string[];
  uses_kept_ids?: string[];
};

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): StartSearch => ({
    expanded_ids: parseIdList(search.expanded_ids),
    selected_ids:
      parseIdList(search.selected_ids) ?? parseIdList(search.selected_id),
    selected_cycle_ids: parseIdList(search.selected_cycle_ids),
    used_by_id: parseSingleId(search.used_by_id),
    selection_part_id: parseSingleId(search.selection_part_id),
    uses_id: parseSingleId(search.uses_id),
    used_by_expanded_ids: parseIdList(search.used_by_expanded_ids),
    selection_expanded_ids: parseIdList(search.selection_expanded_ids),
    uses_expanded_ids: parseIdList(search.uses_expanded_ids),
    selection_collapsed_ids: parseIdList(search.selection_collapsed_ids),
    hierarchy_collapsed:
      search.hierarchy_collapsed === true ||
      search.hierarchy_collapsed === "true"
        ? true
        : undefined,
    dependency_list: parseEnum(search.dependency_list, DEPENDENCY_LIST_TABS),
    dependency_directions: parseEnum(
      search.dependency_directions,
      DIRECTION_MODES,
    ),
    dependency_kinds: parseKindList(search.dependency_kinds),
    used_by_ignored_ids: parseIdList(search.used_by_ignored_ids),
    used_by_kept_ids: parseIdList(search.used_by_kept_ids),
    selection_ignored_ids: parseIdList(search.selection_ignored_ids),
    selection_kept_ids: parseIdList(search.selection_kept_ids),
    uses_ignored_ids: parseIdList(search.uses_ignored_ids),
    uses_kept_ids: parseIdList(search.uses_kept_ids),
  }),
  component: StartPage,
});
