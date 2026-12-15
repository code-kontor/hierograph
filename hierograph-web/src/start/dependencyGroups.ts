// The dependency list as a grouped table (#106): one row per type on the
// other side of the selection (the counterpart: the target of an outgoing
// dependency, the source of an incoming one), its references summed over the
// dependencies it stands for, its kinds in full; the rows in groups by
// module, by package, by the type on the selection's side, or none. Pure
// functions, the component draws them.

import { rowKinds } from "./dependencyFilters";
import {
  KIND_GROUP_IDS,
  type KindGroupId,
  kindGroupOf,
  kindLabel,
  orderedKinds,
} from "./dependencyKinds";
import type {
  DependencyDirection,
  DependencyEnd,
  DependencyListEnd,
  DependencyListEntry,
} from "./queries";

export type KindCount = { kind: string; count: number };

// One dependency of a row: the type on the selection's side (the near type).
export type NearType = {
  dependency: DependencyListEntry;
  node: DependencyListEnd;
  weight: number;
  kinds: KindCount[];
};

export type CounterpartRow = {
  // The counterpart's node id.
  id: string;
  node: DependencyListEnd;
  // The type's name without its package, a nested type after its enclosing
  // one (`Outer.Inner`).
  name: string;
  external: boolean;
  // What line 1 adds after the name, by the grouping (`""`: nothing).
  context: string;
  weight: number;
  // Summed per kind, the most frequent first; ties in the kind filter's
  // order.
  kinds: KindCount[];
  groups: Record<KindGroupId, number>;
  // At least one, the heaviest first.
  nearTypes: NearType[];
  // Whether it opens to its near types: not with one that isn't dominant
  // (delta 1, D4), which line 1 names instead (`single`), and never in mode
  // Source, where a row is one dependency.
  expandable: boolean;
  single: DependencyListEnd | undefined;
};

export type ListGroup = {
  key: string;
  label: string;
  external: boolean;
  weight: number;
  // The dependencies (pairs of types) in the group: what its rows stand
  // for, a row as many as its near types.
  dependencies: number;
  rows: CounterpartRow[];
  // The node type its icon shows, as the trees': a module, a view group, a
  // package, in mode Source the near type's (`""` for the one group of no
  // grouping).
  nodeType: string;
  // In mode Source the type on the selection's side the group is for.
  near: DependencyListEnd | undefined;
  // The module, view group or package the group is, to select or ignore it
  // (`undefined` for the group of no grouping and in mode Source).
  node: DependencyEnd | undefined;
  // A module group's place in the dependency trees (`undefined` for any
  // other group): the groups keep it, whatever the sort.
  rank: number | undefined;
};

export const GROUPINGS = ["module", "package", "none", "source"] as const;
export type Grouping = (typeof GROUPINGS)[number];

// The menu's names; mode Source is named for the selection's side of the
// list (delta 1, D8): the sources of an outgoing list, the targets of an
// incoming one.
export function groupingLabel(
  grouping: Grouping,
  direction: DependencyDirection,
): string {
  switch (grouping) {
    case "module":
      return "Module";
    case "package":
      return "Package";
    case "none":
      return "None";
    case "source":
      return direction === "outgoing" ? "Source" : "Target";
  }
}

export type SortKey = "name" | "references";
export type ListSort = { key: SortKey; descending: boolean };

// The heaviest first.
export const DEFAULT_SORT: ListSort = { key: "references", descending: true };

export type DependencyTable = {
  // In mode None one group, keyed `""`, without a header.
  groups: ListGroup[];
  // Whether the groups have headers: not in mode None.
  headers: boolean;
  // The bar's scale: the largest row weight of the list.
  maxWeight: number;
  // The kind groups that occur in the list, in the filter's order.
  kindGroups: KindGroupId[];
};

const EXTERNAL = "External Types";

// The ends of a dependency as the list's direction sees them.
function ends(dependency: DependencyListEntry, direction: DependencyDirection) {
  return direction === "outgoing"
    ? { near: dependency.source, far: dependency.target }
    : { near: dependency.target, far: dependency.source };
}

// A type's name without its package: `a.b.Outer$Inner` → `Outer.Inner`.
export function typeName(end: DependencyListEnd): string {
  const prefix = end.package === "" ? "" : `${end.package}.`;
  const rest = end.text.startsWith(prefix)
    ? end.text.slice(prefix.length)
    : end.text.slice(end.text.lastIndexOf(".") + 1);
  return rest.replaceAll("$", ".");
}

