import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";

import { filterKey, type ServerFilter } from "./dependencyFilters";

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
    queryKey: graphQueryKey("start", scope, "tree", "root"),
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
    queryKey: graphQueryKey("start", scope, "tree", id),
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

// The dependencies of the tree's selection (#77), as two dependency sets
// (#79): incoming, the dependencies into the selection's subtree from outside
// it; outgoing, those from it to outside. The root is where the trees of
// their far ends start.
export const DependencySetQuery = graphql(`
  query DependencySet($view: String, $ids: [ID!]!) {
    hierarchicalGraph(view: $view) {
      rootNode {
        id
        text
        type
        hasChildren
        compactedFrom {
          text
        }
      }
      nodes(ids: $ids) {
        nodes {
          id
          text
          type
          hasChildren
          compactedFrom {
            text
          }
        }
        incomingDependencies {
          size
        }
        outgoingDependencies {
          size
        }
      }
    }
  }
`);

export type DependencyDirection = "incoming" | "outgoing";

// The two sides of a dependency: `SOURCE` depends on `TARGET`. The selection
// holds the targets of the incoming dependencies and the sources of the
// outgoing ones.
export type DependencySide = "SOURCE" | "TARGET";

// A row of a dependency tree, as the hierarchy tree has its rows: folded
// (#63), naming the lone packages it stands for.
export type DependencyNode = {
  id: string;
  text: string;
  type: string;
  hasChildren: boolean;
  compactedFrom: { text: string }[];
  // In a tree of a set's side: the dependencies with their end there in the
  // row's subtree, and their references.
  dependencies?: number;
  references?: number;
};

// The selection (one node, or a group of them in the order selected), the
// root, and how many dependencies each set holds: a group's are those
// crossing its border, the ones between its members left out.
export type DependencySetInfo = {
  selection: DependencyNode[];
  root: DependencyNode;
  incoming: number;
  outgoing: number;
};

// `null` when a selected node isn't in the view.
export function dependencySetQueryOptions(scope: GraphScope, ids: string[]) {
  return queryOptions({
    queryKey: graphQueryKey("start", scope, "dependencySet", ids.join(",")),
    async queryFn(): Promise<DependencySetInfo | null> {
      const data = await execute(DependencySetQuery, {
        view: scope.view ?? null,
        ids,
      });
      const graph = data.hierarchicalGraph;
      const set = graph?.nodes;
      if (!graph || !set || set.nodes.length < ids.length) return null;
      return {
        selection: set.nodes,
        root: graph.rootNode,
        incoming: set.incomingDependencies.size,
        outgoing: set.outgoingDependencies.size,
      };
    },
  });
}

// Where a selection in the dependency trees narrows the set: a node on the
// source side, one on the target side, or both. An absent side doesn't
// narrow.
export type DependencyPicks = { source?: string; target?: string };

function nodeSelection(picks: DependencyPicks) {
  return [
    ...(picks.source
      ? [
          {
            selectedNodeIds: [picks.source],
            selectedNodesType: "SOURCE" as const,
          },
        ]
      : []),
    ...(picks.target
      ? [
          {
            selectedNodeIds: [picks.target],
            selectedNodesType: "TARGET" as const,
          },
        ]
      : []),
  ];
}

// One level of a dependency tree, folded like the hierarchy tree: the
// children of `parent` that hold an end on `side` of a dependency in the set
// of `direction`, narrowed by `picks`, each with how many.
export const DependencySetChildrenQuery = graphql(`
  query DependencySetChildren(
    $view: String
    $ids: [ID!]!
    $incoming: Boolean!
    $picks: [NodeSelection!]!
    $filter: DependencyFilter
    $parent: ID!
    $side: NodeType!
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies @include(if: $incoming) {
          filteredDependencies(nodeSelection: $picks, filter: $filter) {
            filteredChildrenWithCounts(
              parentNode: $parent
              parentNodeType: $side
              compact: true
            ) {
              node {
                id
                text
                type
                hasChildren
                compactedFrom {
                  text
                }
              }
              dependencies
              references
            }
          }
        }
        outgoingDependencies @skip(if: $incoming) {
          filteredDependencies(nodeSelection: $picks, filter: $filter) {
            filteredChildrenWithCounts(
              parentNode: $parent
              parentNodeType: $side
              compact: true
            ) {
              node {
                id
                text
                type
                hasChildren
                compactedFrom {
                  text
                }
              }
              dependencies
              references
            }
          }
        }
      }
    }
  }
`);

