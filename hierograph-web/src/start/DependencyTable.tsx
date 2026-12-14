import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";

import { treeNodeLabel } from "@/design-system/graph/treeLabels";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/design-system/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/design-system/ui/dropdown-menu";
import { useLocalStorage } from "@/design-system/useLocalStorage";
import { CopyDependencySubmenu, CopyNodeSubmenu } from "@/frame/CopyMenu";

import {
  barSegments,
  type CounterpartRow,
  DEFAULT_SORT,
  dependencyTable,
  type Grouping,
  GROUPING_LABELS,
  GROUPINGS,
  kindLine,
  type ListGroup,
  type ListSort,
  type NearType,
  type SortKey,
  typeName,
} from "./dependencyGroups";
import {
  KIND_GROUP_LABELS,
  type KindGroupId,
  kindGroupOf,
  kindLabel,
} from "./dependencyKinds";
import type {
  DependencyDirection,
  DependencyListEnd,
  DependencyListEntry,
} from "./queries";

// The dependency list as a grouped table (#106; the dependency table
// specification, revision 2, in the issue): one row per type on the other
// side of the selection, its references and kinds summed; the rows in
// groups by module, package or none; a row opens to the dependencies it
// stands for, one line per type on the selection's side. A tree grid: Up and
// Down move, Right opens, Left closes or goes to the parent, Home and End.

// The most rows a group shows until asked for all of them.
const GROUP_ROW_LIMIT = 100;

// A module by its artifact id, as the trees name it (`io.hierograph:server:
// 0.4.0` → `server`).
export function moduleName(key: string): string {
  return treeNodeLabel("java.module", key, undefined);
}

// The grouping and the sort, kept per list between page loads (§11).
export type ListPreferences = { grouping: Grouping; sort: ListSort };

const DEFAULT_PREFERENCES: ListPreferences = {
  grouping: "module",
  sort: DEFAULT_SORT,
};

function validPreferences(value: unknown): ListPreferences {
  const stored = value as Partial<ListPreferences> | null;
  const grouping = GROUPINGS.find((mode) => mode === stored?.grouping);
  const sort = stored?.sort;
  const key: SortKey | undefined =
    sort?.key === "name" || sort?.key === "references" ? sort.key : undefined;
  return {
    grouping: grouping ?? DEFAULT_PREFERENCES.grouping,
    sort:
      key === undefined
        ? DEFAULT_SORT
        : { key, descending: sort?.descending === true },
  };
}

export function useListPreferences(
  direction: DependencyDirection,
): [ListPreferences, (preferences: ListPreferences) => void] {
  const [stored, store] = useLocalStorage<unknown>(
    `hierograph.dependency-list.${direction}`,
    DEFAULT_PREFERENCES,
  );
  return [validPreferences(stored), store];
}

type GroupingMenuProps = {
  grouping: Grouping;
  // Why it can't be changed (the list is too long to group), if it can't.
  disabledReason?: string;
  onChange: (grouping: Grouping) => void;
};

