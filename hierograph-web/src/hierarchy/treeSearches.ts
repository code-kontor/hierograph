import { createContext, useState } from "react";

// The searches of a screen's trees (#104): their state, and their shortcut.

// Which tree's search is open on a screen, by the tree's name: one at a time,
// opening another closes it.
export type OpenSearch = {
  tree: string | null;
  // Counts the times one was asked for: each takes the focus to the field.
  request: number;
  open: (tree: string) => void;
  // Closes the tree's search, if it is the open one.
  close: (tree: string) => void;
};

export function useOpenSearch(): OpenSearch {
  const [state, setState] = useState<{ tree: string | null; request: number }>({
    tree: null,
    request: 0,
  });
  return {
    ...state,
    open: (tree) =>
      setState((previous) => ({ tree, request: previous.request + 1 })),
    close: (tree) =>
      setState((previous) =>
        previous.tree === tree ? { ...previous, tree: null } : previous,
      ),
  };
}

// What the hierarchy's layout gives the trees of the screen beside it: the
// open search they share, and the hierarchy's search for a text.
export type TreeSearches = {
  openSearch: OpenSearch;
  searchHierarchy: (text: string) => void;
};

export const TreeSearchesContext = createContext<TreeSearches | null>(null);

// The state of a tree's search. The hierarchy's is the layout's, which opens
// it on the shortcut and keeps it while the tree is collapsed, or the tree's
// own. The text outlives the closing: the search opens again with it.
export type SearchState = {
  isOpen: boolean;
  request: number;
  text: string;
  open: () => void;
  close: () => void;
  setText: (text: string) => void;
};

export function useSearchState(
  tree: string,
  openSearch: OpenSearch,
): SearchState {
  const [text, setText] = useState("");
  return {
    isOpen: openSearch.tree === tree,
    request: openSearch.request,
    text,
    open: () => openSearch.open(tree),
    close: () => openSearch.close(tree),
    setText,
  };
}

// The hierarchy tree among the screen's trees.
export const HIERARCHY_SEARCH = "hierarchy";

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