// `filter`: the set's dependency filter, sent only when there is one (the
// request is then the same as without filters).
export function dependencySetChildrenQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  direction: DependencyDirection,
  picks: DependencyPicks,
  parent: string,
  side: DependencySide,
  filter: ServerFilter | null,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "dependencySetChildren",
      selectionIds.join(","),
      direction,
      picks.source ?? "",
      picks.target ?? "",
      side,
      parent,
      filterKey(filter),
    ),
    async queryFn(): Promise<DependencyNode[]> {
      const data = await execute(DependencySetChildrenQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        incoming: direction === "incoming",
        picks: nodeSelection(picks),
        ...(filter === null ? {} : { filter }),
        parent,
        side,
      });
      const selection = data.hierarchicalGraph?.nodes;
      const set =
        direction === "incoming"
          ? selection?.incomingDependencies
          : selection?.outgoingDependencies;
      return (set?.filteredDependencies.filteredChildrenWithCounts ?? []).map(
        (child) => ({
          ...child.node,
          dependencies: child.dependencies,
          references: child.references,
        }),
      );
    },
    // While a filtered level loads, the previous one stays on screen.
    placeholderData: keepPreviousData,
  });
}

// The sizes of both sets with the filters applied and without picks: the
// counts of the direction control and of the stub of the side not shown.
// Sent only while a filter is set; without one they are the set's sizes.
export const DependencyDirectionSizesQuery = graphql(`
  query DependencyDirectionSizes(
    $view: String
    $ids: [ID!]!
    $incomingFilter: DependencyFilter
    $outgoingFilter: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies {
          filteredDependencies(nodeSelection: [], filter: $incomingFilter) {
            size
          }
        }
        outgoingDependencies {
          filteredDependencies(nodeSelection: [], filter: $outgoingFilter) {
            size
          }
        }
      }
    }
  }
`);

export function dependencyDirectionSizesQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  incomingFilter: ServerFilter | null,
  outgoingFilter: ServerFilter | null,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "directionSizes",
      selectionIds.join(","),
      filterKey(incomingFilter),
      filterKey(outgoingFilter),
    ),
    async queryFn(): Promise<Record<DependencyDirection, number>> {
      const data = await execute(DependencyDirectionSizesQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...(incomingFilter === null ? {} : { incomingFilter }),
        ...(outgoingFilter === null ? {} : { outgoingFilter }),
      });
      const set = data.hierarchicalGraph?.nodes;
      return {
        incoming: set?.incomingDependencies.filteredDependencies.size ?? 0,
        outgoing: set?.outgoingDependencies.filteredDependencies.size ?? 0,
      };
    },
    placeholderData: keepPreviousData,
  });
}

// One page of a set's dependencies, narrowed by the picks, with the picked
// nodes' names.
export const DependencySetPageQuery = graphql(`
  query DependencySetPage(
    $view: String
    $ids: [ID!]!
    $incoming: Boolean!
    $picks: [NodeSelection!]!
    $filter: DependencyFilter
    $picked: [ID!]!
    $page: Int!
    $pageSize: Int!
  ) {
    hierarchicalGraph(view: $view) {
      picked: nodes(ids: $picked) {
        nodes {
          id
          text
          type
        }
      }
      nodes(ids: $ids) {
        incomingDependencies @include(if: $incoming) {
          filteredDependencies(nodeSelection: $picks, filter: $filter) {
            references
            dependencyPage(pageNumber: $page, pageSize: $pageSize) {
              pageInfo {
                pageNumber
                maxPages
                totalCount
              }
              dependencies {
                id
                weight
                kinds {
                  kind
                  count
                }
                sourceNode {
                  id
                  text
                  type
                  predecessors {
                    text
                    type
                  }
                }
                targetNode {
                  id
                  text
                  type
                  predecessors {
                    text
                    type
                  }
                }
              }
            }
          }
        }
        outgoingDependencies @skip(if: $incoming) {
          filteredDependencies(nodeSelection: $picks, filter: $filter) {
            references
            dependencyPage(pageNumber: $page, pageSize: $pageSize) {
              pageInfo {
                pageNumber
                maxPages
                totalCount
              }
              dependencies {
                id
                weight
                kinds {
                  kind
                  count
                }
                sourceNode {
                  id
                  text
                  type
                  predecessors {
                    text
                    type
                  }
                }
                targetNode {
                  id
                  text
                  type
                  predecessors {
                    text
                    type
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`);

