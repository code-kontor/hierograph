import { useQueries, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Crosshair,
  ListChevronsDownUp,
  ListChevronsUpDown,
  X,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { type Gesture, GesturesHelp } from "@/design-system/graph/GesturesHelp";
import { treeNodeKind, treeNodeLabel } from "@/design-system/graph/treeLabels";
import { Pane } from "@/design-system/layout/Pane";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/design-system/ui/popover";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/design-system/ui/tabs";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { VIEW_STATE } from "@/frame/history";
import { hierarchyTreeRootQueryOptions } from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";

import {
  constrainsSet,
  type DependencyFilters,
  focusesSet,
  listFilters,
  type ServerFilter,
  setSides,
  toServerFilter,
  TREE_SIDES,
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
import { DependencyTable, GroupingMenu, SideSwitch } from "./DependencyTable";
import {
  selectionName,
  useChooseDirection,
  useDirection,
  useDirectionMode,
  useDirectionSizes,
} from "./DependencyTrees";
import { useListState } from "./listState";
import { type PickKey, useDependencyTreePicks, useSetPicks } from "./picks";
import {
  DEPENDENCY_GROUP_LIMIT,
  type DependencyDirection,
  dependencyEmptyHintQueryOptions,
  type DependencyEnd,
  dependencyListQueryOptions,
  type DependencyPicks,
  dependencySetQueryOptions,
  ignoreMarkQueryOptions,
} from "./queries";
import { useSelfReferences } from "./selfReferences";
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
  "The selection's dependencies, narrowed by the picks in the trees and the filters: one row per type at their source or their target, with all its references by kind and, as a bar, by kind group; in groups by module, by package, or none. A row opens to the dependencies it stands for, one per type at the other end.";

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
    keys: "Source, Target",
    action: "Which end's types are the rows",
  },
  {
    keys: "Group ⌄",
    action: "The rows by module, by package, or none",
  },
  { keys: "Hover a bar", action: "Its kind groups and their kinds" },
  {
    keys: "Click a row or line",
    action:
      "Select it: the trees fade what its dependencies don't run through; again, or Esc: unselect",
  },
  {
    keys: "⌘-click, Shift-click",
    action:
      "Add a line to the selection or take it out; select the lines between",
  },
  {
    keys: "Right-click a row",
    action:
      "Focus on its dependencies, pick its nodes in the trees, or copy the type or the dependency",
  },
  { keys: "↑ ↓ ← → Home End", action: "Move, open, close in the list" },
];

function isListTab(value: unknown): value is DependencyListTab {
  return (DEPENDENCY_LIST_TABS as readonly unknown[]).includes(value);
}

