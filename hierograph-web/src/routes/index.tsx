import { createFileRoute } from "@tanstack/react-router";

import { parseEnum, parseIdList } from "@/routing/searchCodec";
import {
  DEPENDENCY_LIST_TABS,
  DIRECTION_MODES,
  FOCUS_DIRECTION_VALUES,
  type ListSearch,
  parseKindList,
  parseListSearch,
  parseSelfReferences,
  StartPage,
} from "@/start/StartPage";

// The start screen's own params. Names: a part of the screen is a prefix
// (`hierarchy_`, the three trees `used_by_`, `selection_`, `uses_`, and
// `dependency_` for the pane as a whole); `_id` ends a single node id, `_ids`
// a comma-separated list; a param holding one value is singular.
//
// The hierarchy tree, shared with the other screens: the selection, one row
// or a group of rows taken together (`selected_ids`; a link's `selected_id`,
// one row, is read as it) or a cycle (`selected_cycle_ids`, its members); its
// open rows (`expanded_ids`); and whether it is collapsed to a rail
// (`hierarchy_collapsed`, on a wide screen).
//
// The dependencies of the selection: which directions they show
// (`dependency_direction`: `incoming`, `both`, `outgoing`; chosen
// automatically without it); the kinds shown (`dependency_kinds`, comma-
// separated kind names such as `calls`; every kind without it); the
// selection's self-references (`dependency_self_references`: `include`,
// `only`; left out without it); the nodes
// picked in each tree, narrowing the list to them (#96): nodes that use the
// selection (`used_by_pick_ids`), parts of the selection
// (`selection_pick_ids`), nodes the selection uses (`uses_pick_ids`; a link's
// `used_by_pick_id`, `selection_pick_id` or `uses_pick_id`, one node, is read
// as them); the open rows of each tree
// (`used_by_expanded_ids`, `selection_expanded_ids`, `uses_expanded_ids`;
// the Selection tree's open tops among its rows); per tree the ignored nodes and the kept nodes
// below them (`used_by_ignored_ids`, `used_by_kept_ids`,
// `selection_ignored_ids`, `selection_kept_ids`, `uses_ignored_ids`,
// `uses_kept_ids`); the Focus, per tree the nodes it keeps
// (`used_by_focus_ids`, `selection_focus_ids`, `uses_focus_ids`) and its view
// over the page's (`dependency_focus_direction`, with `auto`); the direction of the dependency list while both show
// (`dependency_list_direction`: `incoming`, `outgoing`; an unknown value
// dropped); and per list the table's grouping, sort and open groups and rows
// (`incoming_list_…`, `outgoing_list_…`, see `start/listState.ts`).
//
// A contract with the agent, which builds links with them and reads the ones
// the user pastes (#78): `view`, `selected_ids`, `selected_cycle_ids`, the
// three picks (and their singular names), `dependency_direction` and
// `dependency_kinds`. Renaming one
// breaks the links agents handed out. The others are the UI's own state.
type StartSearch = ListSearch & {
  expanded_ids?: string[];
  selected_ids?: string[];
  selected_cycle_ids?: string[];
  used_by_pick_ids?: string[];
  selection_pick_ids?: string[];
  uses_pick_ids?: string[];
  used_by_expanded_ids?: string[];
  selection_expanded_ids?: string[];
  uses_expanded_ids?: string[];
  hierarchy_collapsed?: boolean;
  dependency_list_direction?: (typeof DEPENDENCY_LIST_TABS)[number];
  dependency_direction?: (typeof DIRECTION_MODES)[number];
  dependency_kinds?: string;
  dependency_self_references?: "include" | "only";
  used_by_ignored_ids?: string[];
  used_by_kept_ids?: string[];
  selection_ignored_ids?: string[];
  selection_kept_ids?: string[];
  uses_ignored_ids?: string[];
  uses_kept_ids?: string[];
  used_by_focus_ids?: string[];
  selection_focus_ids?: string[];
  uses_focus_ids?: string[];
  dependency_focus_direction?: (typeof FOCUS_DIRECTION_VALUES)[number];
};

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): StartSearch => ({
    expanded_ids: parseIdList(search.expanded_ids),
    selected_ids:
      parseIdList(search.selected_ids) ?? parseIdList(search.selected_id),
    selected_cycle_ids: parseIdList(search.selected_cycle_ids),
    used_by_pick_ids:
      parseIdList(search.used_by_pick_ids) ??
      parseIdList(search.used_by_pick_id),
    selection_pick_ids:
      parseIdList(search.selection_pick_ids) ??
      parseIdList(search.selection_pick_id),
    uses_pick_ids:
      parseIdList(search.uses_pick_ids) ?? parseIdList(search.uses_pick_id),
    used_by_expanded_ids: parseIdList(search.used_by_expanded_ids),
    selection_expanded_ids: parseIdList(search.selection_expanded_ids),
    uses_expanded_ids: parseIdList(search.uses_expanded_ids),
    hierarchy_collapsed:
      search.hierarchy_collapsed === true ||
      search.hierarchy_collapsed === "true"
        ? true
        : undefined,
    dependency_list_direction: parseEnum(
      search.dependency_list_direction,
      DEPENDENCY_LIST_TABS,
    ),
    dependency_direction: parseEnum(
      search.dependency_direction,
      DIRECTION_MODES,
    ),
    dependency_kinds: parseKindList(search.dependency_kinds),
    dependency_self_references: parseSelfReferences(
      search.dependency_self_references,
    ),
    used_by_ignored_ids: parseIdList(search.used_by_ignored_ids),
    used_by_kept_ids: parseIdList(search.used_by_kept_ids),
    selection_ignored_ids: parseIdList(search.selection_ignored_ids),
    selection_kept_ids: parseIdList(search.selection_kept_ids),
    uses_ignored_ids: parseIdList(search.uses_ignored_ids),
    uses_kept_ids: parseIdList(search.uses_kept_ids),
    used_by_focus_ids: parseIdList(search.used_by_focus_ids),
    selection_focus_ids: parseIdList(search.selection_focus_ids),
    uses_focus_ids: parseIdList(search.uses_focus_ids),
    dependency_focus_direction: parseEnum(
      search.dependency_focus_direction,
      FOCUS_DIRECTION_VALUES,
    ),
    ...parseListSearch(search),
  }),
  component: StartPage,
});