export type DependencyEnd = { id: string; text: string; type: string };

// An end of a listed dependency, with the module it is in (its artifact
// key; External Types for a type outside the workspace).
export type DependencyListEnd = DependencyEnd & { module: string | undefined };

export type DependencyListEntry = {
  id: string;
  weight: number;
  // What its references are, the most frequent first.
  kinds: { kind: string; count: number }[];
  source: DependencyListEnd;
  target: DependencyListEnd;
};

type EndWithAncestors = DependencyEnd & {
  predecessors: { text: string; type: string }[];
};

function listEnd({
  predecessors,
  ...end
}: EndWithAncestors): DependencyListEnd {
  return {
    ...end,
    module: predecessors.find((node) => node.type === "java.module")?.text,
  };
}

export type DependencyListPage = {
  page: number;
  pages: number;
  total: number;
  // The individual references all of them stand for.
  references: number;
  dependencies: DependencyListEntry[];
  // The selected nodes, by id.
  picked: Map<string, DependencyEnd>;
};

export const DEPENDENCY_PAGE_SIZE = 50;

export function dependencySetPageQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  direction: DependencyDirection,
  picks: DependencyPicks,
  page: number,
  filter: ServerFilter | null,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "dependencySetPage",
      selectionIds.join(","),
      direction,
      picks.source ?? "",
      picks.target ?? "",
      page,
      filterKey(filter),
    ),
    async queryFn(): Promise<DependencyListPage> {
      const data = await execute(DependencySetPageQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        incoming: direction === "incoming",
        picks: nodeSelection(picks),
        ...(filter === null ? {} : { filter }),
        picked: [picks.source, picks.target].filter(
          (id): id is string => id !== undefined,
        ),
        page,
        pageSize: DEPENDENCY_PAGE_SIZE,
      });
      const graph = data.hierarchicalGraph;
      const set =
        direction === "incoming"
          ? graph?.nodes?.incomingDependencies
          : graph?.nodes?.outgoingDependencies;
      const result = set?.filteredDependencies.dependencyPage;
      const references = set?.filteredDependencies.references ?? 0;
      const picked = new Map(
        (graph?.picked?.nodes ?? []).map((node) => [node.id, node]),
      );
      return {
        page: result?.pageInfo.pageNumber ?? page,
        pages: result?.pageInfo.maxPages ?? 0,
        total: result?.pageInfo.totalCount ?? 0,
        references,
        dependencies: (result?.dependencies ?? []).map((dependency) => ({
          id: dependency.id,
          weight: dependency.weight,
          kinds: dependency.kinds,
          source: listEnd(dependency.sourceNode),
          target: listEnd(dependency.targetNode),
        })),
        picked,
      };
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
    queryKey: graphQueryKey("start", scope, "pickPath", id),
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

// The vocabulary of the kind filter: every kind of dependency in the graph.
export const DependencyKindsQuery = graphql(`
  query DependencyKinds($view: String) {
    hierarchicalGraph(view: $view) {
      dependencyKinds
    }
  }
`);

export function dependencyKindsQueryOptions(scope: GraphScope) {
  return queryOptions({
    queryKey: graphQueryKey("start", scope, "dependencyKinds"),
    async queryFn(): Promise<string[]> {
      const data = await execute(DependencyKindsQuery, {
        view: scope.view ?? null,
      });
      return data.hierarchicalGraph?.dependencyKinds ?? [];
    },
  });
}

