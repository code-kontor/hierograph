import { describe, expect, it } from "vitest";

import type { TreeMarks } from "./dependencyFilters";
import {
  checkboxState,
  ignoreMarksOf,
  ignoreOthers,
  normalizeMarks,
  type PathOf,
  toggleMarks,
  toggleMarksOf,
} from "./treeMarks";

// The Uses tree of the specification's example (§12.3):
// External Types › java › java.io, java.lang, java.util; › org.
const PATHS: Record<string, string[]> = {
  external: ["root"],
  java: ["external", "root"],
  "java.io": ["java", "external", "root"],
  "java.lang": ["java", "external", "root"],
  "java.util": ["java", "external", "root"],
  org: ["external", "root"],
};
const pathOf: PathOf = (id) => PATHS[id] ?? [];

const marks = (
  ignoredIds: string[] = [],
  keptIds: string[] = [],
): TreeMarks => ({
  ignoredIds,
  keptIds,
});

const toggle = (node: string, before: TreeMarks) =>
  toggleMarks(node, pathOf(node), before, pathOf);

const sorted = (m: TreeMarks) => ({
  ignoredIds: [...m.ignoredIds].sort(),
  keptIds: [...m.keptIds].sort(),
});

describe("toggling marks", () => {
  it("T1 ignores a node", () => {
    expect(toggle("java", marks())).toEqual(marks(["java"]));
  });

  it("T2 keeps a node below an ignored one", () => {
    const after = toggle("java.util", marks(["java"]));
    expect(after).toEqual(marks(["java"], ["java.util"]));
    const state = (node: string) =>
      checkboxState(node, pathOf(node), after, pathOf);
    expect(state("java")).toBe("mixed");
    expect(state("java.util")).toBe("kept");
    expect(state("java.io")).toBe("ignored");
  });

  it("T3, T4 a mixed node becomes ticked, the marks below it go", () => {
    expect(toggle("java", marks(["java"], ["java.util"]))).toEqual(marks());
    expect(toggle("java", marks(["java.io", "java.lang"]))).toEqual(marks());
  });

  it("T5, T6 marks nest, and a mixed top clears them all", () => {
    const t5 = toggle("java.util", marks(["external"], ["java"]));
    expect(sorted(t5)).toEqual(marks(["external", "java.util"], ["java"]));
    expect(toggle("external", t5)).toEqual(marks());
  });

  it("T7 unignores an ignored node", () => {
    expect(toggle("java", marks(["java"]))).toEqual(marks());
  });

  it("T8 keeps and ignores again below an ignored node", () => {
    const kept = toggle("java", marks(["external"]));
    expect(kept).toEqual(marks(["external"], ["java"]));
    expect(toggle("java", kept)).toEqual(marks(["external"]));
  });
});

describe("normal form", () => {
  const paths = new Map(Object.entries(PATHS));

  it("drops unknown ids and marks that change nothing", () => {
    expect(normalizeMarks(marks(["nope"]), paths)).toEqual(marks());
    // A kept mark without an ignored one above it.
    expect(normalizeMarks(marks([], ["java"]), paths)).toEqual(marks());
    // An ignored mark below an ignored one.
    expect(normalizeMarks(marks(["java", "external"]), paths)).toEqual(
      marks(["external"]),
    );
  });

  it("counts an id in both lists as ignored", () => {
    expect(normalizeMarks(marks(["java"], ["java"]), paths)).toEqual(
      marks(["java"]),
    );
  });

  it("leaves the normal form as it is", () => {
    const normal = marks(["external", "java.util"], ["java"]);
    expect(normalizeMarks(normal, paths)).toEqual(normal);
  });
});

describe("ignoring the others", () => {
  const placed = (id: string) => ({ id, path: pathOf(id) });

  it("ignores the siblings along the path, the node stays", () => {
    // java.util: its siblings java.io, java.lang, and java's sibling org.
    const after = ignoreOthers(
      [placed("java.util")],
      ["java.io", "java.lang", "org"].map(placed),
      marks(),
      pathOf,
    );
    expect(sorted(after)).toEqual(marks(["java.io", "java.lang", "org"]));
    expect(checkboxState("java.util", pathOf("java.util"), after, pathOf)).toBe(
      "kept",
    );
    expect(checkboxState("java", pathOf("java"), after, pathOf)).toBe("mixed");
  });

  it("keeps a node that was ignored, and doesn't mark twice", () => {
    const after = ignoreOthers(
      [placed("java")],
      [placed("org")],
      marks(["java", "org"]),
      pathOf,
    );
    expect(after).toEqual(marks(["org"]));
  });

  it("keeps several nodes, ignoring what lies beside each (#96)", () => {
    // java.util and java.io stay: java.lang beside them, and org.
    const after = ignoreOthers(
      [placed("java.util"), placed("java.io")],
      ["java.lang", "org"].map(placed),
      marks(["java.io"]),
      pathOf,
    );
    expect(sorted(after)).toEqual(marks(["java.lang", "org"]));
    expect(checkboxState("java.io", pathOf("java.io"), after, pathOf)).toBe(
      "kept",
    );
  });
});

describe("toggling several nodes together (#96)", () => {
  const placed = (id: string) => ({ id, path: pathOf(id) });

  it("gives all the state the first one toggles to", () => {
    const ignored = toggleMarksOf(
      [placed("java.util"), placed("org")],
      marks(),
      pathOf,
    );
    expect(sorted(ignored)).toEqual(marks(["java.util", "org"]));
    // The first is ignored: all are kept again, the ignored one too.
    expect(
      toggleMarksOf([placed("java.util"), placed("java.io")], ignored, pathOf),
    ).toEqual(marks(["org"]));
  });
});

describe("ignoring nodes from the list", () => {
  const placed = (id: string) => ({ id, path: pathOf(id) });

  it("ignores a mixed node with everything below it, where a toggle would keep it", () => {
    // java.io ignored: java is mixed.
    const before = marks(["java.io"]);
    expect(checkboxState("java", pathOf("java"), before, pathOf)).toBe("mixed");

    expect(ignoreMarksOf([placed("java")], before, pathOf)).toEqual(
      marks(["java"]),
    );
  });

  it("leaves an ignored node ignored", () => {
    const before = marks(["java"]);
    expect(ignoreMarksOf([placed("java.io")], before, pathOf)).toEqual(before);
  });
});