// `Group Module ⌄`, at the right end of the count line.
export function GroupingMenu({
  grouping,
  disabledReason,
  onChange,
}: GroupingMenuProps) {
  const items = GROUPINGS.map((mode) => (
    <DropdownMenuRadioItem key={mode} value={mode}>
      {GROUPING_LABELS[mode]}
    </DropdownMenuRadioItem>
  ));
  const change = (value: string) => {
    const mode = GROUPINGS.find((candidate) => candidate === value);
    if (mode) onChange(mode);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabledReason !== undefined}>
        <button
          type="button"
          aria-label={`Group the list: ${GROUPING_LABELS[grouping]}`}
          title={disabledReason ?? "Group the list"}
          className="border-border-strong hover:bg-state-hover focus-visible:ring-ring text-fg-muted flex h-6 shrink-0 items-center gap-1 rounded-[5px] border px-2 text-[12px] outline-none focus-visible:ring-2 disabled:opacity-50"
        >
          Group
          <span className="text-fg">{GROUPING_LABELS[grouping]}</span>
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Group the list">
        <DropdownMenuRadioGroup value={grouping} onValueChange={change}>
          {items}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The classes of a kind group's colour, as the bar and the legend use them.
const KIND_GROUP_COLORS: Record<KindGroupId, string> = {
  inheritance: "bg-kind-inheritance",
  usage: "bg-kind-usage",
  signatures: "bg-kind-signatures",
  annotations: "bg-kind-annotations",
  other: "bg-kind-other",
};

// One line of the tree grid, in display order.
type Line =
  | { key: string; level: 1; kind: "group"; group: ListGroup; open: boolean }
  | {
      key: string;
      level: 2;
      kind: "row";
      row: CounterpartRow;
      open: boolean;
      parent: string | undefined;
    }
  | { key: string; level: 3; kind: "near"; near: NearType; parent: string }
  | { key: string; level: 2; kind: "more"; group: ListGroup; parent: string };

type DependencyTableProps = {
  title: string;
  direction: DependencyDirection;
  dependencies: readonly DependencyListEntry[];
  // The kind filter (`null` without): the rows count only its kinds.
  kindFilter: readonly string[] | null;
  grouping: Grouping;
  sort: ListSort;
  // The hierarchy's top level (modules, External Types, a view's groups) in
  // the dependency trees' order: the module groups follow it.
  tops: readonly string[];
  onSort: (sort: ListSort) => void;
};

export function DependencyTable({
  title,
  direction,
  dependencies,
  kindFilter,
  grouping,
  sort,
  tops,
  onSort,
}: DependencyTableProps) {
  const table = dependencyTable(
    dependencies,
    direction,
    kindFilter,
    grouping,
    sort,
    moduleName,
    tops,
  );
  // Open rows and closed groups, by key; the list's key resets them with a
  // new selection. A row that is gone is dropped from view, its key stays.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [allShown, setAllShown] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<string | undefined>(undefined);
  const grid = useRef<HTMLDivElement>(null);
  const toggle = (
    set: ReadonlySet<string>,
    key: string,
    on: boolean,
  ): ReadonlySet<string> => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  };
  const setRowOpen = (key: string, open: boolean) =>
    setOpenRows((rows) => toggle(rows, key, open));
  const setGroupOpen = (key: string, open: boolean) =>
    setClosedGroups((groups) => toggle(groups, key, !open));

  const headers = grouping !== "none";
  const lines: Line[] = [];
  for (const group of table.groups) {
    const groupKey = `group:${group.key}`;
    const open = !headers || !closedGroups.has(group.key);
    if (headers)
      lines.push({ key: groupKey, level: 1, kind: "group", group, open });
    if (!open) continue;
    const limit = allShown.has(group.key) ? Infinity : GROUP_ROW_LIMIT;
    for (const row of group.rows.slice(0, limit)) {
      const rowKey = `row:${row.id}`;
      const rowOpen = openRows.has(row.id);
      lines.push({
        key: rowKey,
        level: 2,
        kind: "row",
        row,
        open: rowOpen,
        parent: headers ? groupKey : undefined,
      });
      if (!rowOpen) continue;
      for (const near of row.nearTypes)
        lines.push({
          key: `near:${near.dependency.id}`,
          level: 3,
          kind: "near",
          near,
          parent: rowKey,
        });
    }
    if (group.rows.length > limit)
      lines.push({
        key: `more:${group.key}`,
        level: 2,
        kind: "more",
        group,
        parent: groupKey,
      });
  }
  const active =
    lines.find((line) => line.key === focused)?.key ?? lines[0]?.key;

  const focusLine = (key: string | undefined) => {
    if (key === undefined) return;
    setFocused(key);
    grid.current
      ?.querySelector<HTMLElement>(`[data-line="${CSS.escape(key)}"]`)
      ?.focus();
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-line]",
    );
    // Only the lines themselves move: not the buttons on them.
    if (!target || target !== event.target) return;
    const index = lines.findIndex((line) => line.key === target.dataset.line);
    const line = lines[index];
    if (!line) return;
    const expandable = line.kind === "group" || line.kind === "row";
    const open = expandable && line.open;
    const setOpen = (value: boolean) => {
      if (line.kind === "group") setGroupOpen(line.group.key, value);
      if (line.kind === "row") setRowOpen(line.row.id, value);
    };
    const handled = () => event.preventDefault();
    switch (event.key) {
      case "ArrowDown":
        handled();
        focusLine(lines[Math.min(index + 1, lines.length - 1)].key);
        break;
      case "ArrowUp":
        handled();
        focusLine(lines[Math.max(index - 1, 0)].key);
        break;
      case "Home":
        handled();
        focusLine(lines[0].key);
        break;
      case "End":
        handled();
        focusLine(lines[lines.length - 1].key);
        break;
      case "ArrowRight":
        handled();
        if (expandable && !open) setOpen(true);
        else if (expandable) focusLine(lines[index + 1]?.key);
        break;
      case "ArrowLeft":
        handled();
        if (open) setOpen(false);
        else if ("parent" in line) focusLine(line.parent);
        break;
      case "Enter":
      case " ":
        handled();
        if (line.kind === "more")
          setAllShown((shown) => toggle(shown, line.group.key, true));
        else if (expandable) setOpen(!open);
        break;
    }
  };

  const rendered = lines.map((line) => (
    <TableLine
      key={line.key}
      line={line}
      tabStop={line.key === active}
      maxWeight={table.maxWeight}
      onFocus={() => setFocused(line.key)}
      onToggleGroup={(open) => {
        if (line.kind === "group") setGroupOpen(line.group.key, open);
      }}
      onToggleRow={(open) => {
        if (line.kind === "row") setRowOpen(line.row.id, open);
      }}
      onShowAll={() => {
        if (line.kind === "more")
          setAllShown((shown) => toggle(shown, line.group.key, true));
      }}
    />
  ));
  return (
    <div
      ref={grid}
      role="treegrid"
      aria-label={title}
      onKeyDown={keyDown}
      className="text-[12px]"
    >
      <ColumnHeader kindGroups={table.kindGroups} sort={sort} onSort={onSort} />
      {rendered}
    </div>
  );
}