// A module by its artifact id (`io.hierograph:server:0.4.0:test` →
// `server (test)`), as the trees name it; a view group by its name.
export type NameOfModule = (key: string) => string;

// The module or view group a type is in, as line 1 and the module groups
// name it; `undefined` for an external type.
function containerOf(
  end: DependencyListEnd,
  moduleName: NameOfModule,
): string | undefined {
  if (end.module === EXTERNAL) return undefined;
  if (end.module !== undefined) return moduleName(end.module);
  if (end.group !== undefined)
    return end.group.slice(end.group.indexOf(":") + 1);
  return undefined;
}

export function isExternal(end: DependencyListEnd): boolean {
  return end.module === EXTERNAL;
}

// Steps 1 to 4 (spec §3.4): the rows, one per counterpart type, under the
// kind filter (`null`: none), in no particular order.
export function aggregate(
  dependencies: readonly DependencyListEntry[],
  direction: DependencyDirection,
  kindFilter: readonly string[] | null,
): CounterpartRow[] {
  const byId = new Map<string, { far: DependencyListEnd; near: NearType[] }>();
  for (const dependency of dependencies) {
    const { near, far } = ends(dependency, direction);
    const { shown, references } = rowKinds(dependency.kinds, kindFilter);
    const entry = byId.get(far.id) ?? { far, near: [] };
    entry.near.push({
      dependency,
      node: near,
      weight: references,
      kinds: shown.map(({ kind, count }) => ({ kind, count })),
    });
    byId.set(far.id, entry);
  }
  const allKinds = new Set(
    dependencies.flatMap((dependency) => dependency.kinds.map((k) => k.kind)),
  );
  const order = orderedKinds([...allKinds]);
  const rank = (kind: string) => order.indexOf(kind);
  // A near type that is the near side of more than half of the list's
  // dependencies (delta 1, D4): naming it on its rows would repeat it down
  // the list.
  const nearCounts = new Map<string, number>();
  for (const dependency of dependencies) {
    const { near } = ends(dependency, direction);
    nearCounts.set(near.id, (nearCounts.get(near.id) ?? 0) + 1);
  }
  const dominant = (id: string) =>
    (nearCounts.get(id) ?? 0) * 2 > dependencies.length;
  return [...byId.entries()].map(([id, { far, near }]) => {
    const counts = new Map<string, number>();
    for (const type of near)
      for (const { kind, count } of type.kinds)
        counts.set(kind, (counts.get(kind) ?? 0) + count);
    const kinds = [...counts.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count || rank(a.kind) - rank(b.kind));
    const single =
      near.length === 1 && !dominant(near[0].node.id)
        ? near[0].node
        : undefined;
    return {
      id,
      node: far,
      name: typeName(far),
      external: isExternal(far),
      context: "",
      weight: near.reduce((sum, type) => sum + type.weight, 0),
      kinds,
      groups: kindGroupCounts(kinds),
      nearTypes: [...near].sort(
        (a, b) => b.weight - a.weight || a.node.text.localeCompare(b.node.text),
      ),
      expandable: single === undefined,
      single,
    };
  });
}

// The references per kind group.
function kindGroupCounts(
  kinds: readonly KindCount[],
): Record<KindGroupId, number> {
  const groups = Object.fromEntries(
    KIND_GROUP_IDS.map((group) => [group, 0]),
  ) as Record<KindGroupId, number>;
  for (const { kind, count } of kinds) groups[kindGroupOf(kind)] += count;
  return groups;
}

// Mode Source (delta 1, D8): a row per dependency, not merged, not
// expandable.
function splitRows(rows: readonly CounterpartRow[]): CounterpartRow[] {
  return rows.flatMap((row) =>
    row.nearTypes.map((near) => ({
      ...row,
      id: near.dependency.id,
      weight: near.weight,
      kinds: near.kinds,
      groups: kindGroupCounts(near.kinds),
      nearTypes: [near],
      expandable: false,
      single: undefined,
    })),
  );
}

function byName(a: string, b: string): number {
  return a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b);
}

function compareRows(sort: ListSort) {
  return (a: CounterpartRow, b: CounterpartRow) => {
    const names = byName(a.name, b.name) || byName(a.node.text, b.node.text);
    if (sort.key === "name") return sort.descending ? -names : names;
    const weights = sort.descending ? b.weight - a.weight : a.weight - b.weight;
    return weights || names;
  };
}

