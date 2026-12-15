import { moduleArtifactId } from "@/design-system/graph/treeLabels";

import type { TreeLevelData, TreeNode } from "./queries";

// A module and its same-named root package are one row in the trees: a
// module merges with a package when its only display child is that package
// and the package's qualified name is the module's artifact id (the
// classifier doesn't count). The test uses the module's children in the
// hierarchy, not those a dependency tree shows under its filters, so a row
// merges in every tree or in none. `children(compact: true)` stays as it is
// (agents read it); the merge is the UI's.
export type MergeCandidate = { type: string; text: string };

// Whether a node may merge: a module, not External Types or a view group.
export function mayMerge(node: MergeCandidate): boolean {
  return (
    node.type === "java.module" && moduleArtifactId(node.text) !== undefined
  );
}

// The package a module is drawn merged with, from the module's level in the
// hierarchy; `undefined` if it isn't.
export function mergedPackage(
  node: MergeCandidate,
  children: TreeLevelData | undefined,
): TreeNode | undefined {
  if (!mayMerge(node) || children?.nodes.length !== 1) return undefined;
  const [only] = children.nodes;
  return only.type === "java.package" &&
    only.text === moduleArtifactId(node.text)
    ? only
    : undefined;
}
