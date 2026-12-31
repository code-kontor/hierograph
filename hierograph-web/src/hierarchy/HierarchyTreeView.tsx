import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  CircleDot,
  FileCode,
  Folder,
  Globe,
  Layers,
  type LucideIcon,
  Package,
  Repeat2,
} from "lucide-react";
import { createContext, type ReactElement, type ReactNode, use } from "react";
import { twMerge } from "tailwind-merge";

import type { GraphScope } from "@/frame/GraphScope";

import {
  hierarchyTreeChildrenQueryOptions,
  type TreeLevelData,
  type TreeNode,
} from "./queries";
import {
  ordersChildren,
  type TreeNodeKind,
  treeNodeKind,
  treeNodeLabel,
} from "./treeLabels";

const KIND_ICONS: Record<TreeNodeKind, LucideIcon> = {
  group: Layers,
  module: Package,
  external: Globe,
  package: Folder,
  type: FileCode,
  member: CircleDot,
  other: CircleDot,
};

// What the pointer is on: a row, or a cycle's bar (its members by id).
export type TreeFocus =
  { kind: "row"; id: string } | { kind: "cycle"; members: string[] };

type HierarchyTreeViewProps = {
  scope: GraphScope;
  // The top level.
  level: TreeLevelData;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => Promise<void> | void;
  // The pointer entering a row or a cycle bar; `null` leaving a row.
  onHover?: (focus: TreeFocus | null) => void;
  // Wraps a row's button or a cycle bar, e.g. in a context menu's trigger:
  // `element` takes the wrapper's props and ref.
  wrap?: (focus: TreeFocus, element: ReactElement) => ReactNode;
  // Room kept free after the labels, in pixels: a screen draws there.
  trailingWidth?: number;
};

type TreeOptions = Omit<HierarchyTreeViewProps, "scope" | "level">;

const TreeOptionsContext = createContext<TreeOptions | null>(null);

function useTreeOptions(): TreeOptions {
  const options = use(TreeOptionsContext);
  if (!options) throw new Error("A tree row outside a HierarchyTreeView.");
  return options;
}

// The hierarchy of the current hierarchy view (or the scanned hierarchy
// without one) as a tree, loaded level by level as nodes are expanded. Each
// level's siblings are in dependency order (those depending on the others on
// top), its dependency cycles marked with a bar. The tree ends at the types:
// their members' dependencies aren't resolved yet. A screen keeps what is
// expanded, and adds its own behaviour with the hover callback and the row
// wrapper.
//
// Every row's button carries `data-node-id`, `data-node-text` (its full
// name), `data-label` and, while its children aren't shown, `data-frontier`;
// every item `data-tree-node`, and the parts of a row's label
// `data-tree-label`: a screen measures the rows by them.
export function HierarchyTreeView({
  scope,
  level,
  ...options
}: HierarchyTreeViewProps) {
  return (
    <TreeOptionsContext value={options}>
      <TreeLevel
        role="tree"
        scope={scope}
        level={level}
        parentText=""
        depth={0}
      />
    </TreeOptionsContext>
  );
}

type CycleBarProps = {
  mark: CycleMark;
  depth: number;
  // The row the bar segment is on, hovered again when the pointer leaves the
  // bar for the rest of the row.
  row: string;
};

// One segment of the bar along a cycle's block, at the nodes' indent; the
// block's ends are inset, so two adjacent cycles read as two. A hit area
// wider than the bar makes it easy to hover.
function CycleBar({ mark, depth, row }: CycleBarProps) {
  const { onHover, wrap } = useTreeOptions();
  const focus: TreeFocus = { kind: "cycle", members: mark.ids };
  const bar = (
    <span
      aria-hidden
      data-cycle-bar
      onMouseEnter={() => onHover?.(focus)}
      onMouseLeave={() => onHover?.({ kind: "row", id: row })}
      // The bar's menu, not the row's.
      onContextMenu={(event) => event.stopPropagation()}
      className="absolute flex w-2 justify-center"
      style={{
        left: `${depth * 14 - 3}px`,
        top: mark.first ? "4px" : "0",
        bottom: mark.last ? "4px" : "0",
      }}
    >
      <span className="bg-status-warning w-0.5 rounded-full" />
    </span>
  );
  return wrap ? wrap(focus, bar) : bar;
}

