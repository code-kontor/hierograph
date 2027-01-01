import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  type TreeSearchResult,
  type TreeSearchRow,
  useSearchTerm,
} from "@/design-system/graph/searchResult";
import { TreeSearch } from "@/design-system/graph/TreeSearch";
import type { GraphScope } from "@/frame/GraphScope";

import { hierarchySearchQueryOptions } from "./queries";

// The state of the hierarchy's search: the layout's, which opens it on the
// shortcut and keeps it while the tree is collapsed, or the tree's own. The
// text outlives the closing: the search opens again with it.
export type SearchState = {
  isOpen: boolean;
  // Counts the times it was asked for: each takes the focus to the field.
  request: number;
  text: string;
  open: () => void;
  close: () => void;
  setText: (text: string) => void;
};

export function useSearchState(): SearchState {
  const [isOpen, setOpen] = useState(false);
  const [request, setRequest] = useState(0);
  const [text, setText] = useState("");
  return {
    isOpen,
    request,
    text,
    open: () => {
      setOpen(true);
      setRequest((count) => count + 1);
    },
    close: () => setOpen(false),
    setText,
  };
}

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

// The search's shortcut as the platform writes it: ⌘K on a Mac, Ctrl+K off
// it.
export const SEARCH_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.userAgent)
  ? "⌘K"
  : "Ctrl+K";

// Whether a key opens the search: ⌘K or Ctrl+K, either on any platform.
export function isSearchShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  );
}
