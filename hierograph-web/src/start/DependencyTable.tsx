import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Crosshair,
  EyeOff,
  Focus,
  Funnel,
} from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

import { NodeIcon } from "@/design-system/graph/treeIcons";
import { treeNodeLabel } from "@/design-system/graph/treeLabels";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/design-system/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/design-system/ui/dropdown-menu";
import { CopyDependencySubmenu, CopyNodeSubmenu } from "@/frame/CopyMenu";

import { TREE_TITLES, type TreeSide } from "./dependencyFilters";
import {
  barSegments,
  type CounterpartRow,
  type DependencyTable as TableModel,
  type Expansion,
  type Grouping,
  groupingLabel,
  GROUPINGS,
  isOpen,
  kindLine,
  type ListGroup,
  type ListSort,
  type NearType,
  type SortKey,
  typeName,
  withOpen,
} from "./dependencyGroups";
import {
  KIND_GROUP_LABELS,
  type KindGroupId,
  kindGroupOf,
  kindLabel,
} from "./dependencyKinds";
import type {
  DependencyDirection,
  DependencyEnd,
  DependencyListEnd,
} from "./queries";
import type { ListIgnore } from "./useListIgnore";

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

type GroupingMenuProps = {
  grouping: Grouping;
  direction: DependencyDirection;
  // Why it can't be changed (the list is too long to group), if it can't.
  disabledReason?: string;
  onChange: (grouping: Grouping) => void;
};