// The columns of a line: chevron, name, bar, references. The bar goes below
// a list width of 480 px.
const GRID =
  "grid grid-cols-[20px_minmax(0,1fr)_120px_minmax(40px,auto)] gap-x-3 @max-[480px]:grid-cols-[20px_minmax(0,1fr)_minmax(40px,auto)]";

type ColumnHeaderProps = {
  kindGroups: KindGroupId[];
  sort: ListSort;
  onSort: (sort: ListSort) => void;
};

// `Type`, the legend, `References`: the sort keys at the ends (§5.2).
function ColumnHeader({ kindGroups, sort, onSort }: ColumnHeaderProps) {
  const legend = kindGroups.map((group) => (
    <LegendEntry key={group} group={group} />
  ));
  // A new key in its natural direction; the active one reversed.
  const by = (key: SortKey) =>
    onSort(
      sort.key === key
        ? { key, descending: !sort.descending }
        : { key, descending: key === "references" },
    );
  return (
    <div
      role="row"
      className="bg-panel text-fg-muted border-border sticky top-0 z-[2] flex h-7 items-center gap-3 border-b px-2"
    >
      <span
        role="columnheader"
        aria-sort={ariaSort(sort, "name")}
        className="flex-1"
      >
        <SortButton
          label="Type"
          title="Sort by the type's name"
          sortKey="name"
          sort={sort}
          onSort={by}
        />
      </span>
      <span
        role="columnheader"
        className="flex min-w-0 shrink items-center gap-3 overflow-hidden"
        title="What the references are, by kind group"
      >
        {legend}
      </span>
      <span role="columnheader" aria-sort={ariaSort(sort, "references")}>
        <SortButton
          label="References"
          title="Individual references between the types; sort by them"
          sortKey="references"
          sort={sort}
          onSort={by}
        />
      </span>
    </div>
  );
}

function ariaSort(sort: ListSort, key: SortKey) {
  if (sort.key !== key) return undefined;
  return sort.descending ? "descending" : "ascending";
}

type SortButtonProps = {
  label: string;
  title: string;
  sortKey: SortKey;
  sort: ListSort;
  onSort: (key: SortKey) => void;
};

function SortButton({ label, title, sortKey, sort, onSort }: SortButtonProps) {
  const active = sort.key === sortKey;
  const Arrow = sort.descending ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      title={title}
      aria-label={
        active
          ? `${label}, sorted ${sort.descending ? "descending" : "ascending"}`
          : `Sort by ${label.toLowerCase()}`
      }
      onClick={() => onSort(sortKey)}
      className={twMerge(
        "hover:text-fg focus-visible:ring-ring flex items-center gap-1 rounded-[3px] outline-none focus-visible:ring-2",
        active && "text-fg font-medium",
      )}
    >
      {label}
      {active && <Arrow aria-hidden className="size-3" />}
    </button>
  );
}

type LegendEntryProps = {
  group: KindGroupId;
};

// A swatch and its group's name; the name goes when the list is narrow, the
// swatch keeps it as its tooltip.
function LegendEntry({ group }: LegendEntryProps) {
  return (
    <span
      title={KIND_GROUP_LABELS[group]}
      className="flex shrink-0 items-center gap-1"
    >
      <span
        aria-hidden
        className={twMerge("size-2 shrink-0", KIND_GROUP_COLORS[group])}
      />
      <span className="@max-[560px]:sr-only">{KIND_GROUP_LABELS[group]}</span>
    </span>
  );
}

