import { useSearch } from "@tanstack/react-router";

import type { ArcFocus } from "./TreeArcs";

// The tree's selection in the URL: `selected_ids`, one row or a group taken
// together, or `selected_cycle_ids`, a cycle bar's members. Every screen with
// the tree has them, and they go with a switch between such screens.
export const SELECTION_PARAMS = ["selected_ids", "selected_cycle_ids"] as const;

// An id list param as strings: a lone numeric id may come in as a number,
// a list as an array.
export function idList(value: unknown): string[] {
  return (Array.isArray(value) ? value : value == null ? [] : [value]).map(
    String,
  );
}

// The selection as the tree's focus; `null` without.
export function selectedFocus(
  search: Record<string, unknown>,
): ArcFocus | null {
  const ids = idList(search.selected_ids);
  if (ids.length > 0) return { kind: "rows", ids };
  const members = idList(search.selected_cycle_ids);
  if (members.length > 0) return { kind: "cycle", members };
  return null;
}

// The tree's selection, from the URL.
export function useSelectedFocus(): ArcFocus | null {
  const search: Record<string, unknown> = useSearch({ strict: false });
  return selectedFocus(search);
}

// The selected rows in the URL (`selected_ids`): one, or a group taken
// together; `undefined` without (or with a cycle).
export function useSelectedIds(): string[] | undefined {
  const search: { selected_ids?: unknown } = useSearch({ strict: false });
  const ids = idList(search.selected_ids);
  return ids.length > 0 ? ids : undefined;
}
