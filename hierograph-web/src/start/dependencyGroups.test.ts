import { describe, expect, it } from "vitest";

import {
  aggregate,
  barSegments,
  collapseAll,
  DEFAULT_SORT,
  dependencyTable,
  expandAll,
  expansionOf,
  type Grouping,
  groupRows,
  isOpen,
  kindLine,
  typeName,
  withOpen,
} from "./dependencyGroups";
import type { DependencyListEnd, DependencyListEntry } from "./queries";

const MODULE = "io.hierograph:io.hierograph.manifest:0.4.0";

function end(text: string, module: string = MODULE): DependencyListEnd {
  const type = text.slice(text.lastIndexOf(".") + 1);
  const pkg = text.slice(0, text.length - type.length - 1);
  return {
    id: text,
    text,
    type: module === "External Types" ? "external.type" : "java.class",
    module,
    package: pkg,
    group: undefined,
    top: module,
    moduleId: `m:${module}`,
    packageId: `p:${pkg}`,
    groupId: undefined,
    path: [`p:${pkg}`, `m:${module}`],
  };
}

const external = (text: string) => end(text, "External Types");

function dependency(
  source: DependencyListEnd,
  target: DependencyListEnd,
  kinds: Record<string, number>,
): DependencyListEntry {
  const list = Object.entries(kinds)
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
  return {
    id: `${source.id}_${target.id}`,
    weight: list.reduce((sum, kind) => sum + kind.count, 0),
    kinds: list,
    source,
    target,
  };
}

const WRITER_TEST = end("io.hierograph.manifest.ManifestWriterTest");
const LOCAL = end("io.hierograph.manifest.ManifestWriterTest$outcome$1");
const ARRAY_LIST = external("java.util.ArrayList");
const LIST = external("java.util.List");
const PATH = external("java.nio.file.Path");
const WRITER = end("io.hierograph.manifest.ManifestWriter");
const NESTED = end("io.hierograph.manifest.internal.Merge");

// A part of the spec's reference case, outgoing.
const DEPENDENCIES = [
  dependency(WRITER_TEST, ARRAY_LIST, {
    calls: 7,
    instantiates: 7,
    parameter_type: 1,
  }),
  dependency(LOCAL, ARRAY_LIST, { calls: 1, casts: 1, class_literal: 1 }),
  dependency(WRITER_TEST, LIST, {
    casts: 7,
    calls: 4,
    parameter_type: 4,
    returns: 1,
  }),
  dependency(WRITER_TEST, PATH, {
    calls: 12,
    parameter_type: 10,
    instantiates: 2,
    type_argument: 1,
    annotated_by: 3,
  }),
  dependency(WRITER_TEST, WRITER, { calls: 19, reads_field: 19 }),
  dependency(WRITER_TEST, NESTED, { calls: 2 }),
];

const moduleName = (key: string) => key.split(":")[1];

describe("aggregate", () => {
  it("makes one row per counterpart type, its references and kinds summed", () => {
    const rows = aggregate(DEPENDENCIES, "target", null);
    const arrayList = rows.find((row) => row.name === "ArrayList");

    expect(rows).toHaveLength(5);
    expect(arrayList?.weight).toBe(18);
    expect(kindLine(arrayList?.kinds ?? [])).toBe(
      "calls 8 · instantiates 7 · casts 1 · class literal 1 · parameter type 1",
    );
    expect(
      arrayList?.nearTypes.map((type) => [type.node.id, type.weight]),
    ).toEqual([
      [WRITER_TEST.id, 15],
      [LOCAL.id, 3],
    ]);
  });

  it("orders kinds of the same count as the kind filter does", () => {
    const [list] = aggregate([DEPENDENCIES[2]], "target", null);
    expect(kindLine(list.kinds)).toBe(
      "casts 7 · calls 4 · parameter type 4 · returns 1",
    );
  });

  it("counts only the kinds of the kind filter", () => {
    const rows = aggregate(DEPENDENCIES, "target", ["calls"]);
    const path = rows.find((row) => row.name === "Path");
    expect(path?.weight).toBe(12);
    expect(kindLine(path?.kinds ?? [])).toBe("calls 12");
  });

  it("makes one row per source on the source side, its targets to open", () => {
    const rows = aggregate(DEPENDENCIES, "source", null);
    expect(rows.map((row) => row.name).sort()).toEqual([
      "ManifestWriterTest",
      "ManifestWriterTest.outcome.1",
    ]);
  });

  it("keeps the invariants of the count line", () => {
    const rows = aggregate(DEPENDENCIES, "target", null);
    const references = DEPENDENCIES.reduce((sum, d) => sum + d.weight, 0);
    expect(rows.reduce((sum, row) => sum + row.weight, 0)).toBe(references);
    expect(rows.reduce((sum, row) => sum + row.nearTypes.length, 0)).toBe(
      DEPENDENCIES.length,
    );
    for (const row of rows) {
      const kinds = row.kinds.reduce((sum, kind) => sum + kind.count, 0);
      const groups = Object.values(row.groups).reduce((a, b) => a + b, 0);
      expect(groups).toBe(kinds);
    }
  });

  it("puts each kind in the kind filter's group", () => {
    const path = aggregate(DEPENDENCIES, "target", null).find(
      (row) => row.name === "Path",
    );
    expect(path?.groups).toEqual({
      inheritance: 0,
      usage: 14,
      signatures: 11,
      annotations: 3,
      other: 0,
    });
  });
});

