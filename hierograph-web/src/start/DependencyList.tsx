import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  ListChevronsDownUp,
  ListChevronsUpDown,
  X,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";

import { type Gesture, GesturesHelp } from "@/design-system/graph/GesturesHelp";
import { treeNodeKind, treeNodeLabel } from "@/design-system/graph/treeLabels";
import { Pane } from "@/design-system/layout/Pane";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/design-system/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/design-system/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/design-system/ui/table";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/design-system/ui/tabs";
import { CopyDependencySubmenu } from "@/frame/CopyMenu";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { hierarchyTreeRootQueryOptions } from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";

import {
  constrainsSet,
  type DependencyFilters,
  filterKey,
  listFilters,
  rowKinds,
  type ServerFilter,
  setSides,
  toServerFilter,
  TREE_TITLES,
  type TreeSide,
} from "./dependencyFilters";
import {
  collapseAll,
  dependencyTable,
  expandAll,
  hasExpandableRows,
} from "./dependencyGroups";
import { kindLabel, kindsSummary } from "./dependencyKinds";
import { DependencyTable, GroupingMenu } from "./DependencyTable";
import {
  selectionName,
  useChooseDirection,
  useDirection,
  useDirectionMode,
  useDirectionSizes,
  useSelectNodes,
} from "./DependencyTrees";
import { useListState } from "./listState";
import { type PickKey, useDependencyTreePicks, useSetPicks } from "./picks";
import {
  DEPENDENCY_GROUP_LIMIT,
  DEPENDENCY_PAGE_SIZE,
  type DependencyDirection,
  dependencyEmptyHintQueryOptions,
  type DependencyEnd,
  type DependencyListEnd,
  type DependencyListEntry,
  type DependencyPicks,
  dependencySetPageQueryOptions,
  dependencySetQueryOptions,
} from "./queries";
import { markedNodeName, removedText, TextButton } from "./TreeFilter";
import {
  type DependencyFiltersState,
  useDependencyFilters,
  useIgnoredDependencies,
  useTreeMarks,
} from "./useDependencyFilters";
import { useListIgnore } from "./useListIgnore";

// The start page's params the list reads (see the start route).
type DependencyListSearch = {
  dependency_list_direction?: unknown;
};

// The list's tabs, in order. The id is the `dependency_list_direction` URL
// parameter (validated by the route); without one the first tab shows.
export const DEPENDENCY_LIST_TABS = ["incoming", "outgoing"] as const;
type DependencyListTab = (typeof DEPENDENCY_LIST_TABS)[number];

const TAB_LABELS: Record<DependencyListTab, string> = {
  incoming: "Incoming dependencies",
  outgoing: "Outgoing dependencies",
};

// What the list shows, in the pane's `?`.
export const DEPENDENCY_LIST_LEGEND =
  "The selection's dependencies, narrowed by the picks in the trees and the filters: one row per type on the other side, with all its references by kind and, as a bar, by kind group; in groups by module, by package, or none. A row opens to the dependencies it stands for, one per type of the selection.";

// The gestures of the list, in the pane's `?`.
export const DEPENDENCY_LIST_GESTURES: Gesture[] = [
  { keys: "Pick in a tree", action: "Narrow the list to it, as a chip" },
  { keys: "Click a chip", action: "List what it holds; drop one or all" },
  {
    keys: "Click the × of a chip",
    action: "Drop the picks, or clear the filters",
  },
  { keys: "Click a row's ›", action: "Its dependencies, type by type" },
  {
    keys: "Expand all, Collapse all",
    action: "Open the groups, then the rows; close in reverse",
  },
  { keys: "Click the header's name", action: "Sort by name; again: reverse" },
  { keys: "Click References", action: "Sort by them; again: reverse" },
  {
    keys: "Group ⌄",
    action: "By module, package, none, or the selection's types",
  },
  { keys: "Hover a bar", action: "Its kind groups and their kinds" },
  {
    keys: "Right-click a row",
    action: "Select, ignore in its tree, or copy the type or the dependency",
  },
  { keys: "↑ ↓ ← → Home End", action: "Move, open, close in the list" },
];

function isListTab(value: unknown): value is DependencyListTab {
  return (DEPENDENCY_LIST_TABS as readonly unknown[]).includes(value);
}