function isExternal(node: TreeNode): boolean {
  return treeNodeKind(node.type, node.text) === "external";
}

type TreeLevelProps = {
  role: "tree" | "group";
  scope: GraphScope;
  level: TreeLevelData;
  parentText: string;
  depth: number;
};

// Where a node sits in a cycle's contiguous block, to draw the block's bar.
type CycleMark = {
  first: boolean;
  last: boolean;
  // The other members, by label, for the row's description.
  others: string[];
  // All members, by id.
  ids: string[];
};

function cycleMarks(
  level: TreeLevelData,
  parentText: string,
): Map<string, CycleMark> {
  const labels = new Map(
    level.nodes.map((node) => [
      node.id,
      treeNodeLabel(node.type, node.text, parentText),
    ]),
  );
  const marks = new Map<string, CycleMark>();
  for (const cycle of level.cycles) {
    const cycleLabels = cycle.map((id) => labels.get(id) ?? id);
    cycle.forEach((id, index) => {
      marks.set(id, {
        first: index === 0,
        last: index === cycle.length - 1,
        others: cycleLabels.filter((_, other) => other !== index),
        ids: cycle,
      });
    });
  }
  return marks;
}

// A level's nodes in the order the tree shows them. At the top level, External
// Types (the library types the code uses, not a module or group of its own)
// goes last: everything depends on it.
export function displayOrder(nodes: TreeNode[], depth: number): TreeNode[] {
  return depth === 0
    ? [
        ...nodes.filter((node) => !isExternal(node)),
        ...nodes.filter(isExternal),
      ]
    : nodes;
}

function TreeLevel({ role, scope, level, parentText, depth }: TreeLevelProps) {
  const marks = cycleMarks(level, parentText);
  const ordered = displayOrder(level.nodes, depth);
  const items = ordered.map((node) => (
    <TreeItem
      key={node.id}
      scope={scope}
      node={node}
      // Below a separator, so the modules are counted apart from it.
      separated={depth === 0 && isExternal(node) && ordered.length > 1}
      cycle={marks.get(node.id)}
      parentText={parentText}
      depth={depth}
    />
  ));
  return (
    <ul
      role={role}
      aria-label={role === "tree" ? "Hierarchy" : undefined}
      className="flex flex-col"
    >
      {items}
    </ul>
  );
}

type TreeItemProps = {
  scope: GraphScope;
  node: TreeNode;
  separated: boolean;
  cycle: CycleMark | undefined;
  parentText: string;
  depth: number;
};

// Whether a node opens in the tree: a type's members aren't shown, as their
// dependencies aren't resolved yet.
export function isExpandable(node: TreeNode): boolean {
  return node.hasChildren && treeNodeKind(node.type, node.text) !== "type";
}