describe("groupRows", () => {
  const rows = aggregate(DEPENDENCIES, "target", null);

  it("groups by module, an external type by its package, the internal groups first", () => {
    const groups = groupRows(rows, "module", DEFAULT_SORT, moduleName);
    expect(
      groups.map((group) => [group.label, group.external, group.weight]),
    ).toEqual([
      ["io.hierograph.manifest", false, 40],
      ["java.util", true, 34],
      ["java.nio.file", true, 28],
    ]);
    // The heaviest first, inside the group too.
    expect(groups[1].rows.map((row) => row.name)).toEqual([
      "ArrayList",
      "List",
    ]);
  });

  it("keeps the modules in the order of the dependency trees, whatever the sort", () => {
    const other = "io.hierograph:io.hierograph.cli:0.4.0";
    const withLight = aggregate(
      [
        ...DEPENDENCIES,
        dependency(WRITER_TEST, end("io.hierograph.cli.Main", other), {
          calls: 1,
        }),
      ],
      "target",
      null,
    );
    const tops = [other, MODULE, "External Types"];
    for (const sort of [
      DEFAULT_SORT,
      { key: "name", descending: true } as const,
    ]) {
      expect(
        groupRows(withLight, "module", sort, moduleName, tops).map(
          (group) => group.label,
        ),
      ).toEqual([
        "io.hierograph.cli",
        "io.hierograph.manifest",
        "java.util",
        "java.nio.file",
      ]);
    }
  });

  it("names a package unless its module group says it", () => {
    const [internal] = groupRows(rows, "module", DEFAULT_SORT, moduleName);
    expect(internal.rows.map((row) => [row.name, row.context])).toEqual([
      ["ManifestWriter", ""],
      ["Merge", ".internal"],
    ]);
  });

  it("groups by package", () => {
    const groups = groupRows(rows, "package", DEFAULT_SORT, moduleName);
    expect(groups.map((group) => group.label)).toEqual([
      "io.hierograph.manifest",
      "io.hierograph.manifest.internal",
      "java.util",
      "java.nio.file",
    ]);
    expect(
      groups.flatMap((g) => g.rows).every((row) => row.context === ""),
    ).toBe(true);
  });

  it("lists flat in mode None, each row with its module and package", () => {
    const groups = groupRows(rows, "none", DEFAULT_SORT, moduleName);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map((row) => [row.name, row.context])).toEqual([
      ["ManifestWriter", "io.hierograph.manifest › io.hierograph.manifest"],
      ["Path", "java.nio.file"],
      ["ArrayList", "java.util"],
      ["List", "java.util"],
      ["Merge", "io.hierograph.manifest › io.hierograph.manifest.internal"],
    ]);
  });

  it("sorts by name, and back", () => {
    const up = groupRows(
      rows,
      "none",
      { key: "name", descending: false },
      moduleName,
    );
    expect(up[0].rows.map((row) => row.name)).toEqual([
      "ArrayList",
      "List",
      "ManifestWriter",
      "Merge",
      "Path",
    ]);
    const down = groupRows(
      rows,
      "none",
      { key: "name", descending: true },
      moduleName,
    );
    expect(down[0].rows.map((row) => row.name)).toEqual([
      "Path",
      "Merge",
      "ManifestWriter",
      "List",
      "ArrayList",
    ]);
  });
});