function compareGroups(sort: ListSort) {
  return (a: ListGroup, b: ListGroup) => {
    // Internal groups first, external after them.
    if (a.external !== b.external) return a.external ? 1 : -1;
    // Modules in the order the dependency trees list them.
    if (a.rank !== undefined && b.rank !== undefined && a.rank !== b.rank)
      return a.rank - b.rank;
    const labels = byName(a.label, b.label);
    if (sort.key === "name") return sort.descending ? -labels : labels;
    const weights = sort.descending ? b.weight - a.weight : a.weight - b.weight;
    return weights || labels;
  };
}

// What a row's line 1 adds in mode Module: its package, unless the group
// says it; the remainder with a leading dot when it starts with the group's
// name.
function packageContext(pkg: string, label: string): string {
  if (pkg === label) return "";
  if (pkg.startsWith(`${label}.`)) return pkg.slice(label.length);
  return pkg;
}

// A group's node, from an end's ancestor; none without its id.
function nodeOf(
  id: string | undefined,
  text: string | undefined,
  type: string,
): DependencyEnd | undefined {
  return id === undefined || text === undefined
    ? undefined
    : { id, text, type };
}

// Step 5 (spec §3.4, §6.1, §6.2): the rows in groups, sorted; the module
// groups in the order of `tops`, the root's children as the dependency trees
// list them (a module, or the view group a module is under).
export function groupRows(
  rows: readonly CounterpartRow[],
  grouping: Grouping,
  sort: ListSort,
  moduleName: NameOfModule,
  tops: readonly string[] = [],
): ListGroup[] {
  const groups = new Map<string, ListGroup>();
  const rankOf = (top: string | undefined) => {
    const index = top === undefined ? -1 : tops.indexOf(top);
    return index < 0 ? tops.length : index;
  };
  const add = (
    key: string,
    label: string,
    external: boolean,
    nodeType: string,
    node: DependencyEnd | undefined,
    rank?: number,
    near?: DependencyListEnd,
  ) => {
    const existing = groups.get(key);
    if (existing) return existing;
    const group: ListGroup = {
      key,
      label,
      external,
      weight: 0,
      dependencies: 0,
      rows: [],
      nodeType,
      near,
      node,
      rank,
    };
    groups.set(key, group);
    return group;
  };
  for (const row of rows) {
    const pkg = row.node.package;
    const container = containerOf(row.node, moduleName);
    let group: ListGroup;
    let context = "";
    // Without a module group: the module and the package.
    const full = row.external
      ? pkg
      : [container, pkg].filter((part) => part).join(" › ");
    if (grouping === "none") {
      group = add("", "", false, "", undefined);
      context = full;
    } else if (grouping === "source") {
      const near = row.nearTypes[0].node;
      group = add(
        `s:${near.id}`,
        typeName(near),
        false,
        near.type,
        undefined,
        undefined,
        near,
      );
      context = full;
    } else if (grouping === "package" || row.external || !container) {
      group = add(
        `${row.external ? "x" : "p"}:${pkg}`,
        pkg,
        row.external,
        "java.package",
        nodeOf(row.node.packageId, pkg, "java.package"),
      );
    } else {
      group = add(
        `m:${container}`,
        container,
        false,
        row.node.module === undefined ? "view.group" : "java.module",
        row.node.module === undefined
          ? nodeOf(row.node.groupId, row.node.group, "view.group")
          : nodeOf(row.node.moduleId, row.node.module, "java.module"),
        rankOf(row.node.top),
      );
      context = packageContext(pkg, container);
    }
    group.rows.push({ ...row, context });
    group.weight += row.weight;
    group.dependencies += row.nearTypes.length;
  }
  const sorted = [...groups.values()];
  for (const group of sorted) group.rows.sort(compareRows(sort));
  return sorted.sort(compareGroups(sort));
}

// The whole table (spec §3.4).
export function dependencyTable(
  dependencies: readonly DependencyListEntry[],
  direction: DependencyDirection,
  kindFilter: readonly string[] | null,
  grouping: Grouping,
  sort: ListSort,
  moduleName: NameOfModule,
  tops: readonly string[] = [],
): DependencyTable {
  const merged = aggregate(dependencies, direction, kindFilter);
  const rows = grouping === "source" ? splitRows(merged) : merged;
  const groups = groupRows(rows, grouping, sort, moduleName, tops);
  return {
    groups,
    headers: grouping !== "none",
    maxWeight: rows.reduce((max, row) => Math.max(max, row.weight), 0),
    kindGroups: KIND_GROUP_IDS.filter((id) =>
      rows.some((row) => row.groups[id] > 0),
    ),
  };
}

