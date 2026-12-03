import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

import { type Gesture, GesturesHelp } from "@/design-system/graph/GesturesHelp";
import { treeNodeKind, treeNodeLabel } from "@/design-system/graph/treeLabels";
import { Pane } from "@/design-system/layout/Pane";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/design-system/ui/context-menu";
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
import { useSelectedIds } from "@/hierarchy/selection";

import {
  anyFilterActive,
  constrainsSet,
  type DependencyFilters,
  filterKey,
  rowKinds,
  type ServerFilter,
  setSides,
  toServerFilter,
  TREE_TITLES,
  type TreeSide,
} from "./dependencyFilters";
import { kindLabel, kindsSummary } from "./dependencyKinds";
import {
  useChooseDirection,
  useDirection,
  useDirectionMode,
  useDirectionSizes,
} from "./DependencyTrees";
import {
  PICK_PARAMS,
  type PickKey,
  pickParam,
  useDependencyTreePicks,
} from "./picks";
import {
  DEPENDENCY_PAGE_SIZE,
  type DependencyDirection,
  dependencyEmptyHintQueryOptions,
  type DependencyEnd,
  type DependencyListEnd,
  type DependencyListEntry,
  type DependencyPicks,
  dependencySetPageQueryOptions,
} from "./queries";
import { markedNodeName, removedText, TextButton } from "./TreeFilter";
import {
  type DependencyFiltersState,
  useDependencyFilters,
  useIgnoredDependencies,
  useTreeMarks,
} from "./useDependencyFilters";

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
  "The selection's dependencies type by type, narrowed by the picks in the trees and the filters. Rows of the same selection type name it on the first only.";

// The gestures of the list, in the pane's `?`.
export const DEPENDENCY_LIST_GESTURES: Gesture[] = [
  { keys: "Pick in a tree", action: "Narrow the list to it, as a chip" },
  { keys: "Click a chip", action: "Drop the pick or the filter" },
  { keys: "Hover a row", action: "Both ends in full, its references" },
  { keys: "Right-click a row", action: "Copy the dependency" },
  { keys: "‹ ›", action: "The previous, the next page" },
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
  // The picks that narrow each tab, a chip each over its list.
  const chipsOf = (role: string, key: PickKey): ScopeChip[] =>
    picks[key].map((id) => ({ role, id, key }));
  const chips: Record<DependencyDirection, ScopeChip[]> = {
    incoming: [
      ...chipsOf("Used by", "usedBy"),
      ...chipsOf("Selection", "part"),
    ],
    outgoing: [...chipsOf("Selection", "part"), ...chipsOf("Uses", "uses")],
  };
  // Dropping a chip drops its pick, the tree's other picks stay.
  const drop = async (chip: ScopeChip) => {
    await navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [PICK_PARAMS[chip.key]]: pickParam(
          picks[chip.key].filter((id) => id !== chip.id),
        ),
      }),
      replace: true,
    } as never);
  };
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
        // A new set, narrowing or filter starts on its first page.
        key={`${selectedIds.join(",")}|${narrowing.source ?? ""}|${narrowing.target ?? ""}|${filterKey(filter)}`}
        title={TAB_LABELS[direction]}
        scope={scope}
        selectionIds={selectedIds}
        direction={direction}
        picks={narrowing}
        filter={filter}
        filterState={filterState}
        chips={chips[direction]}
        onDrop={drop}
      />
    );
  };
  return (
    <Tabs value={tab} onValueChange={select} className="h-full">
      <Pane
        title="Dependency list"
        plainHeader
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
            <h2 className="text-fg flex h-full items-center px-[14px] text-[12px] font-semibold">
              {TAB_LABELS[tab]}
            </h2>
          ) : (
            <TabsList className="h-full">{triggers}</TabsList>
          )
        }
      >
        <TabsContent value="incoming">{list("incoming", incoming)}</TabsContent>
        <TabsContent value="outgoing">{list("outgoing", outgoing)}</TabsContent>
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

// A pick that narrows a list: its role, the node, its URL param.
type ScopeChip = { role: string; id: string; key: PickKey };

type DependencyListProps = {
  title: string;
  scope: GraphScope;
  selectionIds: string[];
  direction: DependencyDirection;
  picks: DependencyPicks;
  // The set's dependency filter (`null` without).
  filter: ServerFilter | null;
  filterState: DependencyFiltersState;
  chips: ScopeChip[];
  onDrop: (chip: ScopeChip) => Promise<void>;
};

