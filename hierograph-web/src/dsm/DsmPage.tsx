import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Pane } from "@/design-system/layout/Pane";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGhostTrigger,
  DropdownMenuLabel,
} from "@/design-system/ui/dropdown-menu";
import { Message } from "@/design-system/ui/message";
import { useLocalStorage } from "@/design-system/useLocalStorage";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import {
  HierarchyTreeView,
  lineageOf,
  type TreeLevelData,
} from "@/hierarchy/HierarchyTreeView";
import {
  hierarchyDependenciesQueryOptions,
  hierarchyTreeRootQueryOptions,
} from "@/hierarchy/queries";

import { CellWidthControl } from "./CellWidthControl";
import { HEADER_HEIGHT, type MatrixCell } from "./drawMatrix";
import { DsmCopyButton } from "./DsmCopyButton";
import { type MatrixLayout, matrixLayout, type MatrixRow } from "./dsmLayout";
import {
  CELL_SIZE_DEFAULT,
  CELL_SIZE_MAX,
  CELL_SIZE_MIN,
  CELL_SIZE_STORAGE_KEY,
  SHOW_DIAGONAL_DEFAULT,
  SHOW_DIAGONAL_STORAGE_KEY,
} from "./dsmSettings";
import { MatrixCanvas } from "./MatrixCanvas";
import type { SerializeDsmInput } from "./serializeDsm";

// The screen's params (see the route). A lone numeric id may come in as a
// number; ids are compared as strings.
type DsmSearch = {
  expanded_ids?: (string | number)[];
  from_id?: string | number;
  to_id?: string | number;
};

// The dependency structure matrix of the hierarchy in the current hierarchy
// view: the start screen's tree on the left, a row of the matrix beside each
// of its rows, and a column for each row whose children aren't shown,
// numbered. A cell holds the weight from its column into its row (the column
// depends on the row); the cells of a cycle in the cycle colour. Expanding a
// node in the tree opens its block in the matrix, boxed; its own row becomes
// a band. The expanded nodes and the selected cell are in the URL.
export function DsmPage() {
  const scope = useGraphScope();
  return (
    <Pane title="DSM" bodyClassName="p-0 flex flex-col overflow-hidden">
      {scope ? (
        <DsmScreen key={scope.view ?? ""} scope={scope} />
      ) : (
        <p className="text-fg-muted p-3 text-[13px]">
          No graph is loaded, so there is no matrix to show yet.
        </p>
      )}
    </Pane>
  );
}

function useSetDsmSearch() {
  const navigate = useNavigate();
  return async (change: Partial<DsmSearch>, replace: boolean) => {
    await navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...change,
      }),
      replace,
    } as never);
  };
}

type DsmScreenProps = {
  scope: GraphScope;
};

function DsmScreen({ scope }: DsmScreenProps) {
  const root = useQuery(hierarchyTreeRootQueryOptions(scope));
  if (root.isPending) {
    return <Message variant="loading" title="Loading the hierarchy…" />;
  }
  if (root.isError) {
    return (
      <Message variant="error" title="The hierarchy can't be loaded">
        {root.error.message}
      </Message>
    );
  }
  return <MatrixView scope={scope} level={root.data} />;
}

type MatrixViewProps = {
  scope: GraphScope;
  level: TreeLevelData;
};

