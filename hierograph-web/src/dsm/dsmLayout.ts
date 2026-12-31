// The hierarchical matrix beside the tree: a row for every visible row of the
// tree, a column for every row whose children aren't shown (the frontier),
// numbered in tree order. A cell holds the weight from its column's subtree
// into its row's: the column depends on the row. An expanded container's row
// is a band across the matrix, and its children's block is boxed.

// A visible row of the tree, as measured: its node, its full name, where it
// is (relative to the tree's top), whether its children are shown, and its
// lineage: its own id and its ancestors', innermost first.
export type MatrixRow = {
  id: string;
  text: string;
  y: number;
  height: number;
  frontier: boolean;
  lineage: string[];
};

export type MatrixDependency = { from: string; to: string; weight: number };

// An expanded container's block: its row, and the range of columns (and the
// rows they stand for) of the frontier rows inside it.
export type MatrixGroup = {
  row: MatrixRow;
  first: number;
  last: number;
};

export type MatrixLayout = {
  rows: MatrixRow[];
  // The frontier rows, in tree order: column `i` is `columns[i]`.
  columns: MatrixRow[];
  // A frontier row's column, by id.
  columnOf: Map<string, number>;
  // The weights, by `${from}>${to}`.
  weights: Map<string, number>;
  // Each frontier row's cycle, by id: the set of its members.
  cycleOf: Map<string, Set<string>>;
  groups: MatrixGroup[];
};

export function cellKey(from: string, to: string): string {
  return `${from}>${to}`;
}

export function matrixLayout(
  rows: MatrixRow[],
  dependencies: MatrixDependency[],
  cycles: string[][],
): MatrixLayout {
  const columns = rows.filter((row) => row.frontier);
  const columnOf = new Map(columns.map((row, index) => [row.id, index]));
  const weights = new Map(
    dependencies.map((dependency) => [
      cellKey(dependency.from, dependency.to),
      dependency.weight,
    ]),
  );
  const cycleOf = new Map<string, Set<string>>();
  for (const cycle of cycles) {
    const members = new Set(cycle);
    for (const id of cycle) cycleOf.set(id, members);
  }
  const groups: MatrixGroup[] = [];
  for (const row of rows) {
    if (row.frontier) continue;
    const inside = columns
      .map((column, index) => ({ column, index }))
      .filter(({ column }) => column.lineage.slice(1).includes(row.id));
    if (inside.length === 0) continue;
    groups.push({
      row,
      first: inside[0].index,
      last: inside[inside.length - 1].index,
    });
  }
  return { rows, columns, columnOf, weights, cycleOf, groups };
}

// Whether two frontier rows are in one cycle.
export function inOneCycle(
  layout: MatrixLayout,
  first: string,
  second: string,
): boolean {
  return first !== second && (layout.cycleOf.get(first)?.has(second) ?? false);
}