// One direction's list as a table: source, target, and the number of
// references; above it the count, the picks that narrow it (each removable)
// and the paging.
function DependencyList({
  title,
  scope,
  selectionIds,
  direction,
  picks,
  filter,
  filterState,
  chips,
  onDrop,
}: DependencyListProps) {
  const [page, setPage] = useState(1);
  const query = useQuery(
    dependencySetPageQueryOptions(
      scope,
      selectionIds,
      direction,
      picks,
      page,
      filter,
    ),
  );
  const { filters } = filterState;
  const data = query.data;
  const name = (id: string) => {
    const node = data?.picked.get(id);
    if (!node) return undefined;
    return treeNodeKind(node.type, node.text) === "type"
      ? simpleName(node)
      : treeNodeLabel(node.type, node.text, undefined);
  };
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
  const chipButtons = chips.map((chip) => (
    <ScopeChipButton
      key={`${chip.key}:${chip.id}`}
      chip={chip}
      name={name(chip.id) ?? "…"}
      onDrop={onDrop}
    />
  ));
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pb-1.5">
        <h3 aria-live="polite" className="text-fg-muted text-[12px]">
          {data
            ? `${data.total} ${data.total === 1 ? "dependency" : "dependencies"} · ${data.references} ${data.references === 1 ? "reference" : "references"}`
            : "Loading the dependencies…"}
        </h3>
        {chipButtons}
        <FilterChips direction={direction} filterState={filterState} />
        <span className="flex-1" />
        {data && data.pages > 1 && (
          <>
            <span className="text-fg-muted text-[12px] tabular-nums">
              {first}–{last} of {data.total}
            </span>
            <PageButton
              label={`Previous page of ${title.toLowerCase()} dependencies`}
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft className="size-3.5" />
            </PageButton>
            <PageButton
              label={`Next page of ${title.toLowerCase()} dependencies`}
              disabled={page >= data.pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight className="size-3.5" />
            </PageButton>
          </>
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
      {data && data.total > 0 && (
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

// Source, target, kind, references: the ends share most of the width.
const COLUMN_WIDTHS = [36, 36, 18, 10];

type PageButtonProps = {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
};

function PageButton({ label, disabled, onClick, children }: PageButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="hover:bg-state-hover focus-visible:ring-ring flex size-6 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

type ScopeChipButtonProps = {
  chip: ScopeChip;
  name: string;
  onDrop: (chip: ScopeChip) => Promise<void>;
};

// A pick narrowing the list; clicking it drops the pick.
function ScopeChipButton({ chip, name, onDrop }: ScopeChipButtonProps) {
  return (
    <button
      type="button"
      aria-label={`Drop ${chip.role.toLowerCase()} ${name}`}
      title="Drop this pick"
      onClick={() => onDrop(chip)}
      className="border-border-strong bg-state-selected-secondary-bg text-state-selected-fg hover:bg-state-hover flex h-6 items-center gap-1 rounded-[4px] border px-1.5 text-[12px]"
    >
      <span className="text-fg-muted">{chip.role}:</span>
      <span className="font-mono">{name}</span>
      <X aria-hidden className="size-3" />
    </button>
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
// narrow, the module and package give way, the class stays whole.
function EndCell({ end, repeated }: EndCellProps) {
  if (repeated) return <TableCell />;
  const package_ = packageOf(end);
  const module = end.module === undefined ? undefined : moduleName(end.module);
  return (
    <TableCell className="font-mono">
      <span className="flex min-w-0">
        <span className="text-fg-muted truncate">
          {module !== undefined && `${module}:`}
          {package_ !== "" && `${package_}.`}
        </span>
        <span className="shrink-0">{simpleName(end)}</span>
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

// The filters that narrow a tab, after its picks: the kinds, then the trees'
// ignored nodes, each a chip that drops it; then `Clear filters` while any
// filter is set, on either tab. A tree's chip shows on the tabs of its sets:
// Used by on the incoming, Uses on the outgoing, Selection on both.
function FilterChips({ direction, filterState }: FilterChipsProps) {
  const { filters, graphKinds, setKinds, resetMarks, clearAll } = filterState;
  const sides = setSides(direction);
  const trees: TreeSide[] = [sides.source, sides.target];
  const kinds = filters.kinds;
  const ignoreChips = trees
    .filter((side) => filters.trees[side].ignoredIds.length > 0)
    .map((side) => (
      <IgnoreChip key={side} side={side} onDrop={() => resetMarks(side)} />
    ));
  return (
    <>
      {kinds !== null && (
        <FilterChip
          label="Drop the kind filter"
          role="Kind"
          value={
            graphKinds === undefined
              ? kinds.map(kindLabel).join(", ")
              : kindsSummary(kinds, graphKinds)
          }
          onDrop={() => setKinds(null)}
        />
      )}
      {ignoreChips}
      {anyFilterActive(filters) && (
        <TextButton onClick={clearAll}>Clear filters</TextButton>
      )}
    </>
  );
}

type IgnoreChipProps = {
  side: TreeSide;
  onDrop: () => Promise<void>;
};

// `Uses: java ignored · 37 dependencies`, or `Uses: 3 ignored · …`: counts
// the ignored marks and the dependencies they remove, as the column's button
// does. A click removes every mark of the tree.
function IgnoreChip({ side, onDrop }: IgnoreChipProps) {
  const { marks, nodes } = useTreeMarks(side);
  const removed = useIgnoredDependencies(
    side,
    useSelectedIds(),
    useDirectionMode(),
  );
  const title = TREE_TITLES[side];
  const ignored = marks.ignoredIds;
  const node = ignored.length === 1 ? nodes?.get(ignored[0]) : undefined;
  const value =
    ignored.length === 1
      ? node
        ? markedNodeName(node)
        : "…"
      : `${ignored.length}`;
  return (
    <FilterChip
      label={`Reset the ignored nodes of ${title}`}
      role={title}
      value={value}
      suffix={`ignored${removedText(removed, " · ")}`}
      onDrop={onDrop}
    />
  );
}

type FilterChipProps = {
  label: string;
  role: string;
  value: string;
  suffix?: string;
  onDrop: () => Promise<void>;
};

// A filter narrowing the list, built like a pick's chip; clicking it drops
// the filter.
function FilterChip({ label, role, value, suffix, onDrop }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title="Drop this filter"
      onClick={onDrop}
      className="border-border-strong bg-state-selected-secondary-bg text-state-selected-fg hover:bg-state-hover flex h-6 max-w-full items-center gap-1 rounded-[4px] border px-1.5 text-[12px]"
    >
      <span className="text-fg-muted shrink-0">{role}:</span>
      <span className="truncate font-mono">{value}</span>
      {suffix && <span className="text-fg-muted shrink-0">{suffix}</span>}
      <X aria-hidden className="size-3 shrink-0" />
    </button>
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
