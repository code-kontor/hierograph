import { createContext } from "react";

import type { DependencyListEntry } from "./queries";

// The nodes the dependency list's selected line runs through (#106): the
// ends of its dependencies and every node above them. The dependency trees
// fade every other row, as for a pick. Page state, never in the URL.
export type ListHighlight = {
  ids: ReadonlySet<string>;
  set: (ids: ReadonlySet<string>) => void;
};

export const ListHighlightContext = createContext<ListHighlight | null>(null);

export const NO_HIGHLIGHT: ReadonlySet<string> = new Set();

// The nodes of the given dependencies: both ends and their paths.
export function highlightOf(
  dependencies: readonly DependencyListEntry[],
): ReadonlySet<string> {
  return new Set(
    dependencies.flatMap(({ source, target }) => [
      source.id,
      ...source.path,
      target.id,
      ...target.path,
    ]),
  );
}
