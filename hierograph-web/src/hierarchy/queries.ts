import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import {
  SEARCH_MIN_LENGTH,
  type TreeSearchResult,
  type TreeSearchRow,
} from "@/design-system/graph/searchResult";
import { treeNodeKind, treeNodeLabel } from "@/design-system/graph/treeLabels";
import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";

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

// The search of the hierarchy (#104): the rows of the tree whose name
// contains the term, with their display ancestors, in the order of the
// tree's levels.
export const HierarchySearchQuery = graphql(`
  query HierarchySearch($view: String, $text: String!) {
    hierarchicalGraph(view: $view) {
      rootNode {
        children(compact: true) {
          matchTree(text: $text) {
            total
            bestId
            rows {
              parentId
              matches
              node {
                id
                text
                type
              }
            }
          }
        }
      }
    }
  }
`);

export function hierarchySearchQueryOptions(scope: GraphScope, term: string) {
  return queryOptions({
    queryKey: graphQueryKey("hierarchy", scope, "search", term),
    async queryFn(): Promise<TreeSearchResult> {
      const data = await execute(HierarchySearchQuery, {
        view: scope.view ?? null,
        text: term,
      });
      const found = data.hierarchicalGraph?.rootNode.children.matchTree;
      const result = treeSearchResult(term, found, (above, textAbove) =>
        // A view group's children are labelled relative to the row above the
        // group.
        treeNodeKind(above.type, above.text) === "group"
          ? textAbove
          : above.text,
      );
      return { ...result, rows: externalLast(result.rows) };
    },
    enabled: term.length >= SEARCH_MIN_LENGTH,
    placeholderData: keepPreviousData,
  });
}

type MatchTree = {
  total: number;
  bestId?: string | null;
  rows: {
    parentId?: string | null;
    matches: boolean;
    node: { id: string; text: string; type: string };
  }[];
};

// A search's answer as the window draws it, each row labelled as in its tree:
// relative to a text, which `labelText` gives for the row above, from that row
// and the text it was labelled relative to itself ("" at the top).
export function treeSearchResult(
  term: string,
  found: MatchTree | null | undefined,
  labelText: (
    above: { text: string; type: string },
    textAbove: string,
  ) => string,
): TreeSearchResult {
  // For the rows below each row; a parent comes before them.
  const texts = new Map<string, string>();
  const rows = (found?.rows ?? []).map(({ node, parentId, matches }) => {
    const textAbove = parentId ? (texts.get(parentId) ?? "") : "";
    texts.set(node.id, labelText(node, textAbove));
    return {
      id: node.id,
      parentId: parentId ?? null,
      matches,
      type: node.type,
      text: node.text,
      label: treeNodeLabel(node.type, node.text, textAbove),
    };
  });
  return {
    term,
    total: found?.total ?? 0,
    bestId: found?.bestId ?? null,
    rows,
  };
}

// External Types and what is below it after everything else, as the tree
// draws them.
export function externalLast(rows: TreeSearchRow[]): TreeSearchRow[] {
  const start = rows.findIndex(
    (row) =>
      row.parentId === null && treeNodeKind(row.type, row.text) === "external",
  );
  if (start < 0) return rows;
  const next = rows.findIndex(
    (row, index) => index > start && row.parentId === null,
  );
  if (next < 0) return rows;
  return [
    ...rows.slice(0, start),
    ...rows.slice(next),
    ...rows.slice(start, next),
  ];
}