// `Group Module ⌄`, at the right end of the count line.
export function GroupingMenu({
  grouping,
  direction,
  disabledReason,
  onChange,
}: GroupingMenuProps) {
  const items = GROUPINGS.map((mode) => (
    <DropdownMenuRadioItem key={mode} value={mode}>
      {groupingLabel(mode, direction)}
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
          aria-label={`Group the list: ${groupingLabel(grouping, direction)}`}
          title={disabledReason ?? "Group the list"}
          className="border-border-strong hover:bg-state-hover focus-visible:ring-ring text-fg-muted flex h-6 shrink-0 items-center gap-1 rounded-[5px] border px-2 text-[12px] outline-none focus-visible:ring-2 disabled:opacity-50"
        >
          Group
          <span className="text-fg">{groupingLabel(grouping, direction)}</span>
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
  | {
      key: string;
      level: 3;
      kind: "near";
      near: NearType;
      parent: string;
      // The open row's last line: it closes the row's block with the divider.
      last: boolean;
    }
  | { key: string; level: 2; kind: "more"; group: ListGroup; parent: string };

type DependencyTableProps = {
  title: string;
  direction: DependencyDirection;
  // The selection as the trees' panel title names it (`n nodes` for
  // several): the column header says what the list is of.
  selection: string;
  // The rows in groups (`dependencyTable`): the list computes it, its
  // header's Expand all and Collapse all need it too.
  table: TableModel;
  sort: ListSort;
  // The open groups and rows: the list's header opens or closes them all.
  expansion: Expansion;
  onExpansion: (expansion: Expansion) => void;
  onSort: (sort: ListSort) => void;
  // Makes a node the selection (`useSelectNodes`): a type of a row or a
  // line, the node a group is.
  onSelect: (id: string) => Promise<void>;
  // Ignores nodes in the trees (`useListIgnore`).
  ignore: ListIgnore;
};

export function DependencyTable({
  title,
  direction,
  selection,
  table,
  sort,
  expansion,
  onExpansion,
  onSort,
  onSelect,
  ignore,
}: DependencyTableProps) {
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
    onExpansion(withOpen(expansion, "rows", key, open));
  const setGroupOpen = (key: string, open: boolean) =>
    onExpansion(withOpen(expansion, "groups", key, open));

  const headers = table.headers;
  const lines: Line[] = [];
  for (const group of table.groups) {
    const groupKey = `group:${group.key}`;
    const open = !headers || isOpen(expansion, "groups", group.key);
    if (headers)
      lines.push({ key: groupKey, level: 1, kind: "group", group, open });
    if (!open) continue;
    const limit = allShown.has(group.key) ? Infinity : GROUP_ROW_LIMIT;
    for (const row of group.rows.slice(0, limit)) {
      const rowKey = `row:${row.id}`;
      const rowOpen = row.expandable && isOpen(expansion, "rows", row.id);
      lines.push({
        key: rowKey,
        level: 2,
        kind: "row",
        row,
        open: rowOpen,
        parent: headers ? groupKey : undefined,
      });
      if (!rowOpen) continue;
      for (const [index, near] of row.nearTypes.entries())
        lines.push({
          key: `near:${near.dependency.id}`,
          level: 3,
          kind: "near",
          near,
          parent: rowKey,
          last: index === row.nearTypes.length - 1,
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
    const expandable =
      line.kind === "group" || (line.kind === "row" && line.row.expandable);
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
      direction={direction}
      maxWeight={table.maxWeight}
      onSelect={onSelect}
      ignore={ignore}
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
      <ColumnHeader
        direction={direction}
        selection={selection}
        kindGroups={table.kindGroups}
        sort={sort}
        onSort={onSort}
      />
      {rendered}
    </div>
  );
}

// The columns of a line: chevron, name, bar, references. The bar goes below
// a list width of 480 px.
const GRID =
  "grid grid-cols-[20px_minmax(0,1fr)_120px_minmax(40px,auto)] gap-x-3 @max-[480px]:grid-cols-[20px_minmax(0,1fr)_minmax(40px,auto)]";

type ColumnHeaderProps = {
  direction: DependencyDirection;
  selection: string;
  kindGroups: KindGroupId[];
  sort: ListSort;
  onSort: (sort: ListSort) => void;
};

// What the list is of (`<selection> → uses`, `<selection> ← used by`,
// delta 1, D1), sorting by the type's name; the legend; `References`: the
// sort keys at the ends (§5.2).
function ColumnHeader({
  direction,
  selection,
  kindGroups,
  sort,
  onSort,
}: ColumnHeaderProps) {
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
        className="flex min-w-0 flex-1"
      >
        <SortButton
          label="Type"
          title={
            direction === "incoming"
              ? `The types that use ${selection}; sort by their name`
              : `The types ${selection} uses; sort by their name`
          }
          sortKey="name"
          sort={sort}
          onSort={by}
        >
          <span className="text-fg-muted min-w-0 truncate font-mono">
            {selection}
          </span>
          <span className="text-fg shrink-0">
            {direction === "incoming" ? "← used by" : "→ uses"}
          </span>
        </SortButton>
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
  // Its name to assistive technology, and the visible one without children.
  label: string;
  title: string;
  children?: ReactNode;
  sortKey: SortKey;
  sort: ListSort;
  onSort: (key: SortKey) => void;
};

function SortButton({
  label,
  title,
  children,
  sortKey,
  sort,
  onSort,
}: SortButtonProps) {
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
        "hover:text-fg focus-visible:ring-ring flex min-w-0 items-center gap-1 rounded-[3px] outline-none focus-visible:ring-2",
        active && "text-fg font-medium",
      )}
    >
      {children ?? label}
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
  direction: DependencyDirection;
  maxWeight: number;
  onSelect: (id: string) => Promise<void>;
  ignore: ListIgnore;
  onFocus: () => void;
  onToggleGroup: (open: boolean) => void;
  onToggleRow: (open: boolean) => void;
  onShowAll: () => void;
};

function TableLine({
  line,
  tabStop,
  direction,
  maxWeight,
  onSelect,
  ignore,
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
          direction={direction}
          group={line.group}
          open={line.open}
          onToggle={onToggleGroup}
          onSelect={onSelect}
          ignore={ignore}
        />
      );
    case "row":
      return (
        <CounterpartLine
          {...common}
          direction={direction}
          row={line.row}
          open={line.open}
          maxWeight={maxWeight}
          onToggle={onToggleRow}
          onSelect={onSelect}
          ignore={ignore}
        />
      );
    case "near":
      return (
        <NearTypeLine
          {...common}
          direction={direction}
          near={line.near}
          last={line.last}
          onSelect={onSelect}
          ignore={ignore}
        />
      );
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

// The role of the types on the selection's side (delta 1, D2 to D4): in an
// outgoing list they use the row's type, in an incoming one it uses them.
function roleWord(direction: DependencyDirection): string {
  return direction === "outgoing" ? "used by" : "uses";
}

type GroupHeaderProps = LineProps & {
  direction: DependencyDirection;
  group: ListGroup;
  open: boolean;
  onToggle: (open: boolean) => void;
  onSelect: (id: string) => Promise<void>;
  ignore: ListIgnore;
};

// A group's header: its name, `· external`, and its totals; a click opens or
// closes it. In mode Source the near type and what it does
// (`ManifestWriterTest → uses`, delta 1, D8). A group that is a node (a
// module, a view group, a package on the other side; in mode Source the
// type on the selection's side) selects it, or ignores it in its tree, from
// its context menu.
function GroupHeader({
  direction,
  group,
  open,
  onToggle,
  onSelect,
  ignore,
  ...line
}: GroupHeaderProps) {
  const types = group.rows.length;
  const role =
    group.near === undefined
      ? undefined
      : direction === "outgoing"
        ? "uses"
        : "used by";
  const header = (
    <div
      role="row"
      aria-expanded={open}
      aria-label={`${group.label}${role === undefined ? "" : ` ${role}`}${group.external ? ", external" : ""}: ${dependencies(group.dependencies)}, ${references(group.weight)}, ${types} ${types === 1 ? "type" : "types"}`}
      title={group.near?.text}
      {...line}
      onClick={() => onToggle(!open)}
      className={twMerge(
        "bg-inset border-border sticky top-7 z-[1] flex h-8 cursor-default items-center gap-2 border-b px-2",
        LINE_FOCUS,
      )}
    >
      <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-2">
        <Chevron open={open} name={group.label} onToggle={onToggle} />
        {group.nodeType !== "" && (
          <NodeIcon
            type={group.nodeType}
            text={group.label}
            aria-hidden
            className="text-fg-subtle size-3.5 shrink-0"
          />
        )}
        <span className="text-fg truncate font-mono text-[13px] font-medium">
          {group.label}
        </span>
        {role !== undefined && (
          <span className="text-fg shrink-0">
            {direction === "outgoing" ? `→ ${role}` : `← ${role}`}
          </span>
        )}
        {group.external && (
          <span className="text-fg-muted shrink-0">· external</span>
        )}
      </span>
      <span role="gridcell" className="text-fg-muted shrink-0">
        {`${dependencies(group.dependencies)} · ${references(group.weight)}`}
      </span>
    </div>
  );
  // The node the group is, and the tree it lies in.
  const target: { node: DependencyEnd; side: TreeSide } | undefined =
    group.node !== undefined
      ? { node: group.node, side: farSide(direction) }
      : group.near !== undefined
        ? { node: group.near, side: "selection" }
        : undefined;
  if (target === undefined) return header;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${group.label} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <SelectNodeItem
          name={group.label}
          onSelect={() => onSelect(target.node.id)}
        />
        <ContextMenuSeparator />
        <IgnoreItems
          ignore={ignore}
          side={target.side}
          node={target.node}
          name={group.label}
        />
        <EditTreeItem ignore={ignore} side={target.side} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

// The tree of the list's other side: what uses the selection (incoming),
// what it uses (outgoing).
function farSide(direction: DependencyDirection): TreeSide {
  return direction === "outgoing" ? "uses" : "used_by";
}

type IgnoreItemsProps = {
  ignore: ListIgnore;
  // The tree the node lies in.
  side: TreeSide;
  node: DependencyEnd;
  // The node as the line shows it.
  name: string;
};

// `Ignore <name>` and `Ignore all but <name>` in a line's menu: the trees'
// `Ignore` and `Ignore others` on the node, in its tree; disabled on a
// selected node.
function IgnoreItems({ ignore, side, node, name }: IgnoreItemsProps) {
  const disabled = !ignore.canIgnore(side, node.id);
  return (
    <>
      <ContextMenuItem
        disabled={disabled}
        onSelect={() => ignore.ignore(side, node)}
      >
        <EyeOff />
        <span className="truncate">{`Ignore ${name}`}</span>
      </ContextMenuItem>
      <ContextMenuItem
        disabled={disabled}
        onSelect={() => ignore.ignoreOthers(side, node)}
      >
        <Focus />
        <span className="truncate">{`Ignore all but ${name}`}</span>
      </ContextMenuItem>
    </>
  );
}

type EditTreeItemProps = {
  ignore: ListIgnore;
  side: TreeSide;
};

// `Ignore nodes in <tree>…`: the tree's edit mode, while the tree is shown.
function EditTreeItem({ ignore, side }: EditTreeItemProps) {
  const edit = ignore.editTree(side);
  if (edit === undefined) return null;
  return (
    <ContextMenuItem onSelect={edit}>
      <Funnel />
      {`Ignore nodes in ${TREE_TITLES[side]}…`}
    </ContextMenuItem>
  );
}

type SelectNodeItemProps = {
  // The node as the line shows it.
  name: string;
  onSelect: () => Promise<void>;
};

// `Select <name>` in a line's menu: makes the node the selection, a jump
// Back returns from.
function SelectNodeItem({ name, onSelect }: SelectNodeItemProps) {
  return (
    <ContextMenuItem onSelect={onSelect}>
      <Crosshair />
      <span className="truncate">{`Select ${name}`}</span>
    </ContextMenuItem>
  );
}

function dependencies(count: number): string {
  return `${count} ${count === 1 ? "dependency" : "dependencies"}`;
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
  direction: DependencyDirection;
  row: CounterpartRow;
  open: boolean;
  maxWeight: number;
  onToggle: (open: boolean) => void;
  onSelect: (id: string) => Promise<void>;
  ignore: ListIgnore;
};

// A type on the other side: its name, the context the grouping leaves to
// say, who is on the selection's side (`used by 3 types`, or the one type,
// `used by ManifestWriterTest`, which leaves nothing to open); the bar and
// its references; below, its kinds in full. Its context menu selects the
// type, ignores it in its tree, or copies it.
function CounterpartLine({
  direction,
  row,
  open,
  maxWeight,
  onToggle,
  onSelect,
  ignore,
  ...line
}: CounterpartLineProps) {
  const kinds = kindLine(row.kinds);
  const sources = row.nearTypes.length;
  const role = roleWord(direction);
  const single = row.single;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          aria-expanded={row.expandable ? open : undefined}
          aria-label={`${row.name}${single ? `, ${role} ${typeName(single)}` : ""}, ${references(row.weight)}: ${kindLine(row.kinds, ", ")}`}
          title={[
            fullName(row.node),
            single && `${role} ${single.text}`,
            references(row.weight),
          ]
            .filter(Boolean)
            .join("\n")}
          {...line}
          className={twMerge(
            GRID,
            "border-border hover:bg-state-hover min-h-[42px] px-2 py-[3px]",
            // The divider closes the row's block: under the row, or under
            // its last line when it is open.
            !open && "border-b",
            LINE_FOCUS,
          )}
        >
          <span role="gridcell" className="row-span-2 pt-0.5">
            {row.expandable && (
              <Chevron open={open} name={row.name} onToggle={onToggle} />
            )}
          </span>
          <span role="gridcell" className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-fg min-w-0 shrink truncate font-mono font-medium">
              {row.name}
            </span>
            {row.context !== "" && <Context text={row.context} />}
            {sources > 1 && (
              <span className="text-fg-muted shrink-0">{`${role} ${sources} types`}</span>
            )}
            {single && (
              <span className="text-fg-muted flex min-w-0 shrink items-baseline gap-1">
                <span className="shrink-0 font-sans">{role}</span>
                <span className="min-w-0 truncate font-mono">
                  {typeName(single)}
                </span>
              </span>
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
        {/* The type's node: in mode Source a row's id is its dependency's. */}
        <SelectNodeItem
          name={row.name}
          onSelect={() => onSelect(row.node.id)}
        />
        <ContextMenuSeparator />
        <IgnoreItems
          ignore={ignore}
          side={farSide(direction)}
          node={row.node}
          name={row.name}
        />
        <EditTreeItem ignore={ignore} side={farSide(direction)} />
        <ContextMenuSeparator />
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
  direction: DependencyDirection;
  near: NearType;
  last: boolean;
  onSelect: (id: string) => Promise<void>;
  ignore: ListIgnore;
};

// One dependency of an open row: its role (`used by`, `uses`), the type on
// the selection's side and its package; its kinds, which start at the same
// place on every line (a grid); its references. Its context menu selects
// either end or ignores it in its tree (the Selection tree, the other
// side's), and copies the dependency, as a row of the paged list does.
function NearTypeLine({
  direction,
  near,
  last,
  onSelect,
  ignore,
  ...line
}: NearTypeLineProps) {
  const { dependency, node } = near;
  // The row's type, on the other side.
  const far = direction === "outgoing" ? dependency.target : dependency.source;
  const kinds = kindLine(near.kinds);
  const label = `${dependency.source.text} → ${dependency.target.text}`;
  const role = roleWord(direction);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          aria-label={`${role} ${typeName(node)}, ${references(near.weight)}: ${kindLine(near.kinds, ", ")}`}
          title={`${label}\n${references(near.weight)}`}
          {...line}
          className={twMerge(
            last && "border-border border-b",
            "hover:bg-state-hover grid min-h-[26px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(40px,auto)] items-center gap-x-3 py-0.5 pr-2 pl-[52px]",
            LINE_FOCUS,
          )}
        >
          <span role="gridcell" className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-fg-muted shrink-0 font-sans">{role}</span>
            <span className="text-fg min-w-0 shrink truncate font-mono">
              {typeName(node)}
            </span>
            {node.package !== "" && <Context text={node.package} />}
          </span>
          <span
            role="gridcell"
            title={kinds}
            className="text-fg-muted min-w-0 truncate font-sans"
          >
            {kinds}
          </span>
          <span role="gridcell" className="text-fg text-right tabular-nums">
            {near.weight}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${label} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <SelectNodeItem
          name={typeName(node)}
          onSelect={() => onSelect(node.id)}
        />
        <SelectNodeItem
          name={typeName(far)}
          onSelect={() => onSelect(far.id)}
        />
        <ContextMenuSeparator />
        <IgnoreItems
          ignore={ignore}
          side="selection"
          node={node}
          name={typeName(node)}
        />
        <IgnoreItems
          ignore={ignore}
          side={farSide(direction)}
          node={far}
          name={typeName(far)}
        />
        <ContextMenuSeparator />
        <EditTreeItem ignore={ignore} side="selection" />
        <EditTreeItem ignore={ignore} side={farSide(direction)} />
        <ContextMenuSeparator />
        <CopyDependencySubmenu
          source={dependency.source}
          target={dependency.target}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
