import { createFileRoute } from "@tanstack/react-router";

import { parseEnum, parseIdList, parseSingleId } from "@/routing/searchCodec";
import {
  DEPENDENCY_LIST_TABS,
  DIRECTION_MODES,
  parseKindList,
  SOURCE_REFERENCES,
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
// separated kind names such as `calls`; every kind without it); the nodes
// picked in each tree, narrowing the list to them (#96): nodes that use the
// selection (`used_by_pick_ids`), parts of the selection
// (`selection_pick_ids`), nodes the selection uses (`uses_pick_ids`; a link's
// `used_by_pick_id`, `selection_pick_id` or `uses_pick_id`, one node, is read
// as them); the open rows of each tree
// (`used_by_expanded_ids`, `selection_expanded_ids`, `uses_expanded_ids`),
// and which of the Selection tree's tops, all open without it, are closed
// (`selection_collapsed_ids`); per tree the ignored nodes and the kept nodes
// below them (`used_by_ignored_ids`, `used_by_kept_ids`,
// `selection_ignored_ids`, `selection_kept_ids`, `uses_ignored_ids`,
// `uses_kept_ids`); and the direction of the dependency list while both show
// (`dependency_list_direction`: `incoming`, `outgoing`; an unknown value
// dropped).
//
// The source of a type, read-only, over the dependency trees (#87): the type
// (`source_id`), the target of the dependency it was opened for, whose
// references are marked (`source_target_id`), and `source_references=all` to
// mark all of the file's.
//
// A contract with the agent, which builds links with them and reads the ones
// the user pastes (#78): `view`, `selected_ids`, `selected_cycle_ids`, the
// three picks (and their singular names), `dependency_direction` and
// `dependency_kinds`. Renaming one
// breaks the links agents handed out. The others are the UI's own state.
type StartSearch = {
  expanded_ids?: string[];
  selected_ids?: string[];
  selected_cycle_ids?: string[];
  used_by_pick_ids?: string[];
  selection_pick_ids?: string[];
  uses_pick_ids?: string[];
  used_by_expanded_ids?: string[];
  selection_expanded_ids?: string[];
  uses_expanded_ids?: string[];
  selection_collapsed_ids?: string[];
  hierarchy_collapsed?: boolean;
  dependency_list_direction?: (typeof DEPENDENCY_LIST_TABS)[number];
  dependency_direction?: (typeof DIRECTION_MODES)[number];
  dependency_kinds?: string;
  used_by_ignored_ids?: string[];
  used_by_kept_ids?: string[];
  selection_ignored_ids?: string[];
  selection_kept_ids?: string[];
  uses_ignored_ids?: string[];
  uses_kept_ids?: string[];
  source_id?: string;
  source_target_id?: string;
  source_references?: (typeof SOURCE_REFERENCES)[number];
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
    selection_collapsed_ids: parseIdList(search.selection_collapsed_ids),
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
    used_by_ignored_ids: parseIdList(search.used_by_ignored_ids),
    used_by_kept_ids: parseIdList(search.used_by_kept_ids),
    selection_ignored_ids: parseIdList(search.selection_ignored_ids),
    selection_kept_ids: parseIdList(search.selection_kept_ids),
    uses_ignored_ids: parseIdList(search.uses_ignored_ids),
    uses_kept_ids: parseIdList(search.uses_kept_ids),
    source_id: parseSingleId(search.source_id),
    source_target_id: parseSingleId(search.source_target_id),
    source_references: parseEnum(search.source_references, SOURCE_REFERENCES),
  }),
  component: StartPage,
});