// The references per kind of the sets on display, with every constraint but
// the kind filter: what ticking a kind would add.
export const DependencyKindCountsQuery = graphql(`
  query DependencyKindCounts(
    $view: String
    $ids: [ID!]!
    $withIncoming: Boolean!
    $withOutgoing: Boolean!
    $incomingPicks: [NodeSelection!]!
    $outgoingPicks: [NodeSelection!]!
    $incomingFilter: DependencyFilter
    $outgoingFilter: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies @include(if: $withIncoming) {
          filteredDependencies(
            nodeSelection: $incomingPicks
            filter: $incomingFilter
          ) {
            kindCounts {
              kind
              count
            }
          }
        }
        outgoingDependencies @include(if: $withOutgoing) {
          filteredDependencies(
            nodeSelection: $outgoingPicks
            filter: $outgoingFilter
          ) {
            kindCounts {
              kind
              count
            }
          }
        }
      }
    }
  }
`);

// One set's part of the kind counts: its picks and its filter without the
// kinds; `null` when the set isn't on display.
export type KindCountSet = {
  picks: DependencyPicks;
  filter: ServerFilter | null;
} | null;

function kindCountPart(set: KindCountSet): string {
  return set === null
    ? "-"
    : `${set.picks.source ?? ""}|${set.picks.target ?? ""}|${filterKey(set.filter)}`;
}

export function dependencyKindCountsQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  incoming: KindCountSet,
  outgoing: KindCountSet,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "kindCounts",
      selectionIds.join(","),
      kindCountPart(incoming),
      kindCountPart(outgoing),
    ),
    async queryFn(): Promise<Map<string, number>> {
      const data = await execute(DependencyKindCountsQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        withIncoming: incoming !== null,
        withOutgoing: outgoing !== null,
        incomingPicks: nodeSelection(incoming?.picks ?? {}),
        outgoingPicks: nodeSelection(outgoing?.picks ?? {}),
        ...(incoming?.filter ? { incomingFilter: incoming.filter } : {}),
        ...(outgoing?.filter ? { outgoingFilter: outgoing.filter } : {}),
      });
      const set = data.hierarchicalGraph?.nodes;
      const counts = new Map<string, number>();
      for (const entry of [
        ...(set?.incomingDependencies?.filteredDependencies.kindCounts ?? []),
        ...(set?.outgoingDependencies?.filteredDependencies.kindCounts ?? []),
      ]) {
        counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + entry.count);
      }
      return counts;
    },
    placeholderData: keepPreviousData,
  });
}

// A marked node of a tree (an ignored or a kept one), for its name and its
// path: the ids of its predecessors as the trees show them, nearest first.
export const IgnoreMarksQuery = graphql(`
  query IgnoreMarks($view: String, $ids: [ID!]!) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        nodes {
          id
          text
          type
          predecessors(compact: true) {
            id
          }
        }
      }
    }
  }
`);

export type MarkedNode = DependencyEnd & { path: string[] };

// One marked node, `null` when the graph doesn't know the id. One query per
// node, so a new mark asks only for itself (and a toggle seeds it).
export function ignoreMarkQueryOptions(scope: GraphScope, id: string) {
  return queryOptions({
    queryKey: graphQueryKey("start", scope, "ignoreMark", id),
    async queryFn(): Promise<MarkedNode | null> {
      const data = await execute(IgnoreMarksQuery, {
        view: scope.view ?? null,
        ids: [id],
      });
      const node = data.hierarchicalGraph?.nodes?.nodes.find(
        (candidate) => candidate.id === id,
      );
      if (!node) return null;
      return {
        id: node.id,
        text: node.text,
        type: node.type,
        path: node.predecessors.map((predecessor) => predecessor.id),
      };
    },
  });
}

