import { describe, expect, it } from "vitest";

import { cellKey, inOneCycle, matrixLayout, type MatrixRow } from "./dsmLayout";

function row(id: string, frontier: boolean, lineage: string[]): MatrixRow {
  return {
    id,
    text: id,
    y: 0,
    height: 24,
    frontier,
    lineage: [id, ...lineage],
  };
}

// app (expanded) › a, b; lib
const ROWS = [
  row("app", false, []),
  row("a", true, ["app"]),
  row("b", true, ["app"]),
  row("lib", true, []),
];

describe("matrixLayout", () => {
  it("gives every row whose children aren't shown a column, in tree order", () => {
    const layout = matrixLayout(ROWS, [], []);

    expect(layout.columns.map((column) => column.id)).toEqual([
      "a",
      "b",
      "lib",
    ]);
    expect(layout.columnOf.get("lib")).toBe(2);
  });

  it("boxes an expanded container's block", () => {
    const layout = matrixLayout(ROWS, [], []);

    expect(layout.groups).toEqual([{ row: ROWS[0], first: 0, last: 1 }]);
  });

  it("keeps the weights and the cycles", () => {
    const layout = matrixLayout(
      ROWS,
      [
        { from: "a", to: "b", weight: 3 },
        { from: "b", to: "a", weight: 1 },
      ],
      [["a", "b"]],
    );

    expect(layout.weights.get(cellKey("a", "b"))).toBe(3);
    expect(inOneCycle(layout, "a", "b")).toBe(true);
    expect(inOneCycle(layout, "a", "a")).toBe(false);
    expect(inOneCycle(layout, "a", "lib")).toBe(false);
  });
});