function MatrixView({ scope, level }: MatrixViewProps) {
  const search: DsmSearch = useSearch({ strict: false });
  const setSearch = useSetDsmSearch();
  const expandedIds = (search.expanded_ids ?? []).map(String);
  const expanded = new Set(expandedIds);
  const [storedWidth, setCellWidth] = useLocalStorage<number>(
    CELL_SIZE_STORAGE_KEY,
    CELL_SIZE_DEFAULT,
  );
  const cellWidth = Math.min(
    CELL_SIZE_MAX,
    Math.max(CELL_SIZE_MIN, storedWidth),
  );
  const [showDiagonal, setShowDiagonal] = useLocalStorage<boolean>(
    SHOW_DIAGONAL_STORAGE_KEY,
    SHOW_DIAGONAL_DEFAULT,
  );
  const [hovered, setHovered] = useState<MatrixCell | null>(null);
  const { tree, rows, height } = useMeasuredRows();

  const ids = rows.filter((row) => row.frontier).map((row) => row.id);
  const dependencies = useQuery({
    ...hierarchyDependenciesQueryOptions(scope, ids),
    enabled: ids.length >= 2,
  });
  const layout = matrixLayout(
    rows,
    ids.length >= 2 ? (dependencies.data?.dependencies ?? []) : [],
    ids.length >= 2 ? (dependencies.data?.cycles ?? []) : [],
  );

  const fromColumn =
    search.from_id === undefined
      ? undefined
      : layout.columnOf.get(String(search.from_id));
  const selected: MatrixCell | null =
    fromColumn !== undefined &&
    search.to_id !== undefined &&
    layout.columnOf.has(String(search.to_id))
      ? { column: fromColumn, row: String(search.to_id) }
      : null;

  // Expanding is a view toggle (replace), as selecting a cell is.
  const toggle = async (id: string) => {
    const next = expanded.has(id)
      ? expandedIds.filter((other) => other !== id)
      : [...expandedIds, id];
    await setSearch({ expanded_ids: next.length > 0 ? next : undefined }, true);
  };
  const select = async (cell: MatrixCell | null) => {
    await setSearch(
      {
        from_id: cell ? layout.columns[cell.column].id : undefined,
        to_id: cell?.row,
      },
      true,
    );
  };

  return (
    <>
      <div className="border-border flex shrink-0 items-start justify-between gap-3 border-b px-[14px] py-[9px]">
        <DependencyFromTo layout={layout} cell={hovered ?? selected} />
        <div className="flex items-center gap-1">
          <CellWidthControl
            cellSize={cellWidth}
            onCellSizeChange={setCellWidth}
          />
          <DsmCopyButton input={clipboardInput(layout, showDiagonal)} />
          <DsmOptionsMenu
            showDiagonal={showDiagonal}
            onShowDiagonalChange={setShowDiagonal}
          />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-start overflow-auto">
        {/* The tree stays in view when the matrix scrolls sideways. */}
        <div
          className="bg-panel sticky left-0 z-10 w-max max-w-[36rem] shrink-0 px-1.5"
          style={{ paddingTop: `${HEADER_HEIGHT}px` }}
        >
          <div ref={tree}>
            <HierarchyTreeView
              scope={scope}
              level={level}
              expanded={expanded}
              onToggle={toggle}
            />
          </div>
        </div>
        <MatrixCanvas
          layout={layout}
          cellWidth={cellWidth}
          height={height}
          showDiagonal={showDiagonal}
          hovered={hovered}
          selected={selected}
          onHover={setHovered}
          onSelect={select}
        />
      </div>
      <DsmLegend />
    </>
  );
}

// The tree's visible rows, measured whenever the tree changes or is resized,
// relative to the tree's top, and the tree's height.
function useMeasuredRows() {
  const tree = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{
    rows: MatrixRow[];
    height: number;
  }>({ rows: [], height: 0 });

  useEffect(() => {
    const container = tree.current;
    if (!container) return;
    let last = "";
    const measure = () => {
      const top = container.getBoundingClientRect().top;
      const rows = Array.from(
        container.querySelectorAll<HTMLElement>("[data-node-id]"),
      ).map((element) => {
        const box = element.getBoundingClientRect();
        return {
          id: element.dataset.nodeId ?? "",
          text: element.dataset.nodeText ?? "",
          y: Math.round(box.top - top),
          height: Math.round(box.height),
          frontier: element.dataset.frontier === "true",
          lineage: lineageOf(element),
        };
      });
      const height = Math.ceil(container.getBoundingClientRect().height);
      const key = JSON.stringify([height, rows]);
      if (key !== last) {
        last = key;
        setMeasured({ rows, height });
      }
    };
    const mutations = new MutationObserver(measure);
    mutations.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-frontier"],
    });
    const resizes = new ResizeObserver(measure);
    resizes.observe(container);
    measure();
    return () => {
      mutations.disconnect();
      resizes.disconnect();
    };
  }, []);

  return { tree, ...measured };
}