// The pane below the dependency trees (#77): the selection's type-level
// dependencies, a tab each for the incoming and the outgoing ones, each
// narrowed by the picks in the trees on its side, as a grouped table. The tab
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
      ...VIEW_STATE,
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
  // What the other tab's side tree holds: its picks and ignored nodes
  // narrow only that tab's list (WP3), so they aren't lost here.
  const elsewhereOf = (direction: DependencyDirection): Elsewhere | null => {
    const other = direction === "incoming" ? "outgoing" : "incoming";
    const pickCount =
      direction === "incoming" ? picks.uses.length : picks.usedBy.length;
    const ignoredCount =
      filterState.filters.trees[direction === "incoming" ? "uses" : "used_by"]
        .ignoredIds.length;
    const parts = [
      pickCount > 0 && `${pickCount} ${pickCount === 1 ? "pick" : "picks"}`,
      ignoredCount > 0 && `${ignoredCount} ignored`,
    ].filter(Boolean);
    if (parts.length === 0) return null;
    const tab = TAB_LABELS[other];
    const name = other === "incoming" ? "Incoming" : "Outgoing";
    return {
      text: `+${parts.join(", ")} on ${name}`,
      tab,
      onShow: () => select(other),
    };
  };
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
        // A new selection starts afresh; a new narrowing or filter keeps
        // the list, and with it an open pick list.
        key={selectedIds.join(",")}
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
        elsewhere={shown.length === 2 ? elsewhereOf(direction) : null}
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
  const self = useSelfReferences();
  const otherName = direction === "incoming" ? "outgoing" : "incoming";
  const sentence =
    self === "only"
      ? "Nothing in this selection depends on anything in it."
      : direction === "incoming"
        ? "Nothing depends on this selection."
        : self === "include"
          ? "This selection depends on nothing."
          : "This selection depends on nothing outside it.";
  return (
    <section
      aria-label={TAB_LABELS[direction]}
      className="flex flex-col items-start gap-2 py-3 text-[13px]"
    >
      <p className="text-fg">{sentence}</p>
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

// Changes the picks of one or more trees at once, a history step (`step`).
type SetPicks = (
  changes: Partial<Record<PickKey, readonly string[]>>,
  step: string,
) => Promise<void>;

type DependencyListProps = {
  title: string;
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
  // Picks and ignores that narrow the other tab's list only, and the way
  // there (`null`: none, or no other tab).
  elsewhere: Elsewhere | null;
};

// What narrows only the other tab's list: `+1 pick, 1 ignored on
// Outgoing`.
type Elsewhere = { text: string; tab: string; onShow: () => Promise<void> };

// One direction's list as the grouped table; above it the count (`183 of
// 241 dependencies` while picks narrow it), at most two chips, the picks
// and the filters that narrow it, Expand all, Collapse all, the side whose
// types are the rows, and their grouping. A set too large to group isn't listed: a message says why and
// how to narrow it.
function DependencyList({
  title,
  scope,
  selectionIds,
  direction,
  picks,
  filter,
  filterState,
  treePicks,
  unpicked,
  onSetPicks,
  elsewhere,
}: DependencyListProps) {
  const self = useSelfReferences();
  // The whole list at once, for the grouped table (#106).
  const all = useQuery(
    dependencyListQueryOptions(
      scope,
      selectionIds,
      self,
      direction,
      picks,
      filter,
    ),
  );
  const tooMany = (all.data?.total ?? 0) > DEPENDENCY_GROUP_LIMIT;
  // Side, grouping, sort, and the open groups and rows (all closed to start with,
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
  const set = useQuery(dependencySetQueryOptions(scope, selectionIds, self));
  const selection = set.data ? selectionName(set.data.selection) : "…";
  const table =
    all.data && !tooMany
      ? dependencyTable(
          all.data.dependencies,
          preferences.side,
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
  const data = all.data;
  const name = (id: string) => {
    const node = data?.picked.get(id);
    if (!node) return "…";
    return treeNodeKind(node.type, node.text) === "type"
      ? simpleName(node)
      : treeNodeLabel(node.type, node.text, undefined);
  };
  const fullName = (id: string) => data?.picked.get(id)?.text ?? "…";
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
        {focusesSet(filterState.filters, direction) && (
          <FocusChip
            scope={scope}
            direction={direction}
            filterState={filterState}
          />
        )}
        {elsewhere !== null && (
          <button
            type="button"
            title={`Show the ${elsewhere.tab.toLowerCase()}`}
            onClick={elsewhere.onShow}
            className="text-fg-muted hover:text-fg focus-visible:ring-ring shrink-0 rounded-[4px] px-1 text-[12px] underline-offset-2 outline-none hover:underline focus-visible:ring-2"
          >
            {elsewhere.text}
          </button>
        )}
        <span className="flex-1" />
        {table && expandable && (
          <>
            <ListButton
              label={`Expand all ${title.toLowerCase()}`}
              title="Expand all: the groups, then the rows"
              onClick={() => setExpansion(expandAll(table, expansion))}
            >
              <ListChevronsUpDown className="size-3.5" />
            </ListButton>
            <ListButton
              label={`Collapse all ${title.toLowerCase()}`}
              title="Collapse all: the rows, then the groups"
              onClick={() => setExpansion(collapseAll(table, expansion))}
            >
              <ListChevronsDownUp className="size-3.5" />
            </ListButton>
          </>
        )}
        {table && data && data.total > 0 && (
          <>
            <SideSwitch
              side={preferences.side}
              onChange={(side) => setPreferences({ ...preferences, side })}
            />
            <GroupingMenu
              grouping={preferences.grouping}
              onChange={(grouping) =>
                setPreferences({ ...preferences, grouping })
              }
            />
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
      {table && all.data && all.data.total > 0 && (
        <DependencyTable
          title={title}
          direction={direction}
          side={preferences.side}
          selection={selection}
          table={table}
          sort={preferences.sort}
          expansion={expansion}
          onExpansion={setExpansion}
          onSort={(sort) => setPreferences({ ...preferences, sort })}
          onPick={onSetPicks}
        />
      )}
      {tooMany && data && <TooMany direction={direction} total={data.total} />}
    </section>
  );
}

type TooManyProps = {
  direction: DependencyDirection;
  total: number;
};

// In place of a list too large to group: why there is none, and how to get
// one. The count line above still counts the set.
function TooMany({ direction, total }: TooManyProps) {
  return (
    <div className="flex flex-col items-start gap-1 py-3 text-[13px]">
      <p className="text-fg">
        {`The ${total} ${direction} dependencies are too many to list.`}
      </p>
      <p className="text-fg-muted text-[12px]">
        {`The list groups at most ${DEPENDENCY_GROUP_LIMIT} dependencies. Pick or ignore nodes in the trees, or filter by kind, to narrow it.`}
      </p>
    </div>
  );
}

// A small icon button of the count line: Expand all, Collapse all.
type PageButtonProps = {
  label: string;
  // Its tooltip, if any.
  title?: string;
  onClick: () => void;
  children: ReactNode;
};

function ListButton({ label, title, onClick, children }: PageButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className="hover:bg-state-hover focus-visible:ring-ring flex size-6 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2"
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
  // What the chip stands for, in words: `Pick: graphstore (Uses)`, `3
  // picks`; its accessible name starts with it.
  text: ReactNode;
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

// The shape of both chips over the list (#99): one item by name, `Pick:
// graphstore (Uses) ×`, several by their number, `4 picks ×` (WP3). The
// label opens a popover titled `heading` that lists what the chip holds
// (`children`); the × drops it all.
function SummaryChip({
  text,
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
            className="hover:bg-state-hover focus-visible:ring-ring flex h-full min-w-0 items-center gap-1 rounded-l-[3px] pr-0.5 pl-1.5 whitespace-nowrap outline-none focus-visible:ring-2"
          >
            {text}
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

// The picks that narrow the list, those of its two trees together: `Pick:
// graphstore (Uses) ×`, `4 picks ×`. The label lists them by tree, each to drop; the × drops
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
      n === 1 ? "Drop the pick" : `Drop ${n} picks`,
    );
  };
  const dropOne = async (tree: TreePicks, id: string) => {
    if (n === 1) setOpen(false);
    await onSetPicks(
      { [tree.key]: tree.ids.filter((pick) => pick !== id) },
      `Unpick ${nameOf(id)} in ${tree.role}`,
    );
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
  const single = n === 1 ? treePicks[0] : undefined;
  const text = single ? (
    <ChipWords role="Pick" value={nameOf(single.ids[0])} where={single.role} />
  ) : (
    <ChipCount count={n} noun="picks" />
  );
  return (
    <SummaryChip
      text={text}
      label={
        single
          ? `Pick: ${nameOf(single.ids[0])} (${single.role}) narrows the ${direction} dependencies`
          : `${n} picks narrow the ${direction} dependencies`
      }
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

// A name in a chip, at most this long; the middle gives way.
const CHIP_NAME_LENGTH = 28;

// `text` shortened in the middle to `max` characters: its start and its
// end, the part that tells similar names apart.
function middleTruncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

type ChipWordsProps = {
  role: string;
  value: string;
  // The tree it is in, if any.
  where: string | undefined;
};

// One item in a chip: `Pick: hierograph-graphstore (Uses)`, the name in
// monospace, shortened in the middle.
function ChipWords({ role, value, where }: ChipWordsProps) {
  return (
    <>
      <span className="text-fg-muted shrink-0">{role}:</span>
      <span className="font-mono">
        {middleTruncate(value, CHIP_NAME_LENGTH)}
      </span>
      {where !== undefined && (
        <span className="text-fg-muted shrink-0">({where})</span>
      )}
    </>
  );
}

type ChipCountProps = {
  count: number;
  noun: string;
  // What they are, if they differ: `1 ignored, kinds`.
  parts?: string;
};

// Several items in a chip: `3 picks`, `2 filters: 1 ignored, kinds`.
function ChipCount({ count, noun, parts }: ChipCountProps) {
  return (
    <>
      <span className="font-mono tabular-nums">{count}</span>
      <span className="text-fg-muted">
        {parts === undefined || parts === "" ? noun : `${noun}: ${parts}`}
      </span>
    </>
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
// (`a.b.Outer$Inner` → `Outer.Inner`).
function simpleName(end: DependencyEnd): string {
  return end.text.slice(end.text.lastIndexOf(".") + 1).replaceAll("$", ".");
}

// A module by its artifact id, as the trees name it (`io.hierograph:server:
// 0.4.0` → `server`); External Types as it is.
function moduleName(key: string): string {
  return treeNodeLabel("java.module", key, undefined);
}

type FocusChipProps = {
  scope: GraphScope;
  direction: DependencyDirection;
  filterState: DependencyFiltersState;
};

// The Focus's own badge, after the filters (#106): `Focus: OrderController
// → Order ×`, the focused nodes of the list's two trees, its source's then
// its target's (several in a tree by their number). Its tooltip names them
// by tree, the third tree's too; the × drops the Focus, nothing else.
function FocusChip({ scope, direction, filterState }: FocusChipProps) {
  const { filters, setFocus } = filterState;
  const sides = setSides(direction);
  const focused = TREE_SIDES.filter((side) => filters.focus[side].length > 0);
  const ids = focused.flatMap((side) => filters.focus[side]);
  const nodes = useQueries({
    queries: ids.map((id) => ignoreMarkQueryOptions(scope, id)),
  });
  const nameOf = (id: string) => {
    const node = nodes[ids.indexOf(id)]?.data;
    return node ? markedNodeName(node) : "…";
  };
  const namesOf = (side: TreeSide) => {
    const sideIds = filters.focus[side];
    return sideIds.length === 1
      ? nameOf(sideIds[0])
      : `${sideIds.length} nodes`;
  };
  const label = [sides.source, sides.target]
    .filter((side) => filters.focus[side].length > 0)
    .map(namesOf)
    .join(" → ");
  const title = focused
    .map(
      (side) =>
        `${TREE_TITLES[side]}: ${filters.focus[side].map(nameOf).join(", ")}`,
    )
    .join("\n");
  return (
    <span className={CHIP_CLASS_NAME}>
      <span
        role="status"
        aria-label={`Focus on the ${direction} dependencies: ${label}`}
        title={title}
        className="flex h-full min-w-0 items-center gap-1 pr-0.5 pl-1.5"
      >
        <Crosshair aria-hidden className="size-3 shrink-0" />
        <span className="text-fg-muted shrink-0">Focus</span>
        <span className="min-w-0 truncate font-mono">{label}</span>
      </span>
      <button
        type="button"
        aria-label="Drop the focus"
        title="Drop the focus"
        onClick={() => setFocus(null)}
        className="hover:bg-state-hover focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-r-[3px] outline-none focus-visible:ring-2"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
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
  // The chip's words while it is the only filter: `Ignored`, `External
  // Types`, `Uses`; `Kinds`, `12 of 16`.
  chip: { role: string; value: string; where: string | undefined };
  // The nodes it ignores (none: the kind filter).
  ignored: number;
  label: string;
  drop: () => Promise<void>;
};

// The filter's chip as one line of text.
function entryText(entry: FilterEntry): string {
  return `${entry.role}: ${entry.value}${entry.suffix === undefined ? "" : ` ${entry.suffix}`}`;
}

// The filters that narrow a tab's list, after its picks chip (see
// `listFilters`): `Ignored: External Types (Uses) ×`, `Kinds: 12 of 16 ×`,
// `2 filters: 1 ignored, kinds ×`. The label lists them, each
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
    chip: {
      role: "Kinds",
      value:
        graphKinds === undefined
          ? `${kinds.length}`
          : `${kinds.length} of ${graphKinds.length}`,
      where: undefined,
    },
    ignored: 0,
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
  const ignoredNodes = entries.reduce((sum, entry) => sum + entry.ignored, 0);
  const parts = [
    ignoredNodes > 0 && `${ignoredNodes} ignored`,
    entries.some((entry) => entry.key === "kinds") && "kinds",
  ]
    .filter(Boolean)
    .join(", ");
  const single = n === 1 ? entries[0].chip : undefined;
  const text = single ? (
    <ChipWords role={single.role} value={single.value} where={single.where} />
  ) : (
    <ChipCount count={n} noun="filters" parts={parts} />
  );
  const words = single
    ? `${single.role}: ${single.value}${single.where === undefined ? "" : ` (${single.where})`}`
    : `${n} filters: ${parts}`;
  return (
    <SummaryChip
      text={text}
      label={`${words} on the ${direction} dependencies`}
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
    chip: {
      role: "Ignored",
      value:
        ignored.length === 1
          ? node
            ? markedNodeName(node)
            : "…"
          : `${ignored.length} nodes`,
      where: title,
    },
    ignored: ignored.length,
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
      useSelfReferences(),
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