// The pane below the dependency trees (#77): the selection's type-level
// dependencies, a tab each for the incoming and the outgoing ones, each
// narrowed by the picks in the trees on its side, a page at a time. The tab
// is navigation state (`dependency_list_direction=`), so a link can open one;
// switching replaces the history entry, and the first tab leaves no param
// behind.
export function DependencyListPane() {
  const scope = useGraphScope();
  const search: DependencyListSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  const picks = useDependencyTreePicks();
  // With one direction shown, only its tab.
  const view = useDirection();
  const mode = view.mode;
  const sizes = useDirectionSizes();
  const choose = useChooseDirection();
  // A chosen view whose set is empty without any filter stays; its list
  // says so and offers the other side.
  const emptyChosen =
    view.chosen && mode !== "both" && sizes.unfiltered?.[mode] === 0;
  const shown = DEPENDENCY_LIST_TABS.filter(
    (id) => mode === "both" || id === mode,
  );
  const tab =
    mode !== "both"
      ? mode
      : isListTab(search.dependency_list_direction)
        ? search.dependency_list_direction
        : DEPENDENCY_LIST_TABS[0];
  const select = async (value: string) => {
    if (!isListTab(value)) return;
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        dependency_list_direction:
          value === DEPENDENCY_LIST_TABS[0] ? undefined : value,
      }),
      replace: true,
    } as never);
  };
  const selectedIds = useSelectedIds();
  const incoming: DependencyPicks = {
    source: picks.usedBy,
    target: picks.part,
  };
  const outgoing: DependencyPicks = { source: picks.part, target: picks.uses };
  const triggers = shown.map((id) => <ListTabTrigger key={id} id={id} />);
  // The picks that narrow each tab: those of its two trees, by tree, in
  // the trees' order.
  const picksOf = (role: string, key: PickKey): TreePicks[] =>
    picks[key].length > 0 ? [{ role, key, ids: picks[key] }] : [];
  const narrowingPicks: Record<DependencyDirection, TreePicks[]> = {
    incoming: [
      ...picksOf("Used by", "usedBy"),
      ...picksOf("Selection", "part"),
    ],
    outgoing: [...picksOf("Selection", "part"), ...picksOf("Uses", "uses")],
  };
  const setPicks = useSetPicks();
  const filterState = useDependencyFilters();
  const list = (direction: DependencyDirection, narrowing: DependencyPicks) => {
    const filter = toServerFilter(filterState.filters, direction);
    if (emptyChosen && direction === mode) {
      const other = direction === "incoming" ? "outgoing" : "incoming";
      return (
        <ChosenViewEmpty
          direction={direction}
          other={sizes.filtered?.[other]}
          onShow={() => choose(other)}
        />
      );
    }
    return selectedIds === undefined || !scope ? (
      <Hint>Select a node in the hierarchy to list its dependencies.</Hint>
    ) : (
      <DependencyList
        // A new selection starts afresh; a new narrowing or filter on the
        // first page (the list stays, and with it an open pick list).
        key={selectedIds.join(",")}
        pageKey={`${narrowing.source ?? ""}|${narrowing.target ?? ""}|${filterKey(filter)}`}
        title={TAB_LABELS[direction]}
        scope={scope}
        selectionIds={selectedIds}
        direction={direction}
        picks={narrowing}
        filter={filter}
        filterState={filterState}
        treePicks={narrowingPicks[direction]}
        // Narrowed by picks: the size of the set without them, under the
        // filters, as the direction switch shows it.
        unpicked={
          narrowingPicks[direction].length > 0
            ? sizes.filtered?.[direction]
            : undefined
        }
        onSetPicks={setPicks}
      />
    );
  };
  return (
    <Tabs value={tab} onValueChange={select} className="h-full">
      <Pane
        title="Dependency list"
        toolbar={
          <GesturesHelp
            label="Dependency list help"
            gestures={DEPENDENCY_LIST_GESTURES}
            legend={DEPENDENCY_LIST_LEGEND}
          />
        }
        titleBar={
          // A single tab has no sibling to switch to: a plain heading.
          shown.length === 1 ? (
            <h2 className="text-muted-foreground flex h-full items-center px-3 font-mono text-[12px] tracking-[0.06em] uppercase">
              {TAB_LABELS[tab]}
            </h2>
          ) : (
            <TabsList className="h-full">{triggers}</TabsList>
          )
        }
        // No padding at the top of the scrolling body: the table's sticky
        // headers stop at its padding edge, and rows would show above them.
        // The content keeps the room instead, and scrolls it away.
        bodyClassName="pt-0"
      >
        <TabsContent value="incoming" className="pt-3">
          {list("incoming", incoming)}
        </TabsContent>
        <TabsContent value="outgoing" className="pt-3">
          {list("outgoing", outgoing)}
        </TabsContent>
      </Pane>
    </Tabs>
  );
}

type ChosenViewEmptyProps = {
  direction: DependencyDirection;
  // The other set's size under the filters (`undefined` while loading).
  other: number | undefined;
  onShow: () => Promise<void>;
};