// The matrix as Markdown: the frontier rows, in tree order.
function clipboardInput(
  layout: MatrixLayout,
  showDiagonal: boolean,
): SerializeDsmInput {
  const labels = layout.columns.map((row) => ({ id: row.id, text: row.text }));
  const cells = [];
  for (const [key, value] of layout.weights) {
    const [from, to] = key.split(">");
    const row = layout.columnOf.get(from);
    const column = layout.columnOf.get(to);
    if (row !== undefined && column !== undefined) {
      cells.push({ row, column, value });
    }
  }
  const sccs = [...new Set(layout.cycleOf.values())].map((members) => ({
    nodePositions: [...members]
      .map((id) => layout.columnOf.get(id) ?? -1)
      .filter((position) => position >= 0)
      .sort((a, b) => a - b),
  }));
  return {
    subject: { kind: "single", name: "the visible rows of the hierarchy" },
    labels,
    cells,
    sccs,
    showDiagonal,
  };
}

type DependencyFromToProps = {
  layout: MatrixLayout;
  cell: MatrixCell | null;
};

// The hovered cell, else the selected one: what depends (its column) on what
// (its row), and the weight.
function DependencyFromTo({ layout, cell }: DependencyFromToProps) {
  const from = cell ? layout.columns[cell.column] : undefined;
  const to = cell
    ? layout.columns.find((row) => row.id === cell.row)
    : undefined;
  const weight =
    from && to ? (layout.weights.get(`${from.id}>${to.id}`) ?? 0) : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-[2px] font-mono text-[12px] leading-tight">
      <div className="flex min-w-0">
        <span className="text-fg-subtle shrink-0">From:&nbsp;</span>
        <span className="text-fg min-w-0 truncate">{from?.text ?? "—"}</span>
      </div>
      <div className="flex min-w-0">
        <span className="text-fg-subtle shrink-0">To:&nbsp;</span>
        <span className="text-fg min-w-0 truncate">{to?.text ?? "—"}</span>
      </div>
      <div className="flex min-w-0">
        <span className="text-fg-subtle shrink-0">Weight:&nbsp;</span>
        <span className="text-fg">{weight ?? "—"}</span>
      </div>
    </div>
  );
}

type DsmOptionsMenuProps = {
  showDiagonal: boolean;
  onShowDiagonalChange: (value: boolean) => void;
};

function DsmOptionsMenu({
  showDiagonal,
  onShowDiagonalChange,
}: DsmOptionsMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuGhostTrigger title="DSM options" />
      <DropdownMenuContent>
        <DropdownMenuLabel>Options</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={showDiagonal}
          onCheckedChange={onShowDiagonalChange}
          onSelect={(event) => event.preventDefault()}
        >
          Show diagonal
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DsmLegend() {
  return (
    <div className="text-muted-foreground border-border flex flex-wrap items-center gap-3 border-t px-3 py-2 font-mono text-[11px]">
      <div className="flex items-center gap-1.5">
        <span className="border-dsm-grid bg-dsm-empty inline-flex size-4 shrink-0 items-center justify-center rounded-sm border text-[9px]">
          n
        </span>
        <span>column depends on row</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="bg-dsm-cycle inline-block size-4 shrink-0 rounded-sm" />
        <span>cycle</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="border-dsm-outline inline-block size-4 shrink-0 rounded-sm border-2" />
        <span>expanded container / hovered / selected</span>
      </div>
    </div>
  );
}
