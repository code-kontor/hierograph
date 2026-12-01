import type { NodePath, PathNode } from "./queries";
import { isContainer } from "./structureLabels";

// What the map's root is chosen as (a node, or a cycle's members), and what
// the hierarchy tree selected (rows, one or several taken together, or a
// cycle bar's members).
export type RootFocus =
  { kind: "rows"; ids: string[] } | { kind: "cycle"; members: string[] };

// The node whose structure the map shows instead of the whole hierarchy
// (docs/structure-root.md).
export type MapRoot = {
  id: string;
  // From the top level down to the root, the root last; empty when the root
  // is the hierarchy's root (a cycle of top-level nodes).
  path: PathNode[];
  // A cycle's members: the map shows only them, in their tangle.
  members?: string[];
};

// The map's root for the root's params; `null` for the whole map: no root,
// ids that name no node, or nodes whose nearest container is the hierarchy's
// root.
//
// - One container: itself.
// - One type or member: its nearest container.
// - Several nodes: their lowest common ancestor (its nearest container).
// - A cycle: the members' parent, showing only the members.
export function resolveRoot(
  focus: RootFocus | null,
  paths: readonly (NodePath | null)[],
): MapRoot | null {
  if (focus === null) return null;
  const known = paths.filter((path) => path !== null);
  if (known.length === 0) return null;
  if (focus.kind === "cycle") {
    const chain = upwards(known[0]).slice(1);
    if (chain.length === 0) return null;
    return { id: chain[0].id, path: pathTo(chain, 0), members: focus.members };
  }
  // The first node of the first chain that every other chain has.
  const chain = upwards(known[0]);
  const others = known.slice(1).map((path) => new Set(idsOf(upwards(path))));
  const common = chain.findIndex((node) =>
    others.every((ids) => ids.has(node.id)),
  );
  if (common < 0) return null;
  // Up to a container, never to the hierarchy's root.
  const at = chain.findIndex(
    (node, index) =>
      index >= common &&
      index < chain.length - 1 &&
      isContainer(node.type, node.hasChildren),
  );
  if (at < 0) return null;
  return { id: chain[at].id, path: pathTo(chain, at) };
}

// The node and its ancestors, nearest first, the hierarchy's root last.
function upwards(path: NodePath): PathNode[] {
  return [path.node, ...path.ancestors];
}

function idsOf(nodes: PathNode[]): string[] {
  return nodes.map((node) => node.id);
}

// The way down to `chain[index]`: its ancestors below the hierarchy's root,
// top first, and itself.
function pathTo(chain: PathNode[], index: number): PathNode[] {
  if (index >= chain.length - 1) return [];
  return chain.slice(index, chain.length - 1).reverse();
}

// The ids the map's root lies in, top first, itself included: what the tree
// opens to show a box in it.
export function rootLineage(root: MapRoot | null): string[] {
  return root === null ? [] : idsOf(root.path);
}

// What the map does for the hierarchy tree's selection (docs/structure-root.md).
export type Follow = {
  // The new root, when the selection lies outside the map's: its id, or
  // `null` for the whole map; `undefined` keeps the root.
  root?: string | null;
  // The containers to expand, so the selection is drawn.
  expand: string[];
  // The box to select: the selected node, or the nearest box it lies in
  // (one of several rows: the last); `null` for a cycle.
  box: string | null;
};

// Opens the map down to the selected nodes and selects the last one's box.
// A selection outside the root moves the root up to where it lies too (the
// whole map, at the top). `null` while no selected node is known.
export function followSelection(
  focus: RootFocus,
  paths: readonly (NodePath | null)[],
  root: MapRoot | null,
): Follow | null {
  const chains = paths
    .filter((path) => path !== null)
    .map((path) => downwards(path));
  if (chains.length === 0) return null;
  let rootPath = root?.path ?? [];
  let newRoot: string | null | undefined = undefined;
  if (root !== null && !chains.every((chain) => isInside(chain, root))) {
    const common = chains.reduce(commonPrefix, rootPath);
    rootPath = common;
    newRoot = common.at(-1)?.id ?? null;
  }
  const expand: string[] = [];
  let box: string | null = null;
  for (const chain of chains) {
    box = null;
    for (let index = rootPath.length; index < chain.length; index++) {
      const node = chain[index];
      if (
        index === chain.length - 1 ||
        !isContainer(node.type, node.hasChildren)
      ) {
        box = node.id;
        break;
      }
      expand.push(node.id);
    }
  }
  const follow: Follow = {
    expand: [...new Set(expand)],
    box: focus.kind === "cycle" ? null : box,
  };
  if (newRoot !== undefined) follow.root = newRoot;
  return follow;
}

// The node's way down from the hierarchy's root, without it: the top level
// first, the node last.
function downwards(path: NodePath): PathNode[] {
  return [...upwards(path)].reverse().slice(1);
}

// Whether the map's root draws the node at the chain's end: it lies in the
// root, or in one of a cycle root's members.
function isInside(chain: PathNode[], root: MapRoot): boolean {
  const within = root.members ?? [root.id];
  return chain.some((node) => within.includes(node.id));
}

function commonPrefix(a: PathNode[], b: PathNode[]): PathNode[] {
  let length = 0;
  while (
    length < a.length &&
    length < b.length &&
    a[length].id === b[length].id
  ) {
    length++;
  }
  return a.slice(0, length);
}
