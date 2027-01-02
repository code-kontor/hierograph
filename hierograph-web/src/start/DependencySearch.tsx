import { useQuery, useQueryClient } from "@tanstack/react-query";
import { use } from "react";

import {
  type TreeSearchResult,
  type TreeSearchRow,
  useSearchTerm,
} from "@/design-system/graph/searchResult";
import { TreeSearch } from "@/design-system/graph/TreeSearch";
import type { GraphScope } from "@/frame/GraphScope";
import {
  type SearchState,
  TreeSearchesContext,
} from "@/hierarchy/treeSearches";

import { TREE_TITLES, type TreeSide } from "./dependencyFilters";
import { dependencySearchQueryOptions, type SearchedSets } from "./queries";
import { useSelfReferences } from "./selfReferences";

type DependencySearchProps = {
  scope: GraphScope;
  selectionIds: string[];
  side: TreeSide;
  sets: SearchedSets;
  state: SearchState;
  // Goes to a row of the result in the tree.
  onJump: (row: TreeSearchRow, result: TreeSearchResult) => Promise<void>;
};

// The search of a dependency tree (#104), as the tree is shown: under the
// kind filter, the ignored nodes and the directions. A node that takes no
// part in the dependencies isn't found here, but in the hierarchy, whose
// search is offered then.
export function DependencySearch({
  scope,
  selectionIds,
  side,
  sets,
  state,
  onJump,
}: DependencySearchProps) {
  const queryClient = useQueryClient();
  const searches = use(TreeSearchesContext);
  const self = useSelfReferences();
  const term = useSearchTerm(state.text);
  const options = (text: string) =>
    dependencySearchQueryOptions(
      scope,
      selectionIds,
      self,
      side === "selection" ? "OWN" : "OTHER",
      sets,
      text,
    );
  const query = useQuery(options(term));
  return (
    <TreeSearch
      tree={TREE_TITLES[side]}
      text={state.text}
      onText={state.setText}
      request={state.request}
      result={query.data}
      failed={query.isError}
      resolve={(typed) => queryClient.fetchQuery(options(typed))}
      onJump={onJump}
      onClose={state.close}
      elsewhere={
        searches
          ? {
              label: "Search the hierarchy",
              onSearch: searches.searchHierarchy,
            }
          : undefined
      }
    />
  );
}
