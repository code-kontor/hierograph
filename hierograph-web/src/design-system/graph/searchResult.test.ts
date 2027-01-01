import { describe, expect, it } from "vitest";

import {
  aroundMatch,
  currentHit,
  markedParts,
  mergeRows,
  nextHit,
  rowDepths,
  rowsAbove,
  type TreeSearchResult,
  type TreeSearchRow,
} from "./searchResult";

function row(
  id: string,
  parentId: string | null,
  matches: boolean,
): TreeSearchRow {
  return { id, parentId, matches, type: "java.class", text: id, label: id };
}

// module ─ package ─ { A*, B*, sub ─ C* }
const RESULT: TreeSearchResult = {
  term: "x",
  total: 3,
  bestId: "B",
  rows: [
    row("module", null, false),
    row("package", "module", false),
    row("A", "package", true),
    row("B", "package", true),
    row("sub", "package", false),
    row("C", "sub", true),
  ],
};

describe("the result of a tree search", () => {
  it("knows how deep a row lies and what is above it", () => {
    expect([...rowDepths(RESULT.rows).values()]).toEqual([0, 1, 2, 2, 2, 3]);
    expect(rowsAbove(RESULT.rows, "C").map(({ id }) => id)).toEqual([
      "module",
      "package",
      "sub",
    ]);
  });

  it("starts from the best hit, and keeps the one moved to", () => {
    expect(currentHit(RESULT, null)?.id).toBe("B");
    expect(currentHit(RESULT, "C")?.id).toBe("C");
    // Gone from the result, or no hit: the best one again.
    expect(currentHit(RESULT, "gone")?.id).toBe("B");
    expect(currentHit(RESULT, "sub")?.id).toBe("B");
  });

  it("moves from hit to hit, past the ancestors and around the ends", () => {
    expect(nextHit(RESULT, "B", 1)?.id).toBe("C");
    expect(nextHit(RESULT, "C", 1)?.id).toBe("A");
    expect(nextHit(RESULT, "A", -1)?.id).toBe("C");
    expect(nextHit({ ...RESULT, rows: [] }, undefined, 1)).toBeUndefined();
  });

  it("joins a module and the package it is drawn with, counted once", () => {
    const merged = mergeRows(
      {
        term: "x",
        total: 3,
        bestId: "package",
        rows: [
          row("module", null, true),
          row("package", "module", true),
          row("A", "package", true),
        ],
      },
      new Map([["module", "package"]]),
    );
    expect(merged.rows.map(({ id, parentId }) => [id, parentId])).toEqual([
      ["module", null],
      ["A", "module"],
    ]);
    expect(merged.total).toBe(2);
    expect(merged.bestId).toBe("module");
  });
});

describe("marking a term", () => {
  it("marks every occurrence, whatever its case", () => {
    expect(markedParts("GraphOfgraphs", "graph")).toEqual([
      { text: "Graph", marked: true },
      { text: "Of", marked: false },
      { text: "graph", marked: true },
      { text: "s", marked: false },
    ]);
    expect(markedParts("Graph", "")).toEqual([
      { text: "Graph", marked: false },
    ]);
  });

  it("keeps the match and three characters around it when a label is cut", () => {
    expect(aroundMatch("io.hierograph.server.views", "server")).toEqual({
      before: "io.hierogra",
      match: "ph.server.vi",
      after: "ews",
    });
  });

  it("cuts nothing that is no longer than an ellipsis", () => {
    expect(aroundMatch("a.b.server", "server")).toEqual({
      before: "",
      match: "a.b.server",
      after: "",
    });
  });
});
