import { treeNodeKind } from "@/design-system/graph/treeLabels";

// The dependency filters of the start page (dependency filters
// specification, revision 2): the kinds, and per tree the ignored nodes and
// the kept nodes below them (see `treeMarks.ts`). They constrain the
// dependency sets as the picks do; the server applies them, so trees, counts
// and list agree. All of it lives in the URL; a tree's edit mode and its
// search term are state of its column.

export type TreeSide = "used_by" | "selection" | "uses";

export const TREE_SIDES: readonly TreeSide[] = ["used_by", "selection", "uses"];

export type TreeMarks = {
  // [] when nothing is ignored.
  ignoredIds: string[];
  // Exceptions below ignored nodes.
  keptIds: string[];
};

export type DependencyFilters = {
  // `null`: every kind.
  kinds: string[] | null;
  trees: Record<TreeSide, TreeMarks>;
  // The Focus (#106): per tree the nodes it keeps, with the rows above
  // them; everything else of a focused tree is out. Apart from the marks:
  // it has its own badge, and its own URL params.
  focus: Record<TreeSide, string[]>;
  // The graph's root, which a focused tree ignores (the focused nodes kept
  // below it); `undefined` until known, the Focus not yet applied.
  root: string | undefined;
};

// The seven URL params.
export const KINDS_PARAM = "dependency_kinds";

export const IGNORED_PARAMS = {
  used_by: "used_by_ignored_ids",
  selection: "selection_ignored_ids",
  uses: "uses_ignored_ids",
} as const satisfies Record<TreeSide, string>;

export const KEPT_PARAMS = {
  used_by: "used_by_kept_ids",
  selection: "selection_kept_ids",
  uses: "uses_kept_ids",
} as const satisfies Record<TreeSide, string>;

export const FOCUS_PARAMS = {
  used_by: "used_by_focus_ids",
  selection: "selection_focus_ids",
  uses: "uses_focus_ids",
} as const satisfies Record<TreeSide, string>;

// The view while a Focus is on (`incoming`, `both`, `outgoing`, `auto`),
// over the page's own (`dependency_direction`), which stays as it is: the
// Focus sets it to its dependency's direction, a view chosen while it is on
// changes it, and it goes with the Focus, the page's view back.
export const FOCUS_DIRECTION_PARAM = "dependency_focus_direction";

export const FOCUS_DIRECTION_VALUES = [
  "incoming",
  "both",
  "outgoing",
  "auto",
] as const;

export const FILTER_PARAMS: readonly string[] = [
  KINDS_PARAM,
  ...Object.values(IGNORED_PARAMS),
  ...Object.values(KEPT_PARAMS),
  ...Object.values(FOCUS_PARAMS),
  FOCUS_DIRECTION_PARAM,
];

// What a new selection removes: the Selection tree's marks name content of
// the old selection, and the Focus is on dependencies of the old selection.
// The kinds and the other trees' marks stay.
export const SELECTION_FILTER_PARAMS: readonly string[] = [
  IGNORED_PARAMS.selection,
  KEPT_PARAMS.selection,
  ...Object.values(FOCUS_PARAMS),
  FOCUS_DIRECTION_PARAM,
];

// What survives choosing another hierarchy view: the kinds only.
export const VIEW_INDEPENDENT_FILTER_PARAMS: readonly string[] = [KINDS_PARAM];

export const TREE_TITLES: Record<TreeSide, string> = {
  used_by: "Used by",
  selection: "Selection",
  uses: "Uses",
};

// The longest search term of a tree in edit mode.
export const MAX_SEARCH_TEXT = 100;

// `dependency_kinds`, comma-separated; `undefined` without any.
export function parseKindList(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const kinds = splitKinds(value);
  return kinds.length > 0 ? kinds.join(",") : undefined;
}

export function splitKinds(value: string): string[] {
  return [
    ...new Set(
      value
        .split(",")
        .map((kind) => kind.trim())
        .filter((kind) => kind.length > 0),
    ),
  ];
}

function idList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(String)
    : value == null
      ? []
      : [String(value)];
}

// The filters of a search, as the URL has them (the kinds not yet checked
// against the graph's, the marks not yet in normal form).
export function filtersFromSearch(
  search: Record<string, unknown>,
): DependencyFilters {
  const kinds = search[KINDS_PARAM];
  const tree = (side: TreeSide): TreeMarks => ({
    ignoredIds: idList(search[IGNORED_PARAMS[side]]),
    keptIds: idList(search[KEPT_PARAMS[side]]),
  });
  const focus = (side: TreeSide) => idList(search[FOCUS_PARAMS[side]]);
  return {
    kinds: typeof kinds === "string" ? splitKinds(kinds) : null,
    trees: {
      used_by: tree("used_by"),
      selection: tree("selection"),
      uses: tree("uses"),
    },
    focus: {
      used_by: focus("used_by"),
      selection: focus("selection"),
      uses: focus("uses"),
    },
    root: undefined,
  };
}

