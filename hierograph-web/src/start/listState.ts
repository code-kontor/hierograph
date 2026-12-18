import { useNavigate, useSearch } from "@tanstack/react-router";

import { VIEW_STATE } from "@/frame/history";

import {
  DEFAULT_SORT,
  type Expansion,
  type Grouping,
  GROUPINGS,
  type ListSort,
} from "./dependencyGroups";
import type { DependencyDirection } from "./queries";

// The dependency table's state in the URL (#106), per list (`incoming_list_`,
// `outgoing_list_`), so a reload or a copied link shows the same table:
// - `_grouping`: `package`, `none`, `source` (`module` without it);
// - `_sort`: `name_asc`, `name_desc`, `references_asc` (`references_desc`
//   without it);
// - `_expanded`: the levels open by default, `groups`, `rows` or both
//   (comma-separated; all closed without it), as Expand all and Collapse
//   all set them;
// - `_toggled_groups` (group keys: `m:<module>`, `p:<package>`,
//   `x:<external package>`, `s:<node id>`) and `_toggled_ids` (row ids): the
//   groups and rows opened or closed one by one against that default.
// The open groups and rows belong to one selection and go with it; the
// grouping and the sort stay.

export const LIST_PARAMS = {
  incoming: {
    grouping: "incoming_list_grouping",
    sort: "incoming_list_sort",
    expanded: "incoming_list_expanded",
    groups: "incoming_list_toggled_groups",
    rows: "incoming_list_toggled_ids",
  },
  outgoing: {
    grouping: "outgoing_list_grouping",
    sort: "outgoing_list_sort",
    expanded: "outgoing_list_expanded",
    groups: "outgoing_list_toggled_groups",
    rows: "outgoing_list_toggled_ids",
  },
} as const satisfies Record<DependencyDirection, Record<string, string>>;

// The params cleared with a new selection: the open groups and rows.
export const LIST_EXPANSION_PARAMS: readonly string[] = Object.values(
  LIST_PARAMS,
).flatMap((params) => [params.expanded, params.groups, params.rows]);

const SORTS = [
  "name_asc",
  "name_desc",
  "references_asc",
  "references_desc",
] as const;
type SortParam = (typeof SORTS)[number];

const LEVELS = ["groups", "rows"] as const;

type ListParam =
  (typeof LIST_PARAMS)[DependencyDirection][keyof (typeof LIST_PARAMS)[DependencyDirection]];

export type ListSearch = { [param in ListParam]?: string | string[] };

// A list param, from the URL (`"a,b"`), as an array, or a lone number (the
// default codec reads a numeric id as one): its non-blank entries, or
// `undefined`. The start vertical's own, as `parseKindList` is.
function parseIdList(value: unknown): string[] | undefined {
  const raw =
    typeof value === "string"
      ? value.split(",")
      : Array.isArray(value)
        ? value
        : value == null
          ? []
          : [value];
  const entries = raw
    .map((entry) => String(entry).trim())
    .filter((entry) => entry.length > 0);
  return entries.length > 0 ? entries : undefined;
}

// The value if it is one of `allowed`, otherwise `undefined`.
function parseEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | undefined {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

// A comma-separated list of names, `undefined` when empty.
function parseNames(value: unknown): string | undefined {
  const names = parseIdList(value);
  return names === undefined ? undefined : names.join(",");
}

// The params as the start route validates them: unknown values dropped.
export function parseListSearch(search: Record<string, unknown>): ListSearch {
  const result: ListSearch = {};
  for (const params of Object.values(LIST_PARAMS)) {
    const grouping = parseEnum(search[params.grouping], GROUPINGS);
    result[params.grouping] = grouping === "module" ? undefined : grouping;
    const sort = parseEnum(search[params.sort], SORTS);
    result[params.sort] = sort === "references_desc" ? undefined : sort;
    const levels = (parseIdList(search[params.expanded]) ?? []).filter(
      (level) => (LEVELS as readonly string[]).includes(level),
    );
    result[params.expanded] = levels.length > 0 ? levels.join(",") : undefined;
    result[params.groups] = parseNames(search[params.groups]);
    result[params.rows] = parseIdList(search[params.rows]);
  }
  return result;
}

function sortOf(value: unknown): ListSort {
  const sort = parseEnum(value, SORTS);
  if (sort === undefined) return DEFAULT_SORT;
  const [key, order] = sort.split("_") as ["name" | "references", string];
  return { key, descending: order === "desc" };
}

function sortParam(sort: ListSort): SortParam | undefined {
  const param = `${sort.key}_${sort.descending ? "desc" : "asc"}` as const;
  return param === "references_desc" ? undefined : param;
}

export type ListPreferences = { grouping: Grouping; sort: ListSort };

export type ListState = {
  preferences: ListPreferences;
  setPreferences: (preferences: ListPreferences) => Promise<void>;
  expansion: Expansion;
  setExpansion: (expansion: Expansion) => Promise<void>;
};

// The list's grouping, sort and open groups and rows, read from the URL and
// written into it: view state, which replaces the history entry.
export function useListState(direction: DependencyDirection): ListState {
  const search: Record<string, unknown> = useSearch({ strict: false });
  const navigate = useNavigate();
  const params = LIST_PARAMS[direction];
  const levels = new Set(parseIdList(search[params.expanded]) ?? []);
  const preferences: ListPreferences = {
    grouping: parseEnum(search[params.grouping], GROUPINGS) ?? "module",
    sort: sortOf(search[params.sort]),
  };
  const expansion: Expansion = {
    open: { groups: levels.has("groups"), rows: levels.has("rows") },
    groups: new Set(parseIdList(search[params.groups]) ?? []),
    rows: new Set(parseIdList(search[params.rows]) ?? []),
  };
  const write = async (values: Record<string, unknown>) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...values,
      }),
      ...VIEW_STATE,
    } as never);
  };
  return {
    preferences,
    setPreferences: (next) =>
      write({
        [params.grouping]:
          next.grouping === "module" ? undefined : next.grouping,
        [params.sort]: sortParam(next.sort),
      }),
    expansion,
    setExpansion: (next) => {
      const open = LEVELS.filter((level) => next.open[level]);
      return write({
        [params.expanded]: open.length > 0 ? open.join(",") : undefined,
        [params.groups]:
          next.groups.size > 0 ? [...next.groups].join(",") : undefined,
        [params.rows]: next.rows.size > 0 ? [...next.rows] : undefined,
      });
    },
  };
}