function TreeItem({
  scope,
  node,
  separated,
  cycle,
  parentText,
  depth,
}: TreeItemProps) {
  const { expanded, onToggle, onHover, wrap, trailingWidth } = useTreeOptions();
  const kind = treeNodeKind(node.type, node.text);
  const expandable = isExpandable(node);
  const open = expandable && expanded.has(node.id);
  const children = useQuery({
    ...hierarchyTreeChildrenQueryOptions(
      scope,
      node.id,
      ordersChildren(node.type, node.text),
    ),
    enabled: open,
  });
  const Icon = KIND_ICONS[kind];
  const Chevron = open ? ChevronDown : ChevronRight;
  const label = treeNodeLabel(node.type, node.text, parentText);
  // A row whose children aren't shown (an open node still loading them counts
  // as closed, so what is drawn for the rows doesn't flicker).
  const frontier = !(open && children.isSuccess);
  // A view group's children are named relative to the level above the group:
  // `app` below `locations` › `application`.
  const childParentText = kind === "group" ? parentText : node.text;
  const button = (
    <button
      type="button"
      onClick={async (event) => {
        // A click in the cycle bar's menu reaches the row too (the menu is a
        // portal), but isn't on it.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (expandable) await onToggle(node.id);
      }}
      onMouseEnter={() => onHover?.({ kind: "row", id: node.id })}
      onMouseLeave={() => onHover?.(null)}
      data-node-id={node.id}
      data-node-text={node.text}
      data-label={label}
      data-frontier={frontier ? "true" : undefined}
      style={{ paddingLeft: `${depth * 14 + 4}px` }}
      // Not selectable: a right click (for the row's menu) would select the
      // word under the pointer.
      className={twMerge(
        "hover:bg-state-hover relative flex w-full items-center gap-1 rounded-[4px] py-[3px] text-left text-[13px] select-none",
        !expandable && "cursor-default",
      )}
    >
      {cycle && <CycleBar mark={cycle} depth={depth} row={node.id} />}
      <span className="text-fg-subtle flex size-3.5 shrink-0 items-center justify-center">
        {expandable && <Chevron className="size-3.5" />}
      </span>
      <Icon
        aria-hidden
        className={twMerge(
          "text-fg-subtle size-3.5 shrink-0",
          kind === "group" && "text-primary",
        )}
      />
      <span
        data-tree-label
        className={twMerge(
          "truncate",
          (kind === "type" || kind === "member" || kind === "package") &&
            "font-mono text-[12px]",
        )}
      >
        {label}
      </span>
      {cycle && (
        <Repeat2
          aria-hidden
          // Ends the label: what a screen draws starts after it.
          data-tree-label
          className="text-status-warning size-3.5 shrink-0"
        />
      )}
      {trailingWidth !== undefined && (
        <span
          aria-hidden
          className="shrink-0"
          style={{ width: `${trailingWidth}px` }}
        />
      )}
    </button>
  );
  return (
    <li
      role="treeitem"
      aria-expanded={expandable ? open : undefined}
      aria-label={label}
      // No tooltip: it would cover what a screen draws beside the rows.
      aria-description={
        cycle
          ? `in a dependency cycle with ${cycle.others.join(", ")}`
          : undefined
      }
      data-cycle={cycle ? "true" : undefined}
      data-tree-node={node.id}
      className={twMerge(separated && "border-border mt-1 border-t pt-1")}
    >
      {wrap ? wrap({ kind: "row", id: node.id }, button) : button}
      {open && (
        <TreeChildren
          scope={scope}
          query={children}
          childParentText={childParentText}
          depth={depth + 1}
        />
      )}
    </li>
  );
}

type TreeChildrenProps = {
  scope: GraphScope;
  query: { isPending: boolean; isError: boolean; data?: TreeLevelData };
  childParentText: string;
  depth: number;
};

function TreeChildren({
  scope,
  query,
  childParentText,
  depth,
}: TreeChildrenProps) {
  if (query.isError) {
    return (
      <p
        className="text-status-error py-[3px] text-[12px]"
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        The children can't be loaded.
      </p>
    );
  }
  if (query.isPending || !query.data) {
    return (
      <p
        className="text-fg-muted py-[3px] text-[12px]"
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        Loading…
      </p>
    );
  }
  return (
    <TreeLevel
      role="group"
      scope={scope}
      level={query.data}
      parentText={childParentText}
      depth={depth}
    />
  );
}

// The ancestors of a tree item, nearest first, read from the rendered tree.
export function lineageOf(element: HTMLElement): string[] {
  const lineage: string[] = [];
  let item = element.closest<HTMLElement>("[data-tree-node]");
  while (item) {
    lineage.push(item.dataset.treeNode ?? "");
    item = item.parentElement?.closest<HTMLElement>("[data-tree-node]") ?? null;
  }
  return lineage;
}

export type { TreeLevelData, TreeNode };
