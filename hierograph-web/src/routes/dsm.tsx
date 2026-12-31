import { createFileRoute } from "@tanstack/react-router";

import { DsmPage } from "@/dsm/DsmPage";
import { parseIdList, parseSingleId } from "@/routing/searchCodec";

// The matrix's own params: `expanded_ids`, the tree's open rows, and the
// selected cell, `from_id` (the depending row) and `to_id` (the row depended
// upon). Unknown ids are kept; the screen ignores them.
type DsmSearch = {
  expanded_ids?: string[];
  from_id?: string;
  to_id?: string;
};

export const Route = createFileRoute("/dsm")({
  validateSearch: (search: Record<string, unknown>): DsmSearch => ({
    expanded_ids: parseIdList(search.expanded_ids),
    from_id: parseSingleId(search.from_id),
    to_id: parseSingleId(search.to_id),
  }),
  component: DsmPage,
});