type TableLineProps = {
  line: Line;
  // The line the grid's Tab reaches.
  tabStop: boolean;
  maxWeight: number;
  onFocus: () => void;
  onToggleGroup: (open: boolean) => void;
  onToggleRow: (open: boolean) => void;
  onShowAll: () => void;
};

function TableLine({
  line,
  tabStop,
  maxWeight,
  onFocus,
  onToggleGroup,
  onToggleRow,
  onShowAll,
}: TableLineProps) {
  const common = {
    "data-line": line.key,
    "aria-level": line.level,
    tabIndex: tabStop ? 0 : -1,
    onFocus: (event: FocusEvent) => {
      if (event.target === event.currentTarget) onFocus();
    },
  };
  switch (line.kind) {
    case "group":
      return (
        <GroupHeader
          {...common}
          group={line.group}
          open={line.open}
          onToggle={onToggleGroup}
        />
      );
    case "row":
      return (
        <CounterpartLine
          {...common}
          row={line.row}
          open={line.open}
          maxWeight={maxWeight}
          onToggle={onToggleRow}
        />
      );
    case "near":
      return <NearTypeLine {...common} near={line.near} />;
    case "more":
      return (
        <div
          role="row"
          {...common}
          className="px-2 py-1 outline-none focus-visible:ring-2"
        >
          <span role="gridcell">
            <button
              type="button"
              tabIndex={-1}
              onClick={onShowAll}
              className="text-state-selected-fg hover:underline"
            >
              {`Show all ${line.group.rows.length}`}
            </button>
          </span>
        </div>
      );
  }
}

type LineProps = {
  "data-line": string;
  "aria-level": number;
  tabIndex: number;
  onFocus: (event: FocusEvent) => void;
};

const LINE_FOCUS =
  "outline-none focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-inset";

type ChevronProps = {
  open: boolean;
  name: string;
  onToggle: (open: boolean) => void;
};

// The chevron of a group or a row, a 24 px hit area.
function Chevron({ open, name, onToggle }: ChevronProps) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!open);
      }}
      className="text-fg-subtle hover:text-fg -m-0.5 flex size-6 items-center justify-center rounded-[3px]"
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );
}

type GroupHeaderProps = LineProps & {
  group: ListGroup;
  open: boolean;
  onToggle: (open: boolean) => void;
};

// A group's header: its name, `· external`, and its totals; a click opens or
// closes it.
function GroupHeader({ group, open, onToggle, ...line }: GroupHeaderProps) {
  const types = group.rows.length;
  return (
    <div
      role="row"
      aria-expanded={open}
      aria-label={`${group.label}${group.external ? ", external" : ""}: ${types} ${types === 1 ? "type" : "types"}, ${references(group.weight)}`}
      {...line}
      onClick={() => onToggle(!open)}
      className={twMerge(
        "bg-inset border-border sticky top-7 z-[1] flex h-8 cursor-default items-center gap-2 border-b px-2",
        LINE_FOCUS,
      )}
    >
      <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-2">
        <Chevron open={open} name={group.label} onToggle={onToggle} />
        <span className="text-fg truncate font-mono text-[13px] font-medium">
          {group.label}
        </span>
        {group.external && (
          <span className="text-fg-muted shrink-0">· external</span>
        )}
      </span>
      <span role="gridcell" className="text-fg-muted shrink-0">
        {`${types} ${types === 1 ? "type" : "types"} · ${references(group.weight)}`}
      </span>
    </div>
  );
}

function references(count: number): string {
  return `${count} ${count === 1 ? "reference" : "references"}`;
}

// A type's name as the old list had it in full: `module:package.Type`.
function fullName(end: DependencyListEnd): string {
  const module = end.module === undefined ? undefined : moduleName(end.module);
  return module === undefined ? end.text : `${module}:${end.text}`;
}

type CounterpartLineProps = LineProps & {
  row: CounterpartRow;
  open: boolean;
  maxWeight: number;
  onToggle: (open: boolean) => void;
};

