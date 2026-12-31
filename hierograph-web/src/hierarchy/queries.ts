import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";

// The hierarchy tree: the top level of the hierarchy in a view (or the scanned
// hierarchy without one), then each node's children when it is expanded. The
// siblings come in dependency order (DSM order: dependents first, each cycle a
// contiguous block) with their cycles; a type's members, with `ordered: false`,
// in source order.
export const HierarchyTreeRootQuery = graphql(`
  query HierarchyTreeRoot($view: String) {
    hierarchicalGraph(view: $view) {
      rootNode {
        id
        children {
          orderedAdjacencyMatrix {
            orderedNodes {
              id
              text
              type
              hasChildren
            }
            stronglyConnectedComponents {
              nodeIds
            }
          }
        }
      }
    }
  }
`);

export const HierarchyTreeChildrenQuery = graphql(`
  query HierarchyTreeChildren($view: String, $id: ID!, $ordered: Boolean!) {
    hierarchicalGraph(view: $view) {
      node(id: $id) {
        id
        children {
          nodes @skip(if: $ordered) {
            id
            text
            type
            hasChildren
          }
          orderedAdjacencyMatrix @include(if: $ordered) {
            orderedNodes {
              id
              text
              type
              hasChildren
            }
            stronglyConnectedComponents {
              nodeIds
            }
          }
        }
      }
    }
  }
`);

export type TreeNode = {
  id: string;
  text: string;
  type: string;
  hasChildren: boolean;
};

// One level of the tree: the siblings in display order and their dependency
// cycles (each a list of node ids).
export type TreeLevelData = {
  nodes: TreeNode[];
  cycles: string[][];
};

type TreeChildren = {
  nodes?: TreeNode[];
  orderedAdjacencyMatrix?: {
    orderedNodes: TreeNode[];
    stronglyConnectedComponents: { nodeIds: string[] }[];
  };
};

function treeLevel(children: TreeChildren | undefined): TreeLevelData {
  const matrix = children?.orderedAdjacencyMatrix;
  if (matrix) {
    return {
      nodes: matrix.orderedNodes,
      cycles: matrix.stronglyConnectedComponents.map((scc) => scc.nodeIds),
    };
  }
  return { nodes: children?.nodes ?? [], cycles: [] };
}

// Graph queries: keyed by the graph scope, so a new generation or another
// hierarchy view loads them again; within one they never go stale.
export function hierarchyTreeRootQueryOptions(scope: GraphScope) {
  return queryOptions({
    queryKey: graphQueryKey("hierarchy", scope, "tree", "root"),
    async queryFn(): Promise<TreeLevelData> {
      const data = await execute(HierarchyTreeRootQuery, {
        view: scope.view ?? null,
      });
      return treeLevel(data.hierarchicalGraph?.rootNode.children);
    },
  });
}

// `ordered`: whether the children come in dependency order; a type's members
// don't (`ordersChildren` in treeLabels.ts).
export function hierarchyTreeChildrenQueryOptions(
  scope: GraphScope,
  id: string,
  ordered: boolean,
) {
  return queryOptions({
    queryKey: graphQueryKey("hierarchy", scope, "tree", id),
    async queryFn(): Promise<TreeLevelData> {
      const data = await execute(HierarchyTreeChildrenQuery, {
        view: scope.view ?? null,
        id,
        ordered,
      });
      return treeLevel(data.hierarchicalGraph?.node?.children);
    },
  });
}

// The dependencies between the visible rows of a tree: the aggregated weight
// from each row's subtree into each other's (on the diagonal, the row's
// internal weight), and the cycles among the rows.
export const HierarchyDependenciesQuery = graphql(`
  query HierarchyDependencies($view: String, $ids: [ID!]!) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        orderedAdjacencyMatrix {
          orderedNodes {
            id
          }
          cells {
            row
            column
            value
          }
          stronglyConnectedComponents {
            nodeIds
          }
        }
      }
    }
  }
`);

// A dependency between two rows: `from`'s subtree uses `to`'s; `from` and
// `to` the same row for its internal weight.
export type TreeDependency = { from: string; to: string; weight: number };

export type TreeDependencies = {
  dependencies: TreeDependency[];
  // The cycles among the rows, each a list of row ids.
  cycles: string[][];
};

// `ids` sorted, so the same rows share one cache entry whatever their order.
// The previous dependencies stay on screen while the next ones load.
export function hierarchyDependenciesQueryOptions(
  scope: GraphScope,
  ids: string[],
) {
  const sorted = [...ids].sort();
  return queryOptions({
    queryKey: graphQueryKey(
      "hierarchy",
      scope,
      "dependencies",
      sorted.join(","),
    ),
    async queryFn(): Promise<TreeDependencies> {
      const data = await execute(HierarchyDependenciesQuery, {
        view: scope.view ?? null,
        ids: sorted,
      });
      const matrix = data.hierarchicalGraph?.nodes?.orderedAdjacencyMatrix;
      if (!matrix) return { dependencies: [], cycles: [] };
      const id = (index: number) => matrix.orderedNodes[index].id;
      return {
        dependencies: matrix.cells
          .filter((cell) => cell.value > 0)
          .map((cell) => ({
            from: id(cell.row),
            to: id(cell.column),
            weight: cell.value,
          })),
        cycles: matrix.stronglyConnectedComponents.map((scc) => scc.nodeIds),
      };
    },
    placeholderData: keepPreviousData,
  });
}