// A chosen view without dependencies: what it lacks, and the way to the
// other side when that has any.
function ChosenViewEmpty({ direction, other, onShow }: ChosenViewEmptyProps) {
  const otherName = direction === "incoming" ? "outgoing" : "incoming";
  return (
    <section
      aria-label={TAB_LABELS[direction]}
      className="flex flex-col items-start gap-2 py-3 text-[13px]"
    >
      <p className="text-fg">
        {direction === "incoming"
          ? "Nothing depends on this selection."
          : "This selection depends on nothing outside it."}
      </p>
      {other !== undefined && other > 0 && (
        <EmptyStateButton primary onClick={onShow}>
          {`Show ${other} ${otherName} ${other === 1 ? "dependency" : "dependencies"}`}
        </EmptyStateButton>
      )}
    </section>
  );
}

type ListTabTriggerProps = {
  id: DependencyListTab;
};

function ListTabTrigger({ id }: ListTabTriggerProps) {
  return <TabsTrigger value={id}>{TAB_LABELS[id]}</TabsTrigger>;
}

type HintProps = {
  children: ReactNode;
};

function Hint({ children }: HintProps) {
  return <p className="text-fg-muted text-[13px]">{children}</p>;
}

// A tree's picks that narrow a list: its name, its URL param, the nodes in
// the order of the param.
type TreePicks = { role: string; key: PickKey; ids: string[] };

// Changes the picks of one or more trees at once.
type SetPicks = (
  changes: Partial<Record<PickKey, readonly string[]>>,
) => Promise<void>;

type DependencyListProps = {
  title: string;
  // A change of it puts the list back on its first page.
  pageKey: string;
  scope: GraphScope;
  selectionIds: string[];
  direction: DependencyDirection;
  picks: DependencyPicks;
  // The set's dependency filter (`null` without).
  filter: ServerFilter | null;
  filterState: DependencyFiltersState;
  // The picks that narrow the list, by tree (none: `[]`).
  treePicks: TreePicks[];
  // The set's size without the picks, while picks narrow the list
  // (`undefined` otherwise, and while it loads).
  unpicked: number | undefined;
  onSetPicks: SetPicks;
};