// A type on the other side: its name, the context the grouping leaves to
// say, `n sources`; the bar and its references; below, its kinds in full.
// Its context menu copies the type.
function CounterpartLine({
  row,
  open,
  maxWeight,
  onToggle,
  ...line
}: CounterpartLineProps) {
  const kinds = kindLine(row.kinds);
  const sources = row.nearTypes.length;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          aria-expanded={open}
          aria-label={`${row.name}, ${references(row.weight)}: ${kindLine(row.kinds, ", ")}`}
          title={`${fullName(row.node)}\n${references(row.weight)}`}
          {...line}
          className={twMerge(
            GRID,
            "border-border hover:bg-state-hover min-h-[42px] border-b px-2 py-[3px]",
            LINE_FOCUS,
          )}
        >
          <span role="gridcell" className="row-span-2 pt-0.5">
            <Chevron open={open} name={row.name} onToggle={onToggle} />
          </span>
          <span role="gridcell" className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-fg min-w-0 shrink truncate font-mono font-medium">
              {row.name}
            </span>
            {row.context !== "" && <Context text={row.context} />}
            {sources > 1 && (
              <span className="text-fg-muted shrink-0">{`${sources} sources`}</span>
            )}
          </span>
          <span
            role="gridcell"
            aria-hidden
            className="flex items-center @max-[480px]:hidden"
          >
            <Bar row={row} maxWeight={maxWeight} />
          </span>
          <span
            role="gridcell"
            className="text-fg text-right font-medium tabular-nums"
          >
            {row.weight}
          </span>
          <span
            role="gridcell"
            title={kinds}
            className="text-fg-muted col-start-2 col-end-[-1] line-clamp-2 font-sans leading-[1.5]"
          >
            {kinds}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${row.node.text} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <CopyNodeSubmenu node={row.node} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

type ContextProps = {
  text: string;
};

// What line 1 adds after the name, muted; it gives way first, cut off from
// the left.
function Context({ text }: ContextProps) {
  return (
    <span
      title={text}
      className="text-fg-muted min-w-0 shrink-[9999] truncate font-mono [direction:rtl]"
    >
      <bdi>{text}</bdi>
    </span>
  );
}

type BarProps = {
  row: CounterpartRow;
  maxWeight: number;
};

// The row's references on the list's scale, in segments by kind group.
function Bar({ row, maxWeight }: BarProps) {
  const segments = barSegments(row.groups, row.weight, maxWeight).map(
    (segment) => (
      <span
        key={segment.group}
        title={segmentTitle(row, segment.group, segment.count)}
        style={{ width: `${segment.width}px` }}
        className={twMerge("h-2 shrink-0", KIND_GROUP_COLORS[segment.group])}
      />
    ),
  );
  return <span className="flex gap-px">{segments}</span>;
}

// `Signatures: 5 (parameter type 4, returns 1)`.
function segmentTitle(row: CounterpartRow, group: KindGroupId, count: number) {
  const kinds = row.kinds.filter(({ kind }) => kindGroupOf(kind) === group);
  return `${KIND_GROUP_LABELS[group]}: ${count} (${kinds
    .map(({ kind, count: n }) => `${kindLabel(kind)} ${n}`)
    .join(", ")})`;
}

type NearTypeLineProps = LineProps & {
  near: NearType;
};

// One dependency of an open row: the type on the selection's side, its
// package, its kinds and references. Its context menu copies the dependency,
// as a row of the paged list does.
function NearTypeLine({ near, ...line }: NearTypeLineProps) {
  const { dependency, node } = near;
  const kinds = kindLine(near.kinds);
  const label = `${dependency.source.text} → ${dependency.target.text}`;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          aria-label={`${typeName(node)}, ${references(near.weight)}: ${kindLine(near.kinds, ", ")}`}
          title={`${label}\n${references(near.weight)}`}
          {...line}
          className={twMerge(
            "hover:bg-state-hover flex min-h-[26px] items-center gap-3 py-0.5 pr-2 pl-[52px]",
            LINE_FOCUS,
          )}
        >
          <span
            role="gridcell"
            className="flex max-w-[60%] min-w-0 shrink-0 items-baseline gap-1.5"
          >
            <span className="text-fg min-w-0 shrink truncate font-mono">
              {typeName(node)}
            </span>
            {node.package !== "" && <Context text={node.package} />}
          </span>
          <span
            role="gridcell"
            title={kinds}
            className="text-fg-muted min-w-0 flex-1 truncate font-sans"
          >
            {kinds}
          </span>
          <span
            role="gridcell"
            className="text-fg min-w-10 shrink-0 text-right tabular-nums"
          >
            {near.weight}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${label} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <CopyDependencySubmenu
          source={dependency.source}
          target={dependency.target}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
