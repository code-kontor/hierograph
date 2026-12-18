import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Crosshair,
  EyeOff,
  Focus,
  ListFilter,
} from "lucide-react";
import {
  createContext,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  use,
  useEffect,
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
import {
  highlightOf,
  ListHighlightContext,
  NO_HIGHLIGHT,
} from "./listHighlight";
import type { PickKey } from "./picks";
import type {
  DependencyDirection,
  DependencyEnd,
  DependencyListEnd,
  DependencyListEntry,
} from "./queries";
import { type FocusEnd, useDependencyFilters } from "./useDependencyFilters";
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
  onChange: (grouping: Grouping) => void;
};

// `Group Module ⌄`, at the right end of the count line.
export function GroupingMenu({
  grouping,
  direction,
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
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Group the list: ${groupingLabel(grouping, direction)}`}
          title="Group the list"
          className="border-border-strong hover:bg-state-hover focus-visible:ring-ring text-fg-muted flex h-6 shrink-0 items-center gap-1 rounded-[5px] border px-2 text-[12px] outline-none focus-visible:ring-2"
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
  // Sets the picks of trees (`[]` drops a tree's).
  onPick: (picks: TreePickChanges) => Promise<void>;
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
  onPick,
  ignore,
}: DependencyTableProps) {
  const [allShown, setAllShown] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<string | undefined>(undefined);
  // The selected lines' keys: a click selects a line (a click on the one
  // selected line unselects it), ⌘- or Ctrl-click adds or takes out one,
  // Shift-click and Shift with the arrows select the lines from the anchor,
  // the line last clicked alone or with ⌘; moving with the keys selects the
  // line moved to, Esc unselects them all.
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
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
  // The selected lines the list shows. The trees fade every row none of
  // their dependencies runs through.
  const selected = lines.filter(
    (line) => selectedKeys.has(line.key) && line.kind !== "more",
  );
  const highlight = use(ListHighlightContext);
  const selectedDependencies = [
    ...new Map(
      selected
        .flatMap(dependenciesOf)
        .map((dependency) => [dependency.id, dependency]),
    ).values(),
  ];
  // What `Focus` on one of several selected lines focuses on: them all.
  const tableSelection: TableSelection = {
    keys: new Set(selected.map((line) => line.key)),
    focus: mergeFocus(selected.map((line) => lineFocus(line, direction))),
    picks: mergePicks(selected.map((line) => linePicks(line, direction))),
    onPick,
  };
  const highlightKey = selectedDependencies.map((entry) => entry.id).join(",");
  useEffect(() => {
    highlight?.set(highlightOf(selectedDependencies));
    // The dependencies decide, not the arrays' identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightKey]);
  // A list that goes (another tab, another selection) takes it along.
  useEffect(
    () => () => highlight?.set(NO_HIGHLIGHT),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // The lines from the anchor to `key`, as the list shows them.
  const range = (key: string): ReadonlySet<string> => {
    const keys = lines
      .filter((line) => line.kind !== "more")
      .map((line) => line.key);
    const from = keys.indexOf(anchor ?? key);
    const to = keys.indexOf(key);
    if (from < 0 || to < 0) return new Set([key]);
    return new Set(keys.slice(Math.min(from, to), Math.max(from, to) + 1));
  };
  const focusLine = (key: string | undefined, extend = false) => {
    if (key === undefined) return;
    setFocused(key);
    if (extend) setSelectedKeys(range(key));
    else {
      setSelectedKeys(new Set([key]));
      setAnchor(key);
    }
    grid.current
      ?.querySelector<HTMLElement>(`[data-line="${CSS.escape(key)}"]`)
      ?.focus();
  };
  // A click on a line, not on a button in it (the chevron, Show all):
  // selects it, with ⌘ or Ctrl adds or takes it out, with Shift selects the
  // lines from the anchor. A context menu's items lie outside the grid.
  const click = (event: MouseEvent<HTMLDivElement>) => {
    const element = event.target as HTMLElement;
    if (!grid.current?.contains(element) || element.closest("button")) return;
    const key = element.closest<HTMLElement>("[data-line]")?.dataset.line;
    if (key === undefined || key.startsWith("more:")) return;
    if (event.shiftKey) {
      setSelectedKeys(range(key));
      return;
    }
    setAnchor(key);
    if (event.metaKey || event.ctrlKey) {
      setSelectedKeys((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }
    setSelectedKeys((current) =>
      current.size === 1 && current.has(key) ? new Set() : new Set([key]),
    );
  };
  // Shift-click selects lines, not the text between them.
  const mouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.shiftKey) event.preventDefault();
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Esc unselects the line first, before the page steps back (the picks,
    // then the selection); not the Esc of a context menu.
    if (
      event.key === "Escape" &&
      selected.length > 0 &&
      grid.current?.contains(event.target as Node)
    ) {
      event.preventDefault();
      setSelectedKeys(new Set());
      return;
    }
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
        focusLine(
          lines[Math.min(index + 1, lines.length - 1)].key,
          event.shiftKey,
        );
        break;
      case "ArrowUp":
        handled();
        focusLine(lines[Math.max(index - 1, 0)].key, event.shiftKey);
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
      selected={selected.includes(line)}
      grouped={headers}
      direction={direction}
      maxWeight={table.maxWeight}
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
      aria-multiselectable
      aria-label={title}
      onKeyDown={keyDown}
      onClick={click}
      onMouseDown={mouseDown}
      className="text-[12px]"
    >
      <ColumnHeader
        direction={direction}
        selection={selection}
        kindGroups={table.kindGroups}
        sort={sort}
        onSort={onSort}
      />
      <TableSelectionContext value={tableSelection}>
        {rendered}
      </TableSelectionContext>
    </div>
  );
}

// The columns of a line: chevron, name, bar, references. The bar goes below
// a list width of 480 px.
// A row's columns: the chevron in the width of a group's icon, which it
// sits under, so the row's name starts where the group's does (the name
// and the kinds pull 4 px in: 8 px from the chevron, the group's gap).
const GRID =
  "grid grid-cols-[14px_minmax(0,1fr)_120px_minmax(40px,auto)] gap-x-3 @max-[480px]:grid-cols-[14px_minmax(0,1fr)_minmax(40px,auto)]";

// Where a row starts: under its group's icon (8 px padding, the group's
// chevron, its gap), or at the edge without groups. Its name, and a
// dependency line's text, start 22 px further: 58 px, the group's name.
function rowIndent(grouped: boolean): string {
  return grouped ? "pl-9" : "pl-2";
}

function lineIndent(grouped: boolean): string {
  return grouped ? "pl-[58px]" : "pl-[30px]";
}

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
  // The selected line (`aria-selected`), filled.
  selected: boolean;
  // Under a group header: indented as its children.
  grouped: boolean;
  direction: DependencyDirection;
  maxWeight: number;
  ignore: ListIgnore;
  onFocus: () => void;
  onToggleGroup: (open: boolean) => void;
  onToggleRow: (open: boolean) => void;
  onShowAll: () => void;
};

function TableLine({
  line,
  tabStop,
  selected,
  grouped,
  direction,
  maxWeight,
  ignore,
  onFocus,
  onToggleGroup,
  onToggleRow,
  onShowAll,
}: TableLineProps) {
  const common = {
    "data-line": line.key,
    "aria-level": line.level,
    "aria-selected": line.kind === "more" ? undefined : selected,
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
          grouped={grouped}
          maxWeight={maxWeight}
          onToggle={onToggleRow}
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
          grouped={grouped}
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
  "aria-selected": boolean | undefined;
  tabIndex: number;
  onFocus: (event: FocusEvent) => void;
};

// The focus ring, and the selected line's fill (as a pick's in the trees).
const LINE_FOCUS =
  "outline-none focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-inset aria-selected:bg-state-selected-secondary-bg aria-selected:hover:bg-state-selected-secondary-bg";

// The dependencies a line stands for: a group's, a row's, a line's one.
function dependenciesOf(line: Line): DependencyListEntry[] {
  switch (line.kind) {
    case "group":
      return line.group.rows.flatMap((row) =>
        row.nearTypes.map((near) => near.dependency),
      );
    case "row":
      return line.row.nearTypes.map((near) => near.dependency);
    case "near":
      return [line.near.dependency];
    case "more":
      return [];
  }
}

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
  ignore: ListIgnore;
};

// A group's header: its name, `· external`, and its totals; its chevron
// opens or closes it (a click elsewhere selects it). In mode Source the near type and what it does
// (`ManifestWriterTest → uses`, delta 1, D8). A group that is a node (a
// module, a view group, a package on the other side; in mode Source the
// type on the selection's side) is ignored in its tree from its context
// menu.
function GroupHeader({
  direction,
  group,
  open,
  onToggle,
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
        <FocusItem
          ignore={ignore}
          direction={direction}
          lineKey={line["data-line"]}
          ends={groupFocus(group, direction)}
        />
        <PickItem
          direction={direction}
          lineKey={line["data-line"]}
          picks={groupPicks(group, direction)}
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

// A group's Focus: the node it is in its tree (with its path, from a row's
// type below it), and the other ends of its dependencies in theirs. In mode
// Source the group is the selection's type, its rows the other side.
function groupFocus(
  group: ListGroup,
  direction: DependencyDirection,
): FocusEnd[] {
  const unique = <T extends { id: string }>(nodes: readonly T[]): T[] => [
    ...new Map(nodes.map((node) => [node.id, node])).values(),
  ];
  if (group.near !== undefined) {
    return [
      { side: "selection", nodes: [group.near] },
      {
        side: farSide(direction),
        nodes: unique(group.rows.map((row) => row.node)),
      },
    ];
  }
  if (group.node === undefined) return [];
  const node = group.node;
  const below = group.rows[0]?.node.path ?? [];
  const at = below.indexOf(node.id);
  return [
    {
      side: farSide(direction),
      nodes: [at < 0 ? node : { ...node, path: below.slice(at + 1) }],
    },
    {
      side: "selection",
      nodes: unique(
        group.rows.flatMap((row) => row.nearTypes.map((near) => near.node)),
      ),
    },
  ];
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

export type TreePickChanges = Partial<Record<PickKey, readonly string[]>>;

// The table's selected lines, for the lines' menus: their keys, the Focus
// on them all and their picks, and how to pick.
type TableSelection = {
  keys: ReadonlySet<string>;
  focus: FocusEnd[];
  picks: TreePickChanges;
  onPick: (picks: TreePickChanges) => Promise<void>;
};

const TableSelectionContext = createContext<TableSelection>({
  keys: new Set(),
  focus: [],
  picks: {},
  onPick: async () => undefined,
});

// The trees' picks of a tree side.
const PICK_KEY: Record<TreeSide, PickKey> = {
  used_by: "usedBy",
  selection: "part",
  uses: "uses",
};

// What `Pick in the trees` picks: a group's node (in mode Source the
// selection's type), a row's type, both ends of a dependency line, each in
// its tree.
function groupPicks(
  group: ListGroup,
  direction: DependencyDirection,
): TreePickChanges {
  if (group.near !== undefined) return { part: [group.near.id] };
  return group.node === undefined
    ? {}
    : { [PICK_KEY[farSide(direction)]]: [group.node.id] };
}

function rowPicks(
  row: CounterpartRow,
  direction: DependencyDirection,
): TreePickChanges {
  return { [PICK_KEY[farSide(direction)]]: [row.node.id] };
}

function nearPicks(
  near: NearType,
  direction: DependencyDirection,
): TreePickChanges {
  const end =
    direction === "outgoing" ? near.dependency.target : near.dependency.source;
  return { [PICK_KEY[farSide(direction)]]: [end.id], part: [near.node.id] };
}

function linePicks(
  line: Line,
  direction: DependencyDirection,
): TreePickChanges {
  switch (line.kind) {
    case "group":
      return groupPicks(line.group, direction);
    case "row":
      return rowPicks(line.row, direction);
    case "near":
      return nearPicks(line.near, direction);
    case "more":
      return {};
  }
}

// Several lines' picks: per tree their nodes together, each once.
function mergePicks(picks: readonly TreePickChanges[]): TreePickChanges {
  const merged: Partial<Record<PickKey, string[]>> = {};
  for (const changes of picks) {
    for (const [key, ids] of Object.entries(changes) as [
      PickKey,
      readonly string[],
    ][]) {
      merged[key] = [...new Set([...(merged[key] ?? []), ...ids])];
    }
  }
  return merged;
}

type PickItemProps = {
  direction: DependencyDirection;
  // The line's: one of several selected lines picks them all.
  lineKey: string;
  picks: TreePickChanges;
};

// `Pick in the trees` in a line's menu: makes its nodes the picks of their
// trees (see `linePicks`), which narrow the list and show in its picks
// chip, replacing those trees' picks; the third tree's picks go, as when
// picking in a tree (one direction at a time).
function PickItem({ direction, lineKey, picks }: PickItemProps) {
  const selection = use(TableSelectionContext);
  const many = selection.keys.size > 1 && selection.keys.has(lineKey);
  const chosen = many ? selection.picks : picks;
  const third = direction === "incoming" ? "uses" : "usedBy";
  return (
    <ContextMenuItem
      disabled={Object.keys(chosen).length === 0}
      onSelect={() => selection.onPick({ ...chosen, [third]: [] })}
    >
      <ListFilter />
      {many
        ? `Pick the ${selection.keys.size} selected in the trees`
        : "Pick in the trees"}
    </ContextMenuItem>
  );
}

// A type row's Focus: its type in its tree, its near types in the
// Selection tree.
function rowFocus(
  row: CounterpartRow,
  direction: DependencyDirection,
): FocusEnd[] {
  return [
    { side: farSide(direction), nodes: [row.node] },
    { side: "selection", nodes: row.nearTypes.map((near) => near.node) },
  ];
}

// A dependency line's Focus: its two ends, each in its tree.
function nearFocus(near: NearType, direction: DependencyDirection): FocusEnd[] {
  const far =
    direction === "outgoing" ? near.dependency.target : near.dependency.source;
  return [
    { side: farSide(direction), nodes: [far] },
    { side: "selection", nodes: [near.node] },
  ];
}

function lineFocus(line: Line, direction: DependencyDirection): FocusEnd[] {
  switch (line.kind) {
    case "group":
      return groupFocus(line.group, direction);
    case "row":
      return rowFocus(line.row, direction);
    case "near":
      return nearFocus(line.near, direction);
    case "more":
      return [];
  }
}

// Several lines' Focus: per tree their nodes together, each once.
function mergeFocus(focuses: readonly FocusEnd[][]): FocusEnd[] {
  const sides = new Map<TreeSide, Map<string, FocusEnd["nodes"][number]>>();
  for (const end of focuses.flat()) {
    const nodes = sides.get(end.side) ?? new Map();
    for (const node of end.nodes) nodes.set(node.id, node);
    sides.set(end.side, nodes);
  }
  return [...sides].map(([side, nodes]) => ({
    side,
    nodes: [...nodes.values()],
  }));
}

type FocusItemProps = {
  ignore: ListIgnore;
  // The list's: the view while the Focus is on.
  direction: DependencyDirection;
  // The line's: one of several selected lines focuses on them all.
  lineKey: string;
  // The line's dependencies' ends, by tree: the sources in theirs, the
  // targets in theirs.
  ends: readonly FocusEnd[];
};

// `Focus` in a row's or a dependency line's menu: the Focus on its
// dependencies, its own filter with its own badge, replacing any before.
// The source tree keeps only their sources, the target tree only their
// targets, each with the rows above. A tree whose end is a selected node is
// left as it is; disabled if that leaves nothing to focus.
function FocusItem({ ignore, direction, lineKey, ends }: FocusItemProps) {
  const { setFocus } = useDependencyFilters();
  const selection = use(TableSelectionContext);
  const many = selection.keys.size > 1 && selection.keys.has(lineKey);
  const focusable = (many ? selection.focus : ends).filter((end) =>
    end.nodes.every((node) => ignore.canIgnore(end.side, node.id)),
  );
  return (
    <ContextMenuItem
      disabled={focusable.length === 0}
      onSelect={() => setFocus(focusable, direction)}
    >
      <Crosshair />
      {many ? `Focus on the ${selection.keys.size} selected` : "Focus"}
    </ContextMenuItem>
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
      <EyeOff />
      {`Ignore nodes in ${TREE_TITLES[side]}…`}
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
  grouped: boolean;
  maxWeight: number;
  onToggle: (open: boolean) => void;
  ignore: ListIgnore;
};

// A type on the other side: its name, the context the grouping leaves to
// say, who is on the selection's side (`used by 3 types`, or the one type,
// `used by ManifestWriterTest`, which leaves nothing to open); the bar and
// its references; below, its kinds in full. Its context menu ignores the
// type in its tree, or copies it.
function CounterpartLine({
  direction,
  row,
  open,
  grouped,
  maxWeight,
  onToggle,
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
            "border-border hover:bg-state-hover min-h-[42px] py-[3px] pr-2",
            rowIndent(grouped),
            // The divider closes the row's block: under the row, or under
            // its last line when it is open.
            !open && "border-b",
            LINE_FOCUS,
          )}
        >
          <span
            role="gridcell"
            className={twMerge(
              "row-span-2 flex justify-center pt-0.5",
              row.expandable && "cursor-pointer",
            )}
            // The row's left column, down both its lines, opens or closes
            // it, as its chevron does; nothing else on the row does.
            onClick={
              row.expandable
                ? (event) => {
                    event.stopPropagation();
                    onToggle(!open);
                  }
                : undefined
            }
          >
            {row.expandable && (
              <Chevron open={open} name={row.name} onToggle={onToggle} />
            )}
          </span>
          <span
            role="gridcell"
            className="-ml-1 flex min-w-0 items-baseline gap-1.5"
          >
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
            className="text-fg-muted col-start-2 col-end-[-1] -ml-1 line-clamp-2 font-sans leading-[1.5]"
          >
            {kinds}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${row.node.text} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <FocusItem
          ignore={ignore}
          direction={direction}
          lineKey={line["data-line"]}
          ends={rowFocus(row, direction)}
        />
        <PickItem
          direction={direction}
          lineKey={line["data-line"]}
          picks={rowPicks(row, direction)}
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
  grouped: boolean;
  ignore: ListIgnore;
};

// One dependency of an open row: its role (`used by`, `uses`), the type on
// the selection's side and its package; its kinds, which start at the same
// place on every line (a grid); its references. Its context menu ignores
// either end in its tree (the Selection tree, the other side's), and copies
// the dependency.
function NearTypeLine({
  direction,
  near,
  last,
  grouped,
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
            "hover:bg-state-hover grid min-h-[26px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(40px,auto)] items-center gap-x-3 py-0.5 pr-2",
            lineIndent(grouped),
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
        <FocusItem
          ignore={ignore}
          direction={direction}
          lineKey={line["data-line"]}
          ends={nearFocus(near, direction)}
        />
        <PickItem
          direction={direction}
          lineKey={line["data-line"]}
          picks={nearPicks(near, direction)}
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