describe("dependencyTable", () => {
  it("scales the bars by the heaviest row, and names the kind groups that occur", () => {
    const table = dependencyTable(
      DEPENDENCIES,
      "target",
      null,
      "module",
      DEFAULT_SORT,
      moduleName,
    );
    expect(table.maxWeight).toBe(38);
    expect(table.kindGroups).toEqual(["usage", "signatures", "annotations"]);
  });
});

describe("typeName", () => {
  it("drops the package and spells a nested type with a dot", () => {
    expect(typeName(LOCAL)).toBe("ManifestWriterTest.outcome.1");
    expect(typeName({ ...end("Main"), package: "" })).toBe("Main");
  });
});

describe("barSegments", () => {
  const groups = {
    inheritance: 0,
    usage: 14,
    signatures: 11,
    annotations: 0,
    other: 0,
  };

  it("is as wide as the weight on the scale, a gap between the segments", () => {
    const segments = barSegments(groups, 25, 25);
    expect(segments.map((s) => s.group)).toEqual(["usage", "signatures"]);
    expect(segments.reduce((sum, s) => sum + s.width, 0) + 1).toBe(120);
  });

  it("keeps a small row and a small segment visible", () => {
    expect(
      barSegments({ ...groups, signatures: 0, usage: 1 }, 1, 1000),
    ).toEqual([{ group: "usage", count: 1, width: 4 }]);
    const segments = barSegments(
      { ...groups, usage: 99, signatures: 1 },
      100,
      100,
    );
    expect(segments[1].width).toBe(3);
    expect(segments.reduce((sum, s) => sum + s.width, 0) + 1).toBe(120);
  });
});

describe("expansion", () => {
  it("starts closed, opens what is toggled, and resets with a default", () => {
    let expansion = expansionOf();
    expect(isOpen(expansion, "groups", "m:a")).toBe(false);
    expansion = withOpen(expansion, "groups", "m:a", true);
    expansion = withOpen(expansion, "rows", "7", true);
    expect(isOpen(expansion, "groups", "m:a")).toBe(true);
    expect(isOpen(expansion, "rows", "7")).toBe(true);
    expect(isOpen(expansion, "groups", "m:b")).toBe(false);
    expansion = withOpen(expansion, "groups", "m:a", false);
    expect(expansion.groups.size).toBe(0);
  });

  it("expands in two steps, groups then rows, and collapses in reverse (delta 1, D7)", () => {
    const deps = [
      dependency(end("a.A"), end("x.X", "other"), { calls: 1 }),
      dependency(end("a.B"), end("x.X", "other"), { calls: 1 }),
      dependency(end("a.A"), external("y.Y"), { calls: 1 }),
    ];
    const table = dependencyTable(
      deps,
      "target",
      null,
      "module",
      DEFAULT_SORT,
      (key) => key,
    );
    const keys = table.groups.map((group) => group.key);
    let expansion = expandAll(table, expansionOf());
    expect(keys.every((key) => isOpen(expansion, "groups", key))).toBe(true);
    expect(isOpen(expansion, "rows", "x.X")).toBe(false);
    expansion = expandAll(table, expansion);
    expect(isOpen(expansion, "rows", "x.X")).toBe(true);

    expansion = collapseAll(table, expansion);
    expect(isOpen(expansion, "rows", "x.X")).toBe(false);
    expect(keys.every((key) => isOpen(expansion, "groups", key))).toBe(true);
    expansion = collapseAll(table, expansion);
    expect(keys.some((key) => isOpen(expansion, "groups", key))).toBe(false);
  });
});

