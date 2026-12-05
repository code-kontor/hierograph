import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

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
import { kindLabel, kindsSummary } from "./dependencyKinds";
import {
  useChooseDirection,
  useDirection,
  useDirectionMode,
  useDirectionSizes,
} from "./DependencyTrees";
import { type PickKey, useDependencyTreePicks, useSetPicks } from "./picks";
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
  {
    keys: "Click a chip with several picks or filters",
    action: "List them; drop one or all",
  },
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
  // The picks that narrow each tab, a chip per tree over its list: a tree's
  // picks are alternatives, the chips are combined.
  const chipOf = (role: string, key: PickKey): ScopeChip[] =>
    picks[key].length > 0 ? [{ role, key, ids: picks[key] }] : [];
  const chips: Record<DependencyDirection, ScopeChip[]> = {
    incoming: [...chipOf("Used by", "usedBy"), ...chipOf("Selection", "part")],
    outgoing: [...chipOf("Selection", "part"), ...chipOf("Uses", "uses")],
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
        chips={chips[direction]}
        onSetPicks={setPicks}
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

// A tree's picks that narrow a list: its role, its URL param, the nodes in
// the order of the param.
type ScopeChip = { role: string; key: PickKey; ids: string[] };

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
  chips: ScopeChip[];
  onSetPicks: (key: PickKey, ids: readonly string[]) => Promise<void>;
};