// Whether the Focus narrows a tree; without `side`, any tree.
export function hasFocus(filters: DependencyFilters, side?: TreeSide): boolean {
  return side === undefined
    ? TREE_SIDES.some((tree) => filters.focus[tree].length > 0)
    : filters.focus[side].length > 0;
}

// Whether the Focus narrows a set: one of its two trees is focused.
export function focusesSet(
  filters: DependencyFilters,
  set: DependencySetName,
): boolean {
  const sides = setSides(set);
  return hasFocus(filters, sides.source) || hasFocus(filters, sides.target);
}

export function hasMarks(marks: TreeMarks): boolean {
  return marks.ignoredIds.length > 0 || marks.keptIds.length > 0;
}

// Whether any filter param is set, the Focus's too.
export function anyFilterActive(filters: DependencyFilters): boolean {
  return (
    filters.kinds !== null ||
    TREE_SIDES.some((side) => hasMarks(filters.trees[side])) ||
    hasFocus(filters)
  );
}

export type DependencySetName = "incoming" | "outgoing";

// The GraphQL `DependencyFilter` of one set.
export type ServerFilter = {
  kinds?: string[] | null;
  sourceText?: string | null;
  targetText?: string | null;
  ignoredSourceIds?: string[] | null;
  keptSourceIds?: string[] | null;
  ignoredTargetIds?: string[] | null;
  keptTargetIds?: string[] | null;
};

// The trees whose marks constrain a set: its source side and its target
// side.
export function setSides(set: DependencySetName): {
  source: TreeSide;
  target: TreeSide;
} {
  return set === "incoming"
    ? { source: "used_by", target: "selection" }
    : { source: "selection", target: "uses" };
}

// A filter that narrows a list: the kind filter, or a tree's ignored nodes.
export type ListFilter =
  { kind: "kinds" } | { kind: "ignored"; side: TreeSide };

// The filters that narrow a set's list, in the order the chip row lists
// them: the kinds, then the ignored nodes of the set's two trees (Used by,
// Selection, Uses). A tree counts with an ignored node; kept nodes alone
// narrow nothing. The other side's tree never counts.
export function listFilters(
  filters: DependencyFilters,
  set: DependencySetName,
): ListFilter[] {
  const sides = setSides(set);
  const ignored = [sides.source, sides.target]
    .filter((side) => filters.trees[side].ignoredIds.length > 0)
    .map((side): ListFilter => ({ kind: "ignored", side }));
  return [
    ...(filters.kinds === null ? [] : [{ kind: "kinds" as const }]),
    ...ignored,
  ];
}

// The URL change that clears `cleared`: the kind filter back to every kind,
// a tree's marks all gone, ignored and kept. Other filters stay.
export function clearedFilterParams(
  cleared: readonly ListFilter[],
): Record<string, undefined> {
  return Object.fromEntries(
    cleared.flatMap((filter) =>
      filter.kind === "kinds"
        ? [[KINDS_PARAM, undefined]]
        : [
            [IGNORED_PARAMS[filter.side], undefined],
            [KEPT_PARAMS[filter.side], undefined],
          ],
    ),
  );
}

// A tree in edit mode, for the requests that feed it: its own marks don't
// apply (an ignored row shows what ignoring it removes), its search term
// narrows it.
export type EditView = { side: TreeSide; term: string };

export type ServerFilterOptions = {
  // Only for the requests of the tree in edit mode.
  edit?: EditView;
  // `false` leaves the kind filter out (the kind counts, and the empty
  // state's count without it).
  withKinds?: boolean;
};

