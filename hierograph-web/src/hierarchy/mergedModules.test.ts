import { describe, expect, it } from "vitest";

import { mayMerge, mergedPackage } from "./mergedModules";
import type { TreeNode } from "./queries";

function node(id: string, type: string, text: string): TreeNode {
  return { id, type, text, hasChildren: true, compactedFrom: [] };
}

function level(...nodes: TreeNode[]) {
  return { nodes, cycles: [] };
}

const MODULE = {
  type: "java.module",
  text: "io.hierograph:io.hierograph.x:1.0",
};

describe("mergedPackage", () => {
  it("merges a module with its only package when the package is named after the artifact", () => {
    const only = node("p", "java.package", "io.hierograph.x");

    expect(mergedPackage(MODULE, level(only))).toBe(only);
  });

  it("ignores the classifier", () => {
    const only = node("p", "java.package", "io.hierograph.manifest");

    expect(
      mergedPackage(
        {
          type: "java.module",
          text: "io.hierograph:io.hierograph.manifest:0.4.0:test",
        },
        level(only),
      ),
    ).toBe(only);
  });

  it("keeps a module apart from a package of another name", () => {
    expect(
      mergedPackage(MODULE, level(node("p", "java.package", "io.hierograph"))),
    ).toBeUndefined();
  });

  it("keeps a module with two display children, or a type, apart", () => {
    expect(
      mergedPackage(
        MODULE,
        level(
          node("p", "java.package", "io.hierograph.x"),
          node("q", "java.package", "io.hierograph.y"),
        ),
      ),
    ).toBeUndefined();
    expect(
      mergedPackage(MODULE, level(node("t", "java.class", "io.hierograph.x"))),
    ).toBeUndefined();
  });

  it("never merges External Types or a view group, nor before the level is loaded", () => {
    const only = node("p", "java.package", "java");

    expect(mayMerge({ type: "java.module", text: "External Types" })).toBe(
      false,
    );
    expect(
      mergedPackage({ type: "view.group", text: "layers:java" }, level(only)),
    ).toBeUndefined();
    expect(mergedPackage(MODULE, undefined)).toBeUndefined();
  });
});