// What a tree's ignored nodes take out: the size of each set it constrains
// with every filter, and without that tree's marks. No picks: the number
// belongs to the marks, not to what is picked.
export const IgnoredDependenciesQuery = graphql(`
  query IgnoredDependencies(
    $view: String
    $ids: [ID!]!
    $withIncoming: Boolean!
    $withOutgoing: Boolean!
    $incomingWith: DependencyFilter
    $incomingWithout: DependencyFilter
    $outgoingWith: DependencyFilter
    $outgoingWithout: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies @include(if: $withIncoming) {
          with: filteredDependencies(nodeSelection: [], filter: $incomingWith) {
            size
          }
          without: filteredDependencies(
            nodeSelection: []
            filter: $incomingWithout
          ) {
            size
          }
        }
        outgoingDependencies @include(if: $withOutgoing) {
          with: filteredDependencies(nodeSelection: [], filter: $outgoingWith) {
            size
          }
          without: filteredDependencies(
            nodeSelection: []
            filter: $outgoingWithout
          ) {
            size
          }
        }
      }
    }
  }
`);

// One set's two filters: with the tree's marks, and without them.
export type IgnoreEffectSet = {
  with: ServerFilter | null;
  without: ServerFilter | null;
} | null;

// The dependencies a tree's marks remove, summed over its sets.
export function ignoredDependenciesQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  incoming: IgnoreEffectSet,
  outgoing: IgnoreEffectSet,
) {
  const part = (set: IgnoreEffectSet) =>
    set === null ? "-" : `${filterKey(set.with)}|${filterKey(set.without)}`;
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "ignoredDependencies",
      selectionIds.join(","),
      part(incoming),
      part(outgoing),
    ),
    async queryFn(): Promise<number> {
      const data = await execute(IgnoredDependenciesQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        withIncoming: incoming !== null,
        withOutgoing: outgoing !== null,
        ...(incoming?.with ? { incomingWith: incoming.with } : {}),
        ...(incoming?.without ? { incomingWithout: incoming.without } : {}),
        ...(outgoing?.with ? { outgoingWith: outgoing.with } : {}),
        ...(outgoing?.without ? { outgoingWithout: outgoing.without } : {}),
      });
      const set = data.hierarchicalGraph?.nodes;
      const removed = (
        counts:
          | { with: { size: number }; without: { size: number } }
          | null
          | undefined,
      ) => (counts ? counts.without.size - counts.with.size : 0);
      return (
        removed(set?.incomingDependencies) + removed(set?.outgoingDependencies)
      );
    },
    placeholderData: keepPreviousData,
  });
}

// For an empty list under filters: the set's size and references without
// the kind filter, and without any filter; the picks stay.
export const DependencyEmptyHintQuery = graphql(`
  query DependencyEmptyHint(
    $view: String
    $ids: [ID!]!
    $incoming: Boolean!
    $picks: [NodeSelection!]!
    $withoutKinds: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies @include(if: $incoming) {
          withoutKinds: filteredDependencies(
            nodeSelection: $picks
            filter: $withoutKinds
          ) {
            size
            references
          }
          withoutFilters: filteredDependencies(nodeSelection: $picks) {
            size
            references
          }
        }
        outgoingDependencies @skip(if: $incoming) {
          withoutKinds: filteredDependencies(
            nodeSelection: $picks
            filter: $withoutKinds
          ) {
            size
            references
          }
          withoutFilters: filteredDependencies(nodeSelection: $picks) {
            size
            references
          }
        }
      }
    }
  }
`);

export type SetCount = { size: number; references: number };

export type EmptyHint = { withoutKinds: SetCount; withoutFilters: SetCount };

export function dependencyEmptyHintQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  direction: DependencyDirection,
  picks: DependencyPicks,
  withoutKinds: ServerFilter | null,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "emptyHint",
      selectionIds.join(","),
      direction,
      picks.source ?? "",
      picks.target ?? "",
      filterKey(withoutKinds),
    ),
    async queryFn(): Promise<EmptyHint> {
      const data = await execute(DependencyEmptyHintQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        incoming: direction === "incoming",
        picks: nodeSelection(picks),
        ...(withoutKinds === null ? {} : { withoutKinds }),
      });
      const selection = data.hierarchicalGraph?.nodes;
      const set =
        direction === "incoming"
          ? selection?.incomingDependencies
          : selection?.outgoingDependencies;
      const none = { size: 0, references: 0 };
      return {
        withoutKinds: set?.withoutKinds ?? none,
        withoutFilters: set?.withoutFilters ?? none,
      };
    },
  });
}