// One direction's list as a table: source, target, and the number of
// references; above it the count (`183 of 241 dependencies` while picks
// narrow it), at most two chips, the picks and the filters that narrow it,
// and the paging.
function DependencyList({
  title,
  pageKey,
  scope,
  selectionIds,
  direction,
  picks,
  filter,
  filterState,
  treePicks,
  unpicked,
  onSetPicks,
}: DependencyListProps) {
  const select = useSelectNodes(scope);
  const ignore = useListIgnore(scope, selectionIds);
  // The page, for the narrowing and filter it was chosen under.
  const [paging, setPaging] = useState({ key: pageKey, page: 1 });
  const page = paging.key === pageKey ? paging.page : 1;
  const setPage = (next: number) => setPaging({ key: pageKey, page: next });
  // The whole list at once, for the grouped table (#106); a list too long to
  // group is listed a page at a time, as before.
  const all = useQuery(
    dependencySetPageQueryOptions(
      scope,
      selectionIds,
      direction,
      picks,
      1,
      filter,
      DEPENDENCY_GROUP_LIMIT,
    ),
  );
  const tooMany = (all.data?.total ?? 0) > DEPENDENCY_GROUP_LIMIT;
  const paged = useQuery({
    ...dependencySetPageQueryOptions(
      scope,
      selectionIds,
      direction,
      picks,
      page,
      filter,
    ),
    enabled: tooMany,
  });
  // Grouping, sort, and the open groups and rows (all closed to start with,
  // an overview of the groups): in the URL.
  const { preferences, setPreferences, expansion, setExpansion } =
    useListState(direction);
  // The modules in the order the dependency trees list them: the hierarchy
  // tree's top level, in dependency order (the trees' cached query).
  const order = useQuery(hierarchyTreeRootQueryOptions(scope));
  const tops = (order.data?.nodes ?? []).map((node) => node.text);
  const { filters } = filterState;
  // The selection as the trees' panel title names it (their cached query),
  // for the column header.
  const set = useQuery(dependencySetQueryOptions(scope, selectionIds));
  const selection = set.data ? selectionName(set.data.selection) : "…";
  const table =
    all.data && !tooMany
      ? dependencyTable(
          all.data.dependencies,
          direction,
          filters.kinds,
          preferences.grouping,
          preferences.sort,
          moduleName,
          tops,
        )
      : undefined;
  // Without groups and without a row that opens, nothing to expand.
  const expandable =
    table !== undefined && (table.headers || hasExpandableRows(table));
  const data = tooMany ? paged.data : all.data;
  const name = (id: string) => {
    const node = data?.picked.get(id);
    if (!node) return "…";
    return treeNodeKind(node.type, node.text) === "type"
      ? simpleName(node)
      : treeNodeLabel(node.type, node.text, undefined);
  };
  const fullName = (id: string) => data?.picked.get(id)?.text ?? "…";
  const cols = COLUMN_WIDTHS.map((width, index) => (
    // The columns have no identity but their place.
    <col key={index} style={{ width: `${width}%` }} />
  ));
  const first = (page - 1) * DEPENDENCY_PAGE_SIZE + 1;
  const last = data ? first + data.dependencies.length - 1 : first;
  // Grouped by the selection's types: outgoing by source, incoming by
  // target. A run of rows with the
  // same one names it on its first row only; incoming, the page is put in
  // target order first (the set comes in source order).
  const groupBy: DependencyEndKey =
    direction === "incoming" ? "target" : "source";
  const ordered =
    groupBy === "target"
      ? [...(data?.dependencies ?? [])].sort((a, b) =>
          a.target.text.localeCompare(b.target.text),
        )
      : (data?.dependencies ?? []);
  const rows = ordered.map((dependency, index, all) => (
    <DependencyRow
      key={dependency.id}
      dependency={dependency}
      kindFilter={filters.kinds}
      repeated={
        index > 0 && all[index - 1][groupBy].id === dependency[groupBy].id
          ? groupBy
          : undefined
      }
    />
  ));
  return (
    <section aria-label={title} className="@container flex flex-col">
      <div className="flex shrink-0 items-center gap-1.5 pb-1.5">
        <h3 aria-live="polite" className="text-fg-muted shrink-0 text-[12px]">
          {data ? (
            <CountLine
              total={data.total}
              unpicked={unpicked}
              references={data.references}
            />
          ) : (
            "Loading the dependencies…"
          )}
        </h3>
        {treePicks.length > 0 && (
          <PicksChip
            direction={direction}
            treePicks={treePicks}
            nameOf={name}
            fullNameOf={fullName}
            onSetPicks={onSetPicks}
          />
        )}
        <FilterChips direction={direction} filterState={filterState} />
        <span className="flex-1" />
        {tooMany && data && data.pages > 1 && (
          <>
            <span className="text-fg-muted text-[12px] tabular-nums">
              {first}–{last} of {data.total}
            </span>
            <PageButton
              label={`Previous page of ${title.toLowerCase()}`}
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft className="size-3.5" />
            </PageButton>
            <PageButton
              label={`Next page of ${title.toLowerCase()}`}
              disabled={page >= data.pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight className="size-3.5" />
            </PageButton>
          </>
        )}
        {table && expandable && (
          <>
            <PageButton
              label={`Expand all ${title.toLowerCase()}`}
              title="Expand all: the groups, then the rows"
              onClick={() => setExpansion(expandAll(table, expansion))}
            >
              <ListChevronsUpDown className="size-3.5" />
            </PageButton>
            <PageButton
              label={`Collapse all ${title.toLowerCase()}`}
              title="Collapse all: the rows, then the groups"
              onClick={() => setExpansion(collapseAll(table, expansion))}
            >
              <ListChevronsDownUp className="size-3.5" />
            </PageButton>
          </>
        )}
        {data && data.total > 0 && (
          <GroupingMenu
            grouping={preferences.grouping}
            direction={direction}
            disabledReason={tooMany ? TOO_MANY : undefined}
            onChange={(grouping) =>
              setPreferences({ ...preferences, grouping })
            }
          />
        )}
      </div>
      {data && data.total === 0 && constrainsSet(filters, direction) && (
        <FilteredEmpty
          scope={scope}
          selectionIds={selectionIds}
          direction={direction}
          picks={picks}
          filters={filters}
          filterState={filterState}
        />
      )}
      {table && all.data && all.data.total > 0 && (
        <DependencyTable
          title={title}
          direction={direction}
          selection={selection}
          table={table}
          sort={preferences.sort}
          expansion={expansion}
          onExpansion={setExpansion}
          onSort={(sort) => setPreferences({ ...preferences, sort })}
          onSelect={(id) => select([id])}
          ignore={ignore}
        />
      )}
      {tooMany && <Hint>{TOO_MANY}</Hint>}
      {tooMany && data && data.total > 0 && (
        <Table aria-label={title} className="w-full table-fixed text-[12px]">
          <colgroup>{cols}</colgroup>
          <TableHeader className="bg-transparent">
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead>Target</TableHead>
              <TableHead title="What the references are, by kind, the most frequent first">
                Kind
              </TableHead>
              <TableHead
                className="text-right"
                title="Individual references from the source type to the target type"
              >
                References
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{rows}</TableBody>
        </Table>
      )}
    </section>
  );
}

// Why a list isn't grouped (spec §9).
const TOO_MANY =
  "Too many dependencies to group. Pick or ignore nodes to narrow the list.";

// Source, target, kind, references: the ends share most of the width.
const COLUMN_WIDTHS = [36, 36, 18, 10];

// A small icon button of the count line: paging, Expand all, Collapse all.
type PageButtonProps = {
  label: string;
  // Its tooltip, if any.
  title?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
};

function PageButton({
  label,
  title,
  disabled,
  onClick,
  children,
}: PageButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="hover:bg-state-hover focus-visible:ring-ring flex size-6 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

type CountLineProps = {
  total: number;
  unpicked: number | undefined;
  references: number;
};

// `241 dependencies · 3120 references`; while picks narrow the list,
// `183 of 241 dependencies · 1268 references`, the list's size stressed;
// the plain form when they remove nothing (delta 1, D6).
function CountLine({ total, unpicked, references }: CountLineProps) {
  const refs = `${references} ${references === 1 ? "reference" : "references"}`;
  if (unpicked === undefined || unpicked === total) {
    return `${total} ${total === 1 ? "dependency" : "dependencies"} · ${refs}`;
  }
  return (
    <>
      <span className="text-fg font-semibold">{total}</span>
      {` of ${unpicked} ${unpicked === 1 ? "dependency" : "dependencies"} · ${refs}`}
    </>
  );
}

const CHIP_CLASS_NAME =
  "border-border-strong bg-state-selected-secondary-bg text-state-selected-fg flex h-6 min-w-0 shrink-0 items-center rounded-[4px] border text-[12px]";

type SummaryChipProps = {
  // The number and its noun: `4` `picks`.
  count: number;
  noun: string;
  label: string;
  title: string;
  dropLabel: string;
  dropTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDrop: () => Promise<void>;
  // The popover's title and content.
  heading: string;
  children: ReactNode;
};

// The shape of both chips over the list (#99): `4 picks ×`, `2 filters ×`.
// The label opens a popover titled `heading` that lists what the chip holds
// (`children`); the × drops it all.
function SummaryChip({
  count,
  noun,
  label,
  title,
  dropLabel,
  dropTitle,
  open,
  onOpenChange,
  onDrop,
  heading,
  children,
}: SummaryChipProps) {
  const headingId = useId();
  return (
    <span className={CHIP_CLASS_NAME}>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={open}
            title={title}
            className="hover:bg-state-hover focus-visible:ring-ring flex h-full items-center gap-1 rounded-l-[3px] pr-0.5 pl-1.5 outline-none focus-visible:ring-2"
          >
            <span className="font-mono tabular-nums">{count}</span>
            <span className="text-fg-muted">{noun}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          role="dialog"
          aria-labelledby={headingId}
          className="w-auto max-w-sm min-w-56 p-1.5 normal-case"
          // Esc closes the list, nothing else.
          onEscapeKeyDown={(event) => event.stopPropagation()}
        >
          <h4
            id={headingId}
            className="text-fg-muted px-1.5 pt-0.5 pb-1 text-[12px] font-semibold"
          >
            {heading}
          </h4>
          {children}
        </PopoverContent>
      </Popover>
      <button
        type="button"
        aria-label={dropLabel}
        title={dropTitle}
        onClick={onDrop}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-r-[3px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

type PicksChipProps = {
  direction: DependencyDirection;
  treePicks: TreePicks[];
  // A pick's display name, and its full name.
  nameOf: (id: string) => string;
  fullNameOf: (id: string) => string;
  onSetPicks: SetPicks;
};

// The picks that narrow the list, those of its two trees together: `1 pick
// ×`, `4 picks ×`. The label lists them by tree, each to drop; the × drops
// them, the third tree's stay (they don't narrow this list).
function PicksChip({
  direction,
  treePicks,
  nameOf,
  fullNameOf,
  onSetPicks,
}: PicksChipProps) {
  const [open, setOpen] = useState(false);
  const n = treePicks.reduce((sum, tree) => sum + tree.ids.length, 0);
  const dropAll = async () => {
    setOpen(false);
    await onSetPicks(
      Object.fromEntries(treePicks.map((tree) => [tree.key, []])),
    );
  };
  const dropOne = async (tree: TreePicks, id: string) => {
    if (n === 1) setOpen(false);
    await onSetPicks({ [tree.key]: tree.ids.filter((pick) => pick !== id) });
  };
  const sections = treePicks.map((tree) => (
    <PickListSection
      key={tree.key}
      tree={tree}
      nameOf={nameOf}
      fullNameOf={fullNameOf}
      onDrop={(id) => dropOne(tree, id)}
    />
  ));
  return (
    <SummaryChip
      count={n}
      noun={n === 1 ? "pick" : "picks"}
      label={`${n} ${n === 1 ? "pick narrows" : "picks narrow"} the ${direction} dependencies`}
      title={treePicks
        .map((tree) => `${tree.role}: ${tree.ids.map(nameOf).join(", ")}`)
        .join("\n")}
      dropLabel={n === 1 ? "Drop the pick" : `Drop the ${n} picks`}
      dropTitle="Drop these picks"
      open={open}
      onOpenChange={setOpen}
      onDrop={dropAll}
      heading="Picks"
    >
      {sections}
      <div role="separator" className="bg-border my-1 h-px" />
      <TextButton onClick={dropAll}>Drop all</TextButton>
    </SummaryChip>
  );
}

type PickListSectionProps = {
  tree: TreePicks;
  nameOf: (id: string) => string;
  fullNameOf: (id: string) => string;
  onDrop: (id: string) => Promise<void>;
};

// A tree's picks in the list, under the tree's name.
function PickListSection({
  tree,
  nameOf,
  fullNameOf,
  onDrop,
}: PickListSectionProps) {
  const headingId = useId();
  const rows = tree.ids.map((id) => (
    <PickListRow
      key={id}
      name={nameOf(id)}
      fullName={fullNameOf(id)}
      onDrop={() => onDrop(id)}
    />
  ));
  return (
    <section aria-labelledby={headingId}>
      <h5
        id={headingId}
        className="text-fg-muted px-1.5 pt-1 text-[12px] font-normal"
      >
        {tree.role}
      </h5>
      <ul className="flex flex-col">{rows}</ul>
    </section>
  );
}

type PickListRowProps = {
  name: string;
  fullName: string;
  onDrop: () => Promise<void>;
};

// A pick in a chip's list: its name, its full name as the tooltip, and ×.
function PickListRow({ name, fullName, onDrop }: PickListRowProps) {
  return (
    <li className="flex items-center gap-2 pl-1.5">
      <span
        title={fullName}
        className="text-fg min-w-0 flex-1 truncate font-mono text-[12px]"
      >
        {name}
      </span>
      <button
        type="button"
        aria-label={`Drop ${name}`}
        title="Drop this pick"
        onClick={onDrop}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </li>
  );
}

// A type's name without its package, a nested type after its enclosing one
// (`a.b.Outer$Inner` → `Outer.Inner`), and its package.
function simpleName(end: DependencyEnd): string {
  return end.text.slice(end.text.lastIndexOf(".") + 1).replaceAll("$", ".");
}

function packageOf(end: DependencyEnd): string {
  const dot = end.text.lastIndexOf(".");
  return dot < 0 ? "" : end.text.slice(0, dot);
}

// Which end of a dependency a list groups by.
type DependencyEndKey = "source" | "target";

type DependencyRowProps = {
  dependency: DependencyListEntry;
  // The kind filter (`null` without): the row shows only those kinds and
  // their references.
  kindFilter: string[] | null;
  // The end the row shares with the row above: it leaves it out.
  repeated: DependencyEndKey | undefined;
};

// One dependency; its tooltip and accessible name always name both ends in
// full, whatever the cells leave out. Its context menu copies it.
function DependencyRow({
  dependency,
  repeated,
  kindFilter,
}: DependencyRowProps) {
  const { source, target } = dependency;
  const label = `${source.text} → ${target.text}`;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <DependencyRowCells
          dependency={dependency}
          repeated={repeated}
          kindFilter={kindFilter}
          label={label}
        />
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`${label} commands`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <CopyDependencySubmenu source={source} target={target} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

type DependencyRowCellsProps = DependencyRowProps &
  ComponentProps<"tr"> & {
    label: string;
  };

// The row itself; it takes the menu trigger's props and ref.
function DependencyRowCells({
  dependency,
  repeated,
  kindFilter,
  label,
  ...props
}: DependencyRowCellsProps) {
  const { source, target, weight } = dependency;
  // Under a kind filter: the kinds in it and their references.
  const { shown, references } = rowKinds(dependency.kinds, kindFilter);
  const all = references < weight ? ` (${weight} in all kinds)` : "";
  return (
    <TableRow
      aria-label={label}
      title={`${label}\n${references === 1 ? "1 reference" : `${references} references`}${all}`}
      {...props}
    >
      <EndCell end={source} repeated={repeated === "source"} />
      <EndCell end={target} repeated={repeated === "target"} />
      <TableCell className="text-fg-muted truncate font-sans">
        {kindsLabel(shown)}
      </TableCell>
      <TableCell className="text-right font-sans tabular-nums">
        {references}
      </TableCell>
    </TableRow>
  );
}

type EndCellProps = {
  end: DependencyListEnd;
  // Named on the row above: the cell stays empty.
  repeated: boolean;
};

// One end as `<module>:<package>.<Class>`, module and package subdued; when
// narrow, the module and package give way first, then the class is cut off
// too: nothing leaves the cell (the row's tooltip names both ends in full).
function EndCell({ end, repeated }: EndCellProps) {
  if (repeated) return <TableCell />;
  const package_ = packageOf(end);
  const module = end.module === undefined ? undefined : moduleName(end.module);
  return (
    <TableCell className="overflow-hidden font-mono">
      <span className="flex min-w-0">
        <span className="text-fg-muted shrink-[9999] truncate">
          {module !== undefined && `${module}:`}
          {package_ !== "" && `${package_}.`}
        </span>
        <span className="min-w-0 truncate">{simpleName(end)}</span>
      </span>
    </TableCell>
  );
}

// A module by its artifact id, as the trees name it (`io.hierograph:server:
// 0.4.0` → `server`); External Types as it is.
function moduleName(key: string): string {
  return treeNodeLabel("java.module", key, undefined);
}

// A dependency's kinds, the most frequent first: `calls 3, has type 1`.
function kindsLabel(kinds: DependencyListEntry["kinds"]): string {
  return kinds
    .map(({ kind, count }) => `${kindLabel(kind)} ${count}`)
    .join(", ");
}

type FilterChipsProps = {
  direction: DependencyDirection;
  filterState: DependencyFiltersState;
};

// What the chip row says about one filter: its chip's parts (`Kind: calls`,
// `Uses: 3 ignored`), its accessible name, and how to drop it.
type FilterEntry = {
  key: string;
  role: string;
  value: string;
  suffix: string | undefined;
  label: string;
  drop: () => Promise<void>;
};

// The filter's chip as one line of text.
function entryText(entry: FilterEntry): string {
  return `${entry.role}: ${entry.value}${entry.suffix === undefined ? "" : ` ${entry.suffix}`}`;
}

// The filters that narrow a tab's list, after its picks chip (see
// `listFilters`): `1 filter ×`, `3 filters ×`. The label lists them, each
// to drop; the × clears them. A filter of the other side's tree isn't
// counted; it stays at its column's heading.
function FilterChips({ direction, filterState }: FilterChipsProps) {
  const { filters, graphKinds, setKinds, resetMarks, clearFilters } =
    filterState;
  const [open, setOpen] = useState(false);
  const sides = setSides(direction);
  const ignored = {
    [sides.source]: useIgnoreEntry(sides.source, resetMarks),
    [sides.target]: useIgnoreEntry(sides.target, resetMarks),
  };
  const covered = listFilters(filters, direction);
  const kinds = filters.kinds ?? [];
  const kindEntry: FilterEntry = {
    key: "kinds",
    role: "Kind",
    value:
      graphKinds === undefined
        ? kinds.map(kindLabel).join(", ")
        : kindsSummary(kinds, graphKinds),
    suffix: undefined,
    label: "Drop the kind filter",
    drop: () => setKinds(null),
  };
  const entries = covered.map((filter) =>
    filter.kind === "kinds" ? kindEntry : ignored[filter.side],
  );
  if (entries.length === 0) return null;
  const n = entries.length;
  const dropOne = async (entry: FilterEntry) => {
    if (n === 1) setOpen(false);
    await entry.drop();
  };
  const clearAll = async () => {
    setOpen(false);
    await clearFilters(covered);
  };
  const rows = entries.map((entry) => (
    <FilterListRow
      key={entry.key}
      entry={entry}
      onDrop={() => dropOne(entry)}
    />
  ));
  return (
    <SummaryChip
      count={n}
      noun={n === 1 ? "filter" : "filters"}
      label={`${n} ${n === 1 ? "filter" : "filters"} on the ${direction} dependencies`}
      title={entries.map(entryText).join("\n")}
      dropLabel={n === 1 ? "Clear the filter" : `Clear the ${n} filters`}
      dropTitle="Clear these filters"
      open={open}
      onOpenChange={setOpen}
      onDrop={clearAll}
      heading="Filters"
    >
      <ul className="flex flex-col">{rows}</ul>
      <div role="separator" className="bg-border my-1 h-px" />
      <TextButton onClick={clearAll}>Clear all</TextButton>
    </SummaryChip>
  );
}

// A tree's ignored nodes as a filter: `Uses: java ignored`, or `Uses: 3
// ignored`; the dependencies they remove are in its accessible name (the
// column's button shows them). Dropping it removes every mark of the tree.
function useIgnoreEntry(
  side: TreeSide,
  resetMarks: (side: TreeSide) => Promise<void>,
): FilterEntry {
  const { marks, nodes } = useTreeMarks(side);
  const removed = useIgnoredDependencies(
    side,
    useSelectedIds(),
    useDirectionMode(),
  );
  const title = TREE_TITLES[side];
  const ignored = marks.ignoredIds;
  const node = ignored.length === 1 ? nodes?.get(ignored[0]) : undefined;
  return {
    key: side,
    role: title,
    value:
      ignored.length === 1
        ? node
          ? markedNodeName(node)
          : "…"
        : `${ignored.length}`,
    suffix: "ignored",
    label: `Reset the ignored nodes of ${title}${removedText(removed, ", which remove ")}`,
    drop: () => resetMarks(side),
  };
}

type FilterEntryTextProps = {
  entry: FilterEntry;
};

// A filter's text as its chip shows it: the role and suffix subdued, the
// value in monospace.
function FilterEntryText({ entry }: FilterEntryTextProps) {
  return (
    <>
      <span className="text-fg-muted shrink-0">{entry.role}:</span>
      <span className="truncate font-mono">{entry.value}</span>
      {entry.suffix !== undefined && (
        <span className="text-fg-muted shrink-0">{entry.suffix}</span>
      )}
    </>
  );
}

type FilterListRowProps = {
  entry: FilterEntry;
  onDrop: () => Promise<void>;
};

// A filter in the chip's list: its chip's text, and × to drop it.
function FilterListRow({ entry, onDrop }: FilterListRowProps) {
  return (
    <li className="flex items-center gap-2 pl-1.5">
      <span className="text-fg flex min-w-0 flex-1 items-center gap-1 text-[12px]">
        <FilterEntryText entry={entry} />
      </span>
      <button
        type="button"
        aria-label={entry.label}
        title="Drop this filter"
        onClick={onDrop}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </li>
  );
}

type FilteredEmptyProps = {
  scope: GraphScope;
  selectionIds: string[];
  direction: DependencyDirection;
  picks: DependencyPicks;
  filters: DependencyFilters;
  filterState: DependencyFiltersState;
};

// An empty list under filters: what the set holds without the kind filter,
// or without any filter (the picks stay), and the way back there.
function FilteredEmpty({
  scope,
  selectionIds,
  direction,
  picks,
  filters,
  filterState,
}: FilteredEmptyProps) {
  const withoutKinds = toServerFilter(filters, direction, {
    withKinds: false,
  });
  const query = useQuery(
    dependencyEmptyHintQueryOptions(
      scope,
      selectionIds,
      direction,
      picks,
      withoutKinds,
    ),
  );
  const hint = query.data;
  if (!hint) return null;
  const counts = (size: number, references: number) =>
    `${size} ${size === 1 ? "dependency" : "dependencies"} · ${references} ${references === 1 ? "reference" : "references"}`;
  const kindCase = filters.kinds !== null && hint.withoutKinds.size > 0;
  if (!kindCase && hint.withoutFilters.size === 0) return null;
  const message = `No ${direction} dependencies match the filters.`;
  return (
    <div className="flex flex-col items-start gap-2 py-3 text-[13px]">
      <p className="text-fg">{message}</p>
      <p className="text-fg-muted text-[12px]">
        {kindCase
          ? `Without the kind filter: ${counts(hint.withoutKinds.size, hint.withoutKinds.references)}.`
          : `Without filters: ${counts(hint.withoutFilters.size, hint.withoutFilters.references)}.`}
      </p>
      <div className="flex gap-2">
        {kindCase && (
          <EmptyStateButton primary onClick={() => filterState.setKinds(null)}>
            Clear kind filter
          </EmptyStateButton>
        )}
        <EmptyStateButton primary={!kindCase} onClick={filterState.clearAll}>
          Clear filters
        </EmptyStateButton>
      </div>
    </div>
  );
}

type EmptyStateButtonProps = {
  primary: boolean;
  onClick: () => Promise<void>;
  children: string;
};

function EmptyStateButton({
  primary,
  onClick,
  children,
}: EmptyStateButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        primary
          ? "focus-visible:ring-ring h-7 rounded-[5px] bg-[var(--hg-accent)] px-2.5 text-[12px] font-medium text-[var(--hg-accent-fg)] outline-none hover:bg-[var(--hg-accent-hover)] focus-visible:ring-2"
          : "border-border-strong text-fg hover:bg-state-hover focus-visible:ring-ring h-7 rounded-[5px] border px-2.5 text-[12px] outline-none focus-visible:ring-2"
      }
    >
      {children}
    </button>
  );
}
