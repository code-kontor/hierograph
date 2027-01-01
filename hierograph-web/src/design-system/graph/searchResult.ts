import { useEffect, useState } from "react";

// The search of a tree (`TreeSearch`): its result, and moving through it.

// A row of the result: one that matches the term, or an ancestor of one.
export type TreeSearchRow = {
  id: string;
  // The row above it in the result; `null` for a top row.
  parentId: string | null;
  matches: boolean;
  type: string;
  // The qualified name (a module's coordinate), and the label the searched
  // tree draws the row with.
  text: string;
  label: string;
};

export type TreeSearchResult = {
  // The term that found it.
  term: string;
  // All matching rows of the tree, also those not in `rows`.
  total: number;
  // In the order of the tree, each after its parent.
  rows: TreeSearchRow[];
  // The hit to start from.
  bestId: string | null;
};

// The fewest characters a search starts with, and the most it takes.
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;

// How long a search waits after the last keystroke before it asks.
const SEARCH_DELAY_MS = 150;

// The term to ask for: the typed text, once the typing pauses.
export function useSearchTerm(text: string): string {
  const typed = text.trim();
  const [term, setTerm] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(typed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return term;
}

// How deep each row lies in the result (0 for a top row).
export function rowDepths(rows: readonly TreeSearchRow[]): Map<string, number> {
  const depths = new Map<string, number>();
  for (const row of rows) {
    const above = row.parentId === null ? -1 : depths.get(row.parentId);
    depths.set(row.id, (above ?? -1) + 1);
  }
  return depths;
}

// The rows above a row, outermost first.
export function rowsAbove(
  rows: readonly TreeSearchRow[],
  id: string,
): TreeSearchRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const path: TreeSearchRow[] = [];
  let parentId = byId.get(id)?.parentId ?? null;
  while (parentId !== null) {
    const parent = byId.get(parentId);
    if (!parent) break;
    path.unshift(parent);
    parentId = parent.parentId;
  }
  return path;
}

// The current hit: the one moved to, as long as it is in the result, else
// the best one.
export function currentHit(
  result: TreeSearchResult,
  movedTo: string | null,
): TreeSearchRow | undefined {
  const hits = result.rows.filter((row) => row.matches);
  return (
    hits.find((row) => row.id === movedTo) ??
    hits.find((row) => row.id === result.bestId) ??
    hits[0]
  );
}

// The hit `step` hits after the given one (before it for a negative step),
// past the ancestor rows, from the last on to the first.
export function nextHit(
  result: TreeSearchResult,
  from: string | undefined,
  step: 1 | -1,
): TreeSearchRow | undefined {
  const hits = result.rows.filter((row) => row.matches);
  const index = hits.findIndex((row) => row.id === from);
  return hits[(index + step + hits.length) % hits.length];
}

// The result with a module and its same-named package as the one row the
// trees draw them as: the module's, for the package's children too.
// `merged` maps a module's id to its package's. The total counts that row
// once.
export function mergeRows(
  result: TreeSearchResult,
  merged: ReadonlyMap<string, string>,
): TreeSearchResult {
  const moduleOf = new Map([...merged].map(([module, pkg]) => [pkg, module]));
  const packages = new Map(
    result.rows
      .filter((row) => moduleOf.has(row.id))
      .map((row) => [moduleOf.get(row.id), row]),
  );
  let twice = 0;
  const rows = result.rows
    .filter((row) => !moduleOf.has(row.id))
    .map((row) => {
      const pkg = packages.get(row.id);
      if (pkg?.matches && row.matches) twice += 1;
      return {
        ...row,
        matches: row.matches || pkg?.matches === true,
        parentId:
          row.parentId === null
            ? null
            : (moduleOf.get(row.parentId) ?? row.parentId),
      };
    });
  return {
    ...result,
    rows,
    total: result.total - twice,
    bestId:
      result.bestId === null
        ? null
        : (moduleOf.get(result.bestId) ?? result.bestId),
  };
}

// A part of a text, and whether the term occurs there.
export type MarkedPart = { text: string; marked: boolean };

// A text split at every case-insensitive occurrence of the term.
export function markedParts(text: string, term: string): MarkedPart[] {
  const needle = term.trim().toLowerCase();
  const parts: MarkedPart[] = [];
  const add = (from: number, to: number, marked: boolean) => {
    if (to > from) parts.push({ text: text.slice(from, to), marked });
  };
  let from = 0;
  if (needle !== "") {
    const haystack = text.toLowerCase();
    let at = haystack.indexOf(needle);
    while (at >= 0) {
      add(from, at, false);
      add(at, at + needle.length, true);
      from = at + needle.length;
      at = haystack.indexOf(needle, from);
    }
  }
  add(from, text.length, false);
  return parts;
}

// How many characters stay visible on each side of the match when a label is
// shortened.
const MATCH_CONTEXT = 3;

// A text cut in three, to be shortened without losing its first match: the
// match with a few characters around it, and what gives way before and after
// it. A rest that is no longer than its ellipsis isn't worth cutting.
export function aroundMatch(
  text: string,
  term: string,
): { before: string; match: string; after: string } {
  const needle = term.trim();
  const at =
    needle === "" ? -1 : text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return { before: "", match: "", after: text };
  const start = at - MATCH_CONTEXT;
  const end = at + needle.length + MATCH_CONTEXT;
  const from = start > 1 ? start : 0;
  const to = end < text.length - 1 ? end : text.length;
  return {
    before: text.slice(0, from),
    match: text.slice(from, to),
    after: text.slice(to),
  };
}