describe("single-source rows (delta 1, D4)", () => {
  const table = (deps: DependencyListEntry[], grouping: Grouping = "module") =>
    dependencyTable(deps, "target", null, grouping, DEFAULT_SORT, (key) => key);
  const rows = (deps: DependencyListEntry[], grouping?: Grouping) =>
    table(deps, grouping).groups.flatMap((group) => group.rows);

  it("names a near type that isn't dominant on the row, which doesn't open", () => {
    const [x, y] = rows([
      dependency(end("a.A"), external("x.X"), { calls: 2 }),
      dependency(end("a.B"), external("y.Y"), { calls: 1 }),
    ]);
    expect(x.single?.text).toBe("a.A");
    expect(x.expandable).toBe(false);
    expect(y.single?.text).toBe("a.B");
  });

  it("keeps a dominant near type off the rows: they open as before", () => {
    const list = rows([
      dependency(end("a.A"), external("x.X"), { calls: 3 }),
      dependency(end("a.A"), external("y.Y"), { calls: 2 }),
      dependency(end("a.B"), external("y.Y"), { calls: 1 }),
    ]);
    const x = list.find((row) => row.node.text === "x.X");
    expect(x?.single).toBeUndefined();
    expect(x?.expandable).toBe(true);
    // Several near types: open, no single one.
    const y = list.find((row) => row.node.text === "y.Y");
    expect(y?.single).toBeUndefined();
    expect(y?.nearTypes).toHaveLength(2);
  });

  it("groups the sources by their own module or package, as it does the targets", () => {
    const deps = [
      dependency(end("a.A"), external("x.X"), { calls: 3 }),
      dependency(end("a.A"), external("y.Y"), { calls: 2 }),
      dependency(end("b.B"), external("y.Y"), { calls: 1 }),
    ];
    const sources = (grouping: Grouping) =>
      dependencyTable(
        deps,
        "source",
        null,
        grouping,
        DEFAULT_SORT,
        (key) => key,
      ).groups.map((group) => [
        group.label,
        group.dependencies,
        group.rows.map((row) => [row.name, row.weight]),
      ]);
    const a = ["A", 5];
    const b = ["B", 1];
    expect(sources("module")).toEqual([[MODULE, 3, [a, b]]]);
    expect(sources("package")).toEqual([
      ["a", 2, [a]],
      ["b", 1, [b]],
    ]);
    expect(sources("none")).toEqual([["", 3, [a, b]]]);
  });

  it("counts a group's dependencies: what its rows stand for, adding up to the list's", () => {
    const deps = [
      dependency(end("a.A"), external("y.Y"), { calls: 3 }),
      dependency(end("a.B"), external("y.Y"), { calls: 2 }),
      dependency(end("a.C"), external("y.Y"), { calls: 1 }),
      dependency(end("a.A"), external("x.X"), { calls: 4 }),
    ];
    for (const grouping of ["module", "package", "none"] as const) {
      const groups = table(deps, grouping).groups;
      expect(groups.reduce((sum, group) => sum + group.dependencies, 0)).toBe(
        deps.length,
      );
    }
    const byPackage = table(deps, "package").groups;
    expect(
      byPackage.map((group) => [
        group.label,
        group.dependencies,
        group.rows.length,
      ]),
    ).toEqual([
      ["y", 3, 1],
      ["x", 1, 1],
    ]);
  });

  it("names the node a group is, to select it: its module or its package, each module's for a package several have", () => {
    const deps = [dependency(end("a.A"), external("y.Y"), { calls: 3 })];
    const internal = [dependency(end("a.A"), end("b.B"), { calls: 1 })];

    expect(table(internal, "module").groups[0].nodes).toEqual([
      { id: `m:${MODULE}`, text: MODULE, type: "java.module" },
    ]);
    expect(table(internal, "package").groups[0].nodes).toEqual([
      { id: "p:b", text: "b", type: "java.package" },
    ]);
    expect(
      table(deps, "package").groups.map((group) =>
        group.nodes.map((node) => node.id),
      ),
    ).toEqual([["p:y"]]);
    expect(table(deps, "none").groups[0].nodes).toEqual([]);

    const split = { ...end("b.C", "other"), packageId: "p:other:b" };
    const both = [...internal, dependency(end("a.A"), split, { calls: 1 })];
    expect(
      table(both, "package").groups.map((group) =>
        group.nodes.map((node) => node.id),
      ),
    ).toEqual([["p:b", "p:other:b"]]);
  });
});