// One direction's list as a table: source, target, and the number of
// references; above it the count, the picks that narrow it (each removable)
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
  chips,
  onSetPicks,
}: DependencyListProps) {
  // The page, for the narrowing and filter it was chosen under.
  const [paging, setPaging] = useState({ key: pageKey, page: 1 });
  const page = paging.key === pageKey ? paging.page : 1;
  const setPage = (next: number) => setPaging({ key: pageKey, page: next });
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
  const chipButtons = chips.map((chip) => (
    <PickChip
      key={chip.key}
      chip={chip}
      nameOf={name}
      fullNameOf={fullName}
      onSetPicks={onSetPicks}
    />
  ));
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex shrink-0 items-center gap-1.5 pb-1.5">
        <h3 aria-live="polite" className="text-fg-muted shrink-0 text-[12px]">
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

type PickChipProps = {
  chip: ScopeChip;
  // A pick's display name, and its full name.
  nameOf: (id: string) => string;
  fullNameOf: (id: string) => string;
  onSetPicks: (key: PickKey, ids: readonly string[]) => Promise<void>;
};

const CHIP_CLASS_NAME =
  "border-border-strong bg-state-selected-secondary-bg text-state-selected-fg flex h-6 min-w-0 shrink items-center rounded-[4px] border text-[12px]";

// A tree's picks narrowing the list. One pick: `Uses: ParquetSchema ×`, a
// click drops it. Several: `Uses: 4 picked ×`, the label lists them in a
// popover, each to drop, and the × drops them all.
function PickChip({ chip, nameOf, fullNameOf, onSetPicks }: PickChipProps) {
  const [open, setOpen] = useState(false);
  // The single-pick chip takes the focus when the list closed on the last
  // but one drop.
  const refocus = useRef(false);
  const headingId = useId();
  const { role, key, ids } = chip;
  const lower = role.toLowerCase();
  if (ids.length === 1) {
    const name = nameOf(ids[0]);
    return (
      <button
        type="button"
        ref={(element) => {
          if (element && refocus.current) {
            refocus.current = false;
            element.focus();
          }
        }}
        aria-label={`Drop ${lower} ${name}`}
        title="Drop this pick"
        onClick={() => onSetPicks(key, [])}
        className={twMerge(
          CHIP_CLASS_NAME,
          "hover:bg-state-hover gap-1 px-1.5",
        )}
      >
        <span className="text-fg-muted shrink-0">{role}:</span>
        <span className="truncate font-mono">{name}</span>
        <X aria-hidden className="size-3 shrink-0" />
      </button>
    );
  }
  const dropOne = async (id: string) => {
    const rest = ids.filter((pick) => pick !== id);
    if (rest.length === 1) {
      refocus.current = true;
      setOpen(false);
    }
    await onSetPicks(key, rest);
  };
  const dropAll = async () => {
    setOpen(false);
    await onSetPicks(key, []);
  };
  const rows = ids.map((id) => (
    <PickListRow
      key={id}
      name={nameOf(id)}
      fullName={fullNameOf(id)}
      onDrop={() => dropOne(id)}
    />
  ));
  return (
    <span className={CHIP_CLASS_NAME}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${ids.length} picks in ${role}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            title={ids.map(nameOf).join("\n")}
            className="hover:bg-state-hover focus-visible:ring-ring flex h-full items-center gap-1 rounded-l-[3px] pr-0.5 pl-1.5 outline-none focus-visible:ring-2"
          >
            <span className="text-fg-muted">{role}:</span>
            <span className="font-mono tabular-nums">{ids.length}</span>
            <span className="text-fg-muted">picked</span>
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
            Picked in {role}
          </h4>
          <ul className="flex flex-col">{rows}</ul>
          <div role="separator" className="bg-border my-1 h-px" />
          <TextButton onClick={dropAll}>Drop all</TextButton>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        aria-label={`Drop the ${ids.length} picks in ${role}`}
        title="Drop the picks of this tree"
        onClick={dropAll}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-r-[3px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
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

// The filters that narrow a tab's list, as the last chip of its row (see
// `listFilters`): none, one filter's own chip (`Kind: calls ×`, a click
// drops it), or `3 filters ×`, whose label lists them in a popover, each to
// drop, and whose × clears them. A filter of the other side's tree isn't
// counted; it stays at its column's heading.
function FilterChips({ direction, filterState }: FilterChipsProps) {
  const { filters, graphKinds, setKinds, resetMarks, clearFilters } =
    filterState;
  const [open, setOpen] = useState(false);
  // The single chip takes the focus when the list closed on the last but one
  // drop.
  const refocus = useRef(false);
  const headingId = useId();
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
  if (entries.length === 1) {
    return (
      <FilterChip
        entry={entries[0]}
        buttonRef={(element) => {
          if (element && refocus.current) {
            refocus.current = false;
            element.focus();
          }
        }}
      />
    );
  }
  const dropOne = async (entry: FilterEntry) => {
    if (entries.length === 2) {
      refocus.current = true;
      setOpen(false);
    }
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
  const n = entries.length;
  return (
    <span className={CHIP_CLASS_NAME}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${n} filters on the ${direction} dependencies`}
            aria-haspopup="dialog"
            aria-expanded={open}
            title={entries.map(entryText).join("\n")}
            className="hover:bg-state-hover focus-visible:ring-ring flex h-full items-center gap-1 rounded-l-[3px] pr-0.5 pl-1.5 outline-none focus-visible:ring-2"
          >
            <span className="font-mono tabular-nums">{n}</span>
            <span className="text-fg-muted">filters</span>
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
            Filters
          </h4>
          <ul className="flex flex-col">{rows}</ul>
          <div role="separator" className="bg-border my-1 h-px" />
          <TextButton onClick={clearAll}>Clear all</TextButton>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        aria-label={`Clear the ${n} filters`}
        title="Clear these filters"
        onClick={clearAll}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-r-[3px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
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

type FilterChipProps = {
  entry: FilterEntry;
  buttonRef: (element: HTMLButtonElement | null) => void;
};

// One filter narrowing the list, built like a pick's chip; clicking it drops
// the filter.
function FilterChip({ entry, buttonRef }: FilterChipProps) {
  return (
    <button
      type="button"
      ref={buttonRef}
      aria-label={entry.label}
      title="Drop this filter"
      onClick={entry.drop}
      className={twMerge(CHIP_CLASS_NAME, "hover:bg-state-hover gap-1 px-1.5")}
    >
      <FilterEntryText entry={entry} />
      <X aria-hidden className="size-3 shrink-0" />
    </button>
  );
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
