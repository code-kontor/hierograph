import type { TreeMarks } from "./dependencyFilters";

// The marks of a tree (dependency filters specification, §4.2, §9.3): ignored
// nodes, and kept nodes as exceptions below them. The nearest mark decides a
// node's state: the node's own mark, else that of its nearest marked
// predecessor; without any, the node is kept.
//
// A path is the ids of a node's predecessors as the trees show them
// (`predecessors(compact: true)`), nearest first. `pathOf` gives the path of a
// marked node; one not known (yet) counts as [].

export type MarkState = "kept" | "ignored";

export type CheckboxState = MarkState | "mixed";

export type PathOf = (id: string) => readonly string[];

type MarkMap = Map<string, MarkState>;

// The marks as one map; an id in both lists counts as ignored, as the server
// has it.
export function markMap(marks: TreeMarks): MarkMap {
  const map: MarkMap = new Map();
  for (const id of marks.keptIds) map.set(id, "kept");
  for (const id of marks.ignoredIds) map.set(id, "ignored");
  return map;
}

function fromMap(map: MarkMap): TreeMarks {
  const marks: TreeMarks = { ignoredIds: [], keptIds: [] };
  for (const [id, state] of map) {
    if (state === "ignored") marks.ignoredIds.push(id);
    else marks.keptIds.push(id);
  }
  return marks;
}

// The state a node gets from its predecessors alone.
export function inherited(path: readonly string[], marks: MarkMap): MarkState {
  for (const id of path) {
    const mark = marks.get(id);
    if (mark) return mark;
  }
  return "kept";
}

// The state of a node: its own mark, or what its predecessors give it.
export function nodeState(
  node: string,
  path: readonly string[],
  marks: TreeMarks,
): MarkState {
  const map = markMap(marks);
  return map.get(node) ?? inherited(path, map);
}

// What the checkbox of a row shows: mixed while a mark lies below the node.
export function checkboxState(
  node: string,
  path: readonly string[],
  marks: TreeMarks,
  pathOf: PathOf,
): CheckboxState {
  const map = markMap(marks);
  for (const id of map.keys()) {
    if (id !== node && pathOf(id).includes(node)) return "mixed";
  }
  return map.get(node) ?? inherited(path, map);
}

// The marks after giving a node a state, with everything below it: the
// marks below the node go; the node gets a mark only where its predecessors
// don't already give it that state. Keeps the normal form.
export function setNodeState(
  node: string,
  path: readonly string[],
  marks: TreeMarks,
  pathOf: PathOf,
  target: MarkState,
): TreeMarks {
  const next: MarkMap = new Map(
    [...markMap(marks)].filter(
      ([id]) => id !== node && !pathOf(id).includes(node),
    ),
  );
  if (inherited(path, next) !== target) next.set(node, target);
  return fromMap(next);
}

// The marks after the user toggles a row: ticked becomes unticked, unticked
// and mixed become ticked.
export function toggleMarks(
  node: string,
  path: readonly string[],
  marks: TreeMarks,
  pathOf: PathOf,
): TreeMarks {
  const target: MarkState =
    checkboxState(node, path, marks, pathOf) === "kept" ? "ignored" : "kept";
  return setNodeState(node, path, marks, pathOf, target);
}

// A node and its path, as a tree shows them.
export type PlacedNode = { id: string; path: readonly string[] };

// The marks after toggling several nodes together (the picked rows, #96):
// all take the state the first one toggles to.
export function toggleMarksOf(
  nodes: readonly PlacedNode[],
  marks: TreeMarks,
  pathOf: PathOf,
): TreeMarks {
  const [first] = nodes;
  if (!first) return marks;
  const known = knownPaths(nodes, pathOf);
  const target: MarkState =
    checkboxState(first.id, first.path, marks, known) === "kept"
      ? "ignored"
      : "kept";
  let next = marks;
  for (const node of nodes) {
    next = setNodeState(node.id, node.path, next, known, target);
  }
  return next;
}

// The marks after ignoring nodes (the list's `Ignore`): each is ignored with
// everything below it, whatever its state was; a mixed node too, where a
// toggle would keep it.
export function ignoreMarksOf(
  nodes: readonly PlacedNode[],
  marks: TreeMarks,
  pathOf: PathOf,
): TreeMarks {
  const known = knownPaths(nodes, pathOf);
  let next = marks;
  for (const node of nodes) {
    next = setNodeState(node.id, node.path, next, known, "ignored");
  }
  return next;
}

// `pathOf`, with the paths of `nodes` known before their marks load.
function knownPaths(nodes: readonly PlacedNode[], pathOf: PathOf): PathOf {
  const paths = new Map(nodes.map((node) => [node.id, node.path]));
  return (id) => paths.get(id) ?? pathOf(id);
}

// The marks after `Ignore others`: the nodes stay (kept, if they were
// ignored; one, or the picked rows, #96), and each of `others` (their
// siblings and those of the rows above them, up to the tree's top) is
// ignored with everything below it.
export function ignoreOthers(
  nodes: readonly PlacedNode[],
  others: readonly PlacedNode[],
  marks: TreeMarks,
  pathOf: PathOf,
): TreeMarks {
  const known = knownPaths([...nodes, ...others], pathOf);
  let next = marks;
  for (const node of nodes) {
    if (nodeState(node.id, node.path, next) === "ignored") {
      next = setNodeState(node.id, node.path, next, known, "kept");
    }
  }
  for (const other of others) {
    next = setNodeState(other.id, other.path, next, known, "ignored");
  }
  return next;
}

// The marks in normal form: no node in both lists (ignored wins), and every
// mark differs from what its predecessors give the node; an id without a
// path (`paths` lacks it: the graph doesn't know it) is dropped.
export function normalizeMarks(
  marks: TreeMarks,
  paths: ReadonlyMap<string, readonly string[]>,
): TreeMarks {
  const known = [...markMap(marks)].filter(([id]) => paths.has(id));
  // From the top down, so a mark is judged against the ones above it.
  known.sort(
    ([a], [b]) => (paths.get(a)?.length ?? 0) - (paths.get(b)?.length ?? 0),
  );
  const next: MarkMap = new Map();
  for (const [id, state] of known) {
    if (inherited(paths.get(id) ?? [], next) !== state) next.set(id, state);
  }
  // In the order of the URL.
  return fromMap(new Map([...markMap(marks)].filter(([id]) => next.has(id))));
}

export function sameMarks(a: TreeMarks, b: TreeMarks): boolean {
  const same = (x: string[], y: string[]) =>
    x.length === y.length && x.every((id, index) => id === y[index]);
  return same(a.ignoredIds, b.ignoredIds) && same(a.keptIds, b.keptIds);
}
