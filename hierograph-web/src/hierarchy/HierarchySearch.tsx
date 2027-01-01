import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  type TreeSearchResult,
  type TreeSearchRow,
  useSearchTerm,
} from "@/design-system/graph/searchResult";
import { TreeSearch } from "@/design-system/graph/TreeSearch";
import type { GraphScope } from "@/frame/GraphScope";

import { hierarchySearchQueryOptions } from "./queries";
import type { SearchState } from "./treeSearches";

type HierarchySearchProps = {
  scope: GraphScope;
  state: SearchState;
  // Goes to a row of the result in the tree.
  onJump: (row: TreeSearchRow, result: TreeSearchResult) => Promise<void>;
};

// The search of the hierarchy tree, in its current view: the server finds
// the rows, also those the tree hasn't loaded.
export function HierarchySearch({
  scope,
  state,
  onJump,
}: HierarchySearchProps) {
  const queryClient = useQueryClient();
  const term = useSearchTerm(state.text);
  const query = useQuery(hierarchySearchQueryOptions(scope, term));
  return (
    <TreeSearch
      tree="the hierarchy"
      text={state.text}
      onText={state.setText}
      request={state.request}
      result={query.data}
      failed={query.isError}
      resolve={(typed) =>
        queryClient.fetchQuery(hierarchySearchQueryOptions(scope, typed))
      }
      onJump={onJump}
      onClose={state.close}
    />
  );
}
