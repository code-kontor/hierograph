import { describe, expect, it } from "vitest";

import {
  dependencyCopyEntries,
  needsSourceLocation,
  nodeCopyEntries,
  sourceLocation,
} from "./copyEntries";

const type = {
  text: "io.hierograph.algorithms.GraphAlgorithms",
  type: "java.class",
};

const module = { text: "io.hierograph:core:0.4.0", type: "java.module" };
const root = { text: "io.hierograph", type: "java.package" };
const algorithms = {
  text: "io.hierograph.algorithms",
  type: "java.package",
};

describe("nodeCopyEntries", () => {
  it("offers a type's names, its path from the graph root, its id and, with its source file, its paths", () => {
    const entries = nodeCopyEntries(
      { ...type, id: "42" },
      {
        ancestors: [module, root, algorithms],
        workspace: "/home/dev/project/",
        source: {
          workspacePath:
            "core/src/main/kotlin/io/hierograph/algorithms/GraphAlgorithms.kt",
          sourceRootPath: "io/hierograph/algorithms/GraphAlgorithms.kt",
          repositoryPath:
            "project/core/src/main/kotlin/io/hierograph/algorithms/GraphAlgorithms.kt",
        },
      },
    );
    expect(entries).toEqual([
      { label: "Simple name", value: "GraphAlgorithms" },
      {
        label: "Fully qualified name",
        value: "io.hierograph.algorithms.GraphAlgorithms",
      },
      {
        label: "Path from graph root",
        value: "core › io.hierograph › algorithms › GraphAlgorithms",
      },
      { label: "Node ID", value: "42" },
      {
        label: "Absolute path",
        value:
          "/home/dev/project/core/src/main/kotlin/io/hierograph/algorithms/GraphAlgorithms.kt",
      },
      {
        label: "Path from source root",
        value: "io/hierograph/algorithms/GraphAlgorithms.kt",
      },
      {
        label: "Path from repository root",
        value:
          "project/core/src/main/kotlin/io/hierograph/algorithms/GraphAlgorithms.kt",
      },
    ]);
  });

  it("names a nested type as source writes it, and offers no path it doesn't know", () => {
    const entries = nodeCopyEntries(
      { text: "a.b.Outer$Inner", type: "java.class", id: "7" },
      {
        ancestors: [],
        workspace: "/ws",
        source: { sourceRootPath: "a/b/Outer.kt" },
      },
    );
    expect(entries).toEqual([
      { label: "Simple name", value: "Inner" },
      { label: "Fully qualified name", value: "a.b.Outer.Inner" },
      { label: "Path from graph root", value: "a.b.Outer$Inner" },
      { label: "Node ID", value: "7" },
      { label: "Path from source root", value: "a/b/Outer.kt" },
    ]);
  });

  it("offers only what it knows before the server answered", () => {
    expect(nodeCopyEntries({ ...type, id: "42" }, undefined)).toEqual([
      { label: "Simple name", value: "GraphAlgorithms" },
      {
        label: "Fully qualified name",
        value: "io.hierograph.algorithms.GraphAlgorithms",
      },
      { label: "Node ID", value: "42" },
    ]);
  });

  it("names the level below a view group relative to the level above the group", () => {
    const entries = nodeCopyEntries(
      { text: "io.hierograph.algorithms", type: "java.package", id: "3" },
      {
        ancestors: [{ text: "layers:core", type: "view.group" }, module, root],
      },
    );
    expect(entries.find((e) => e.label === "Path from graph root")?.value).toBe(
      "core › core › io.hierograph › algorithms",
    );
  });

  it("joins a Windows workspace with backslashes", () => {
    const entries = nodeCopyEntries(
      { ...type, id: "42" },
      {
        ancestors: [],
        workspace: "C:\\dev\\project",
        source: { workspacePath: "src/A.java" },
      },
    );
    expect(entries.find((e) => e.label === "Absolute path")?.value).toBe(
      "C:\\dev\\project\\src\\A.java",
    );
  });

  it("offers a package's names", () => {
    expect(nodeCopyEntries({ ...algorithms, id: "5" }, undefined)).toEqual([
      { label: "Simple name", value: "algorithms" },
      { label: "Fully qualified name", value: "io.hierograph.algorithms" },
      { label: "Node ID", value: "5" },
    ]);
  });

  it("offers a module's artifact id and coordinates, without a classifier", () => {
    expect(
      nodeCopyEntries(
        {
          text: "io.hierograph:server:0.4.0:test",
          type: "java.module",
          id: "1",
        },
        { ancestors: [] },
      ),
    ).toEqual([
      { label: "Simple name", value: "server (test)" },
      { label: "Module coordinates", value: "io.hierograph:server:0.4.0" },
      { label: "Path from graph root", value: "server (test)" },
      { label: "Node ID", value: "1" },
    ]);
  });

  it("offers External Types and a view group by name and id", () => {
    expect(
      nodeCopyEntries(
        { text: "External Types", type: "java.module", id: "9" },
        undefined,
      ),
    ).toEqual([
      { label: "Simple name", value: "External Types" },
      { label: "Node ID", value: "9" },
    ]);
    expect(
      nodeCopyEntries(
        { text: "layers:application", type: "view.group", id: "8" },
        undefined,
      ),
    ).toEqual([
      { label: "Simple name", value: "application" },
      { label: "Node ID", value: "8" },
    ]);
  });
});

describe("dependencyCopyEntries", () => {
  it("joins both ends' qualified names by an arrow", () => {
    expect(
      dependencyCopyEntries(
        { text: "a.B$C", type: "java.class" },
        { text: "x.y", type: "java.package" },
      ),
    ).toEqual([
      { label: "Dependency", value: "a.B.C → x.y" },
      { label: "Source", value: "a.B.C" },
      { label: "Target", value: "x.y" },
    ]);
  });
});

describe("needsSourceLocation", () => {
  it("asks the server only for a type of the workspace", () => {
    expect(needsSourceLocation(type)).toBe(true);
    expect(
      needsSourceLocation({ text: "java.util.List", type: "external.type" }),
    ).toBe(false);
    expect(needsSourceLocation({ text: "a.b", type: "java.package" })).toBe(
      false,
    );
  });
});

describe("sourceLocation", () => {
  it("reads the keys it knows, leaving out the missing ones", () => {
    expect(
      sourceLocation([
        { key: "fqn", value: "a.B" },
        { key: "sourceRootPath", value: "a/B.kt" },
        { key: "repositoryPath", value: null },
      ]),
    ).toEqual({
      workspacePath: undefined,
      sourceRootPath: "a/B.kt",
      repositoryPath: undefined,
    });
  });
});
