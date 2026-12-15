import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";

import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";

import { mayMerge, type MergeCandidate, mergedPackage } from "./mergedModules";

// The hierarchy tree: the top level of the hierarchy in a view (or the scanned
// hierarchy without one), then each node's children when it is expanded,
// folded: a chain of lone packages is one row, its last package, which names
// the packages it stands for (`compactedFrom`, #63). The
// siblings come in dependency order (DSM order: dependents first, each cycle a
// contiguous block) with their cycles; a type's members, with `ordered: false`,
// in source order.
export const HierarchyTreeRootQuery = graphql(`
  query HierarchyTreeRoot($view: String) {
    hierarchicalGraph(view: $view) {
      rootNode {
        id
        children(compact: true) {
          orderedAdjacencyMatrix {
            orderedNodes {
              id
              text
              type
              hasChildren
              compactedFrom {
                text
              }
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
        children(compact: true) {
          nodes @skip(if: $ordered) {
            id
            text
            type
            hasChildren
            compactedFrom {
              text
            }
          }
          orderedAdjacencyMatrix @include(if: $ordered) {
            orderedNodes {
              id
              text
              type
              hasChildren
              compactedFrom {
                text
              }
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
  // The lone packages the row stands for, outermost first; empty if it isn't
  // folded.
  compactedFrom: { text: string }[];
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

// The module's level in the hierarchy: the same, cached query as when the
// row opens, so a merged row's children are loaded with it.
function moduleChildrenQueryOptions(scope: GraphScope, id: string) {
  return hierarchyTreeChildrenQueryOptions(scope, id, true);
}

// The package a row is drawn merged with (see `mergedPackage`). Loads the
// module's level whenever the row is a module that may merge.
export function useMergedPackage(
  scope: GraphScope,
  node: MergeCandidate & { id: string; hasChildren: boolean },
): TreeNode | undefined {
  const candidate = mayMerge(node) && node.hasChildren;
  const children = useQuery({
    ...moduleChildrenQueryOptions(scope, node.id),
    enabled: candidate,
  });
  return candidate ? mergedPackage(node, children.data) : undefined;
}

// The same, outside rendering (cached).
export async function fetchMergedPackage(
  queryClient: QueryClient,
  scope: GraphScope,
  node: MergeCandidate & { id: string; hasChildren: boolean },
): Promise<TreeNode | undefined> {
  if (!mayMerge(node) || !node.hasChildren) return undefined;
  return mergedPackage(
    node,
    await queryClient.fetchQuery(moduleChildrenQueryOptions(scope, node.id)),
  );
}

// The dependencies between the tree's visible rows: the aggregated weight from
// each row's subtree into each other's, as the cells of a matrix over them.
export const HierarchyArcsQuery = graphql(`
  query HierarchyArcs($view: String, $ids: [ID!]!, $kinds: [String!]) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        orderedAdjacencyMatrix(kinds: $kinds) {
          orderedNodes {
            id
          }
          cells {
            row
            column
            value
          }
        }
      }
    }
  }
`);

// A dependency between two rows: `from`'s subtree uses `to`'s.
export type TreeDependency = { from: string; to: string; weight: number };

// `ids` sorted, so the same rows share one cache entry whatever their order.
// The previous arcs stay on screen while the next ones load. Under a kind
// filter (`kinds`), the arcs count only the references of those kinds; the
// filter is sent only when there is one.
export function hierarchyArcsQueryOptions(
  scope: GraphScope,
  ids: string[],
  kinds: string[] | null,
) {
  const sorted = [...ids].sort();
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "arcs",
      sorted.join(","),
      kinds?.join(",") ?? "",
    ),
    async queryFn(): Promise<TreeDependency[]> {
      const data = await execute(HierarchyArcsQuery, {
        view: scope.view ?? null,
        ids: sorted,
        ...(kinds === null ? {} : { kinds }),
      });
      const matrix = data.hierarchicalGraph?.nodes?.orderedAdjacencyMatrix;
      if (!matrix) return [];
      const id = (index: number) => matrix.orderedNodes[index].id;
      return matrix.cells
        .filter((cell) => cell.row !== cell.column && cell.value > 0)
        .map((cell) => ({
          from: id(cell.row),
          to: id(cell.column),
          weight: cell.value,
        }));
    },
    placeholderData: keepPreviousData,
  });
}

// The rows above a picked node, as the trees fold them (#63): its display
// ancestors, nearest first. A link that names a pick opens the trees down to
// it.
export const DependencyPickPathQuery = graphql(`
  query DependencyPickPath($view: String, $id: ID!) {
    hierarchicalGraph(view: $view) {
      node(id: $id) {
        predecessors(compact: true) {
          id
        }
      }
    }
  }
`);

export function dependencyPickPathQueryOptions(scope: GraphScope, id: string) {
  return queryOptions({
    queryKey: graphQueryKey("hierarchy", scope, "pickPath", id),
    async queryFn(): Promise<string[]> {
      const data = await execute(DependencyPickPathQuery, {
        view: scope.view ?? null,
        id,
      });
      return (data.hierarchicalGraph?.node?.predecessors ?? []).map(
        (node) => node.id,
      );
    },
  });
}

// The find of the hierarchy (#106, WP4): modules, packages and types whose
// simple or qualified name contains the term, best first, with the row
// that stands for each (`displayNode`, a folded package's last package) and
// its ancestors, for its module.
export const FindNodesQuery = graphql(`
  query FindNodes($view: String, $name: String!, $limit: Int!) {
    hierarchicalGraph(view: $view) {
      findNodes(name: $name, limit: $limit) {
        id
        text
        type
        displayNode {
          id
        }
        predecessors {
          text
          type
        }
      }
    }
  }
`);

// The most hits the find asks for.
export const FIND_LIMIT = 20;

// The fewest characters the find searches with.
export const FIND_MIN_LENGTH = 2;

export type FoundNode = {
  id: string;
  text: string;
  type: string;
  // The row of the tree that stands for the node.
  displayId: string;
  // Where it lies: its module, its view group or, outside both, the top row
  // it lies in (External Types); none for a top row.
  module: { text: string; type: string } | undefined;
};

export function findNodesQueryOptions(scope: GraphScope, term: string) {
  return queryOptions({
    queryKey: graphQueryKey("hierarchy", scope, "findNodes", term),
    async queryFn(): Promise<FoundNode[]> {
      const data = await execute(FindNodesQuery, {
        view: scope.view ?? null,
        name: term,
        limit: FIND_LIMIT,
      });
      return (data.hierarchicalGraph?.findNodes ?? []).map(
        ({ displayNode, predecessors, ...node }) => ({
          ...node,
          displayId: displayNode.id,
          // The predecessors end at the root.
          module:
            predecessors.find((above) => above.type === "java.module") ??
            predecessors.find((above) => above.type === "view.group") ??
            (predecessors.length > 1 ? predecessors.at(-2) : undefined),
        }),
      );
    },
    enabled: term.length >= FIND_MIN_LENGTH,
    placeholderData: keepPreviousData,
  });
}