// The kinds as a line: `calls 12 · parameter type 10`.
export function kindLine(kinds: readonly KindCount[], separator = " · ") {
  return kinds
    .map(({ kind, count }) => `${kindLabel(kind)} ${count}`)
    .join(separator);
}

export const BAR_WIDTH = 120;

export type BarSegment = {
  group: KindGroupId;
  count: number;
  width: number;
};

// A row's bar (spec §7): `max(4, round(weight / maxWeight * 120))` px wide,
// one segment per kind group with references, in the filter's order, each
// in proportion and at least 3 px, a 1 px gap between them.
export function barSegments(
  groups: Record<KindGroupId, number>,
  weight: number,
  maxWeight: number,
): BarSegment[] {
  if (weight <= 0 || maxWeight <= 0) return [];
  const width = Math.max(4, Math.round((weight / maxWeight) * BAR_WIDTH));
  const present = KIND_GROUP_IDS.filter((id) => groups[id] > 0);
  const room = width - (present.length - 1);
  const total = present.reduce((sum, id) => sum + groups[id], 0);
  const segments = present.map((group) => ({
    group,
    count: groups[group],
    width: Math.max(3, Math.round((groups[group] / total) * room)),
  }));
  // The rounding and the minimum go out of the largest segment, so the bar
  // keeps its width.
  const excess = segments.reduce((sum, s) => sum + s.width, 0) - room;
  const largest = segments.reduce(
    (best, segment) => (segment.width > best.width ? segment : best),
    segments[0],
  );
  largest.width = Math.max(3, largest.width - excess);
  return segments;
}

// Which groups and rows of the table are open: by default each part all
// closed or all open (the header's Collapse all, Expand all), but for the
// ones toggled since. A new table starts closed.
export type Expansion = {
  // Each part's default: open or not.
  open: { groups: boolean; rows: boolean };
  // Group keys and row ids toggled against it.
  groups: ReadonlySet<string>;
  rows: ReadonlySet<string>;
};

type ExpansionPart = "groups" | "rows";

// All closed, or the parts given open.
export function expansionOf(...open: ExpansionPart[]): Expansion {
  return {
    open: { groups: open.includes("groups"), rows: open.includes("rows") },
    groups: new Set(),
    rows: new Set(),
  };
}

export function isOpen(
  expansion: Expansion,
  part: ExpansionPart,
  key: string,
): boolean {
  return expansion.open[part] !== expansion[part].has(key);
}

export function withOpen(
  expansion: Expansion,
  part: ExpansionPart,
  key: string,
  open: boolean,
): Expansion {
  const toggled = new Set(expansion[part]);
  if (open === expansion.open[part]) toggled.delete(key);
  else toggled.add(key);
  return { ...expansion, [part]: toggled };
}

// Expand all, in two steps (delta 1, D7): every group, once all are open
// every row that opens.
export function expandAll(
  table: DependencyTable,
  expansion: Expansion,
): Expansion {
  const closedGroup =
    table.headers &&
    table.groups.some((group) => !isOpen(expansion, "groups", group.key));
  return closedGroup
    ? {
        ...expansion,
        open: { ...expansion.open, groups: true },
        groups: new Set(),
      }
    : {
        ...expansion,
        open: { ...expansion.open, rows: true },
        rows: new Set(),
      };
}

// Collapse all, the mirror: every row while one shows open, then every
// group.
export function collapseAll(
  table: DependencyTable,
  expansion: Expansion,
): Expansion {
  const openRow = table.groups.some(
    (group) =>
      (!table.headers || isOpen(expansion, "groups", group.key)) &&
      group.rows.some(
        (row) => row.expandable && isOpen(expansion, "rows", row.id),
      ),
  );
  return openRow
    ? {
        ...expansion,
        open: { ...expansion.open, rows: false },
        rows: new Set(),
      }
    : expansionOf();
}

// Whether any row opens: without groups, Expand all and Collapse all have
// nothing to do else.
export function hasExpandableRows(table: DependencyTable): boolean {
  return table.groups.some((group) => group.rows.some((row) => row.expandable));
}