// The filter of one set; `null` when nothing constrains it, so the request is
// the one without filters. A text is set only for a tree in edit mode.
export function toServerFilter(
  filters: DependencyFilters,
  set: DependencySetName,
  options: ServerFilterOptions = {},
): ServerFilter | null {
  const { edit, withKinds = true } = options;
  const sides = setSides(set);
  const own = (side: TreeSide): TreeMarks =>
    edit?.side === side ? { ignoredIds: [], keptIds: [] } : filters.trees[side];
  // A focused tree ignores the root and keeps its focused nodes below it,
  // with the marks (a focused node that is ignored stays out). Edit mode
  // leaves the Focus on: it isn't the tree's marks.
  const marks = (side: TreeSide): TreeMarks => {
    const base = own(side);
    const root = filters.root;
    const focused = filters.focus[side];
    if (root === undefined || focused.length === 0) return base;
    return {
      ignoredIds: [...new Set([...base.ignoredIds, root])],
      keptIds: [
        ...new Set([
          ...base.keptIds,
          ...focused.filter((id) => !base.ignoredIds.includes(id)),
        ]),
      ],
    };
  };
  const term = (side: TreeSide) =>
    edit?.side === side ? edit.term.trim() : "";
  const source = marks(sides.source);
  const target = marks(sides.target);
  const filter: ServerFilter = {};
  if (withKinds && filters.kinds !== null) filter.kinds = filters.kinds;
  if (term(sides.source) !== "") filter.sourceText = term(sides.source);
  if (term(sides.target) !== "") filter.targetText = term(sides.target);
  // Kept ids only matter below ignored ones.
  if (source.ignoredIds.length > 0) {
    filter.ignoredSourceIds = source.ignoredIds;
    if (source.keptIds.length > 0) filter.keptSourceIds = source.keptIds;
  }
  if (target.ignoredIds.length > 0) {
    filter.ignoredTargetIds = target.ignoredIds;
    if (target.keptIds.length > 0) filter.keptTargetIds = target.keptIds;
  }
  return Object.keys(filter).length > 0 ? filter : null;
}

// A stable text of a filter, for query keys.
export function filterKey(filter: ServerFilter | null): string {
  return filter === null ? "" : JSON.stringify(filter);
}

// Whether a filter constrains the set of `set`: the kinds, or the marks of a
// tree on one of its sides.
export function constrainsSet(
  filters: DependencyFilters,
  set: DependencySetName,
): boolean {
  return toServerFilter(filters, set) !== null;
}

// A list row's kinds under the kind filter, and its references: the counts of
// those kinds.
export function rowKinds<T extends { kind: string; count: number }>(
  kinds: readonly T[],
  filter: readonly string[] | null,
): { shown: T[]; references: number } {
  const shown =
    filter === null
      ? [...kinds]
      : kinds.filter((kind) => filter.includes(kind.kind));
  return {
    shown,
    references: shown.reduce((sum, kind) => sum + kind.count, 0),
  };
}

// The node match of a tree's search (specification, §4.3): the term in the
// label, or for a package or a type in its qualified name; case-insensitive.
// A module's qualified name (its coordinate, version included) isn't matched.
export function nodeMatches(
  term: string,
  node: { type: string; text: string },
  label: string,
): boolean {
  const needle = term.trim().toLowerCase();
  if (needle === "") return false;
  if (label.toLowerCase().includes(needle)) return true;
  const kind = treeNodeKind(node.type, node.text);
  return (
    (kind === "package" || kind === "type") &&
    node.text.toLowerCase().includes(needle)
  );
}

// A label split at the first case-insensitive occurrence of the term, for
// marking it; `null` when it doesn't occur.
export function splitAtMatch(
  label: string,
  term: string,
): { before: string; match: string; after: string } | null {
  const needle = term.trim().toLowerCase();
  if (needle === "") return null;
  const at = label.toLowerCase().indexOf(needle);
  if (at < 0) return null;
  return {
    before: label.slice(0, at),
    match: label.slice(at, at + needle.length),
    after: label.slice(at + needle.length),
  };
}

// The most rows a tree opens on its own to show the matches of its search.
export const AUTO_EXPAND_BUDGET = 25;

// The tree an arc's end outside the selection lies in, by its direction.
const OTHER_TREE: Record<"incoming" | "outgoing", TreeSide> = {
  outgoing: "uses",
  incoming: "used_by",
};

// The tree an arc's end is ignored in (`Uses`), or `null`: the nearest of
// its row and the rows above it (`lineage`, innermost first) that the tree
// marks decides, ignored or kept.
export function ignoredIn(
  filters: DependencyFilters,
  direction: "incoming" | "outgoing",
  lineage: readonly string[],
): string | null {
  const side = OTHER_TREE[direction];
  const { ignoredIds, keptIds } = filters.trees[side];
  const marked = lineage.find(
    (id) => ignoredIds.includes(id) || keptIds.includes(id),
  );
  return marked !== undefined && ignoredIds.includes(marked)
    ? TREE_TITLES[side]
    : null;
}
