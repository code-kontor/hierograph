import { describe, expect, it } from "vitest";

import { followSelection, type MapRoot, resolveRoot } from "./mapRoot";
import type { NodePath, PathNode } from "./queries";

const ROOT: PathNode = {
  id: "0",
  text: "Root",
  type: "Unknown",
  hasChildren: true,
};
const MODULE: PathNode = {
  id: "1",
  text: "g:app:1.0",
  type: "java.module",
  hasChildren: true,
};
const PKG: PathNode = {
  id: "2",
  text: "com.app",
  type: "java.package",
  hasChildren: true,
};
const SUB: PathNode = {
  id: "3",
  text: "com.app.sub",
  type: "java.package",
  hasChildren: true,
};
const TYPE: PathNode = {
  id: "4",
  text: "com.app.sub.Thing",
  type: "java.class",
  hasChildren: true,
};
const OTHER: PathNode = {
  id: "5",
  text: "com.app.Other",
  type: "java.class",
  hasChildren: false,
};

// A node's path as the server gives it: its ancestors nearest first.
function pathOf(...chain: PathNode[]): NodePath {
  const [node, ...ancestors] = [...chain].reverse();
  return { node, ancestors };
}

describe("resolveRoot", () => {
  it("shows the whole map without a selection or for unknown ids", () => {
    expect(resolveRoot(null, [])).toBeNull();
    expect(resolveRoot({ kind: "rows", ids: ["9"] }, [null])).toBeNull();
  });

  it("roots the map at a selected container", () => {
    expect(
      resolveRoot({ kind: "rows", ids: ["3"] }, [
        pathOf(ROOT, MODULE, PKG, SUB),
      ]),
    ).toEqual({ id: "3", path: [MODULE, PKG, SUB] });
  });

  it("roots it at a type's package", () => {
    expect(
      resolveRoot({ kind: "rows", ids: ["4"] }, [
        pathOf(ROOT, MODULE, PKG, SUB, TYPE),
      ]),
    ).toEqual({ id: "3", path: [MODULE, PKG, SUB] });
  });

  it("roots it at the common ancestor of several nodes", () => {
    expect(
      resolveRoot({ kind: "rows", ids: ["4", "5"] }, [
        pathOf(ROOT, MODULE, PKG, SUB, TYPE),
        pathOf(ROOT, MODULE, PKG, OTHER),
      ]),
    ).toEqual({ id: "2", path: [MODULE, PKG] });
  });

  it("shows the whole map for nodes that share only the hierarchy's root", () => {
    const other: PathNode = { ...MODULE, id: "6", text: "g:lib:1.0" };
    expect(
      resolveRoot({ kind: "rows", ids: ["1", "6"] }, [
        pathOf(ROOT, MODULE),
        pathOf(ROOT, other),
      ]),
    ).toBeNull();
  });

  it("roots a cycle at the members' parent, showing only them", () => {
    expect(
      resolveRoot({ kind: "cycle", members: ["3", "7"] }, [
        pathOf(ROOT, MODULE, PKG, SUB),
        pathOf(ROOT, MODULE, PKG, { ...SUB, id: "7" }),
      ]),
    ).toEqual({ id: "2", path: [MODULE, PKG], members: ["3", "7"] });
  });

  it("roots a cycle of top-level nodes at the hierarchy's root", () => {
    expect(
      resolveRoot({ kind: "cycle", members: ["1", "6"] }, [
        pathOf(ROOT, MODULE),
        pathOf(ROOT, { ...MODULE, id: "6" }),
      ]),
    ).toEqual({ id: "0", path: [], members: ["1", "6"] });
  });
});

describe("followSelection", () => {
  const THING = pathOf(ROOT, MODULE, PKG, SUB, TYPE);
  const rows = (...ids: string[]) => ({ kind: "rows" as const, ids });

  it("opens the whole map down to a type and selects it", () => {
    expect(followSelection(rows("4"), [THING], null)).toEqual({
      expand: ["1", "2", "3"],
      box: "4",
    });
  });

  it("selects a container without opening it", () => {
    expect(
      followSelection(rows("2"), [pathOf(ROOT, MODULE, PKG)], null),
    ).toEqual({ expand: ["1"], box: "2" });
  });

  it("opens only below the root", () => {
    const root: MapRoot = { id: "2", path: [MODULE, PKG] };
    expect(followSelection(rows("4"), [THING], root)).toEqual({
      expand: ["3"],
      box: "4",
    });
  });

  it("moves the root up to where a selection outside it lies", () => {
    const root: MapRoot = { id: "3", path: [MODULE, PKG, SUB] };
    expect(
      followSelection(rows("5"), [pathOf(ROOT, MODULE, PKG, OTHER)], root),
    ).toEqual({ root: "2", expand: [], box: "5" });
  });

  it("moves the root to the whole map for another top-level node", () => {
    const root: MapRoot = { id: "2", path: [MODULE, PKG] };
    const lib: PathNode = { ...MODULE, id: "6", text: "g:lib:1.0" };
    expect(followSelection(rows("6"), [pathOf(ROOT, lib)], root)).toEqual({
      root: null,
      expand: [],
      box: "6",
    });
  });

  it("opens to all of several rows and selects the last", () => {
    expect(
      followSelection(
        rows("4", "5"),
        [THING, pathOf(ROOT, MODULE, PKG, OTHER)],
        null,
      ),
    ).toEqual({ expand: ["1", "2", "3"], box: "5" });
  });

  it("opens to a cycle's members without selecting a box", () => {
    expect(
      followSelection(
        { kind: "cycle", members: ["3", "7"] },
        [
          pathOf(ROOT, MODULE, PKG, SUB),
          pathOf(ROOT, MODULE, PKG, { ...SUB, id: "7" }),
        ],
        null,
      ),
    ).toEqual({ expand: ["1", "2"], box: null });
  });

  it("keeps a cycle root for a node in one of its members", () => {
    const root: MapRoot = { id: "2", path: [MODULE, PKG], members: ["3"] };
    expect(followSelection(rows("4"), [THING], root)).toEqual({
      expand: ["3"],
      box: "4",
    });
  });

  it("waits for the selection's paths", () => {
    expect(followSelection(rows("9"), [null], null)).toBeNull();
  });
});
