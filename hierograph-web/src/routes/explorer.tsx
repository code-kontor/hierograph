import { createFileRoute, redirect } from "@tanstack/react-router";

import { EXPLORER_SCREEN_ENABLED, ExplorerPage } from "@/explorer/ExplorerPage";
import { parseIdList } from "@/routing/searchCodec";

// The hierarchy tree's params, shared with the other screens: its selection
// (`selected_ids`, one row or several, or `selected_cycle_ids`, a cycle's
// members), its open rows (`expanded_ids`) and whether it is collapsed to a
// rail (`hierarchy_collapsed`, on a wide screen). The placeholder panes have
// none yet.
type ExplorerSearch = {
  selected_ids?: string[];
  selected_cycle_ids?: string[];
  expanded_ids?: string[];
  hierarchy_collapsed?: boolean;
};

export const Route = createFileRoute("/explorer")({
  validateSearch: (search: Record<string, unknown>): ExplorerSearch => ({
    selected_ids: parseIdList(search.selected_ids),
    selected_cycle_ids: parseIdList(search.selected_cycle_ids),
    expanded_ids: parseIdList(search.expanded_ids),
    hierarchy_collapsed:
      search.hierarchy_collapsed === true ||
      search.hierarchy_collapsed === "true"
        ? true
        : undefined,
  }),
  // Switched off while it is built: the URL goes to the start screen,
  // keeping the hierarchy view.
  beforeLoad: () => {
    if (!EXPLORER_SCREEN_ENABLED) {
      throw redirect({
        to: "/",
        search: (previous: Record<string, unknown>) => ({
          view: previous.view,
        }),
      } as never);
    }
  },
  component: ExplorerPage,
});
