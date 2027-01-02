import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import {
  SEARCH_MIN_LENGTH,
  type TreeSearchResult,
} from "@/design-system/graph/searchResult";
import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";
import { externalLast, treeSearchResult } from "@/hierarchy/queries";

import { filterKey, type ServerFilter } from "./dependencyFilters";
import { type SelfReferences, selfReferencesVariable } from "./selfReferences";

// The dependencies of the tree's selection (#77), as two dependency sets
// (#79): incoming, the dependencies into the selection's subtree from outside
// it; outgoing, those from it to outside; both with its self-references, or
// nothing else, as chosen (#110). The root is where the trees of their far
// ends start.
export const DependencySetQuery = graphql(`
  query DependencySet(
    $view: String
    $ids: [ID!]!
    $selfReferences: SelfReferences! = EXCLUDE
  ) {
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
        incomingDependencies(selfReferences: $selfReferences) {
          size
        }
        outgoingDependencies(selfReferences: $selfReferences) {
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
// crossing its border, the ones between its members self-references.
export type DependencySetInfo = {
  selection: DependencyNode[];
  root: DependencyNode;
  incoming: number;
  outgoing: number;
};

// `null` when a selected node isn't in the view.
export function dependencySetQueryOptions(
  scope: GraphScope,
  ids: string[],
  self: SelfReferences,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "dependencySet",
      ids.join(","),
      self,
    ),
    async queryFn(): Promise<DependencySetInfo | null> {
      const data = await execute(DependencySetQuery, {
        view: scope.view ?? null,
        ids,
        ...selfReferencesVariable(self),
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

// Where the picks in the dependency trees narrow the set: nodes on the
// source side, nodes on the target side, or both (#96); a dependency stays
// when its source is in one of the source side's nodes and its target in one
// of the target side's. An absent or empty side doesn't narrow.
export type DependencyPicks = {
  source?: readonly string[];
  target?: readonly string[];
};

function nodeSelection(picks: DependencyPicks) {
  return [
    ...(picks.source && picks.source.length > 0
      ? [
          {
            selectedNodeIds: [...picks.source],
            selectedNodesType: "SOURCE" as const,
          },
        ]
      : []),
    ...(picks.target && picks.target.length > 0
      ? [
          {
            selectedNodeIds: [...picks.target],
            selectedNodesType: "TARGET" as const,
          },
        ]
      : []),
  ];
}

// A side's picks in a query key: the same nodes in any order are the same
// key.
function pickKey(ids: readonly string[] | undefined): string {
  return [...(ids ?? [])].sort().join(",");
}

// One level of a dependency tree, folded like the hierarchy tree: the
// children of `parent` that hold an end on `side` of a dependency in the set
// of `direction`, narrowed by `picks`, each with how many.
export const DependencySetChildrenQuery = graphql(`
  query DependencySetChildren(
    $view: String
    $ids: [ID!]!
    $selfReferences: SelfReferences! = EXCLUDE
    $incoming: Boolean!
    $picks: [NodeSelection!]!
    $filter: DependencyFilter
    $parent: ID!
    $side: NodeType!
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies(selfReferences: $selfReferences)
          @include(if: $incoming) {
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
        outgoingDependencies(selfReferences: $selfReferences)
          @skip(if: $incoming) {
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
  self: SelfReferences,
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
      self,
      direction,
      pickKey(picks.source),
      pickKey(picks.target),
      side,
      parent,
      filterKey(filter),
    ),
    async queryFn(): Promise<DependencyNode[]> {
      const data = await execute(DependencySetChildrenQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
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

// The search of a dependency tree (#104): its rows whose name contains the
// term, with the rows above them. `OTHER`: the tree of the ends outside the
// selection (`Used by`, `Uses`); `OWN`: the Selection tree, of one set or of
// both.
export const DependencySearchQuery = graphql(`
  query DependencySearch(
    $view: String
    $ids: [ID!]!
    $selfReferences: SelfReferences! = EXCLUDE
    $text: String!
    $ends: DependencyEnds!
    $directions: [DependencyDirection!]!
    $incomingFilter: DependencyFilter
    $outgoingFilter: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        matchDependencyTree(
          text: $text
          ends: $ends
          directions: $directions
          incomingFilter: $incomingFilter
          outgoingFilter: $outgoingFilter
          selfReferences: $selfReferences
        ) {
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
`);

// The sets a searched tree is built from, each with its filter (`null`
// without one).
export type SearchedSets = Partial<
  Record<DependencyDirection, ServerFilter | null>
>;

export function dependencySearchQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  self: SelfReferences,
  ends: "OWN" | "OTHER",
  sets: SearchedSets,
  term: string,
) {
  const { incoming, outgoing } = sets;
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "search",
      selectionIds.join(","),
      self,
      ends,
      incoming === undefined ? "-" : filterKey(incoming),
      outgoing === undefined ? "-" : filterKey(outgoing),
      term,
    ),
    async queryFn(): Promise<TreeSearchResult> {
      const data = await execute(DependencySearchQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
        text: term,
        ends,
        directions: [
          ...(incoming === undefined ? [] : (["INCOMING"] as const)),
          ...(outgoing === undefined ? [] : (["OUTGOING"] as const)),
        ],
        ...(incoming ? { incomingFilter: incoming } : {}),
        ...(outgoing ? { outgoingFilter: outgoing } : {}),
      });
      const result = treeSearchResult(
        term,
        data.hierarchicalGraph?.nodes?.matchDependencyTree,
        (above) => above.text,
      );
      // The Selection tree keeps the selected nodes' order.
      return ends === "OWN"
        ? result
        : { ...result, rows: externalLast(result.rows) };
    },
    enabled: term.length >= SEARCH_MIN_LENGTH,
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
    $selfReferences: SelfReferences! = EXCLUDE
    $incomingFilter: DependencyFilter
    $outgoingFilter: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies(selfReferences: $selfReferences) {
          filteredDependencies(nodeSelection: [], filter: $incomingFilter) {
            size
          }
        }
        outgoingDependencies(selfReferences: $selfReferences) {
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
  self: SelfReferences,
  incomingFilter: ServerFilter | null,
  outgoingFilter: ServerFilter | null,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "directionSizes",
      selectionIds.join(","),
      self,
      filterKey(incomingFilter),
      filterKey(outgoingFilter),
    ),
    async queryFn(): Promise<Record<DependencyDirection, number>> {
      const data = await execute(DependencyDirectionSizesQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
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
    $selfReferences: SelfReferences! = EXCLUDE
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
        incomingDependencies(selfReferences: $selfReferences)
          @include(if: $incoming) {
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
                    id
                    text
                    type
                  }
                }
                targetNode {
                  id
                  text
                  type
                  predecessors {
                    id
                    text
                    type
                  }
                }
              }
            }
          }
        }
        outgoingDependencies(selfReferences: $selfReferences)
          @skip(if: $incoming) {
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
                    id
                    text
                    type
                  }
                }
                targetNode {
                  id
                  text
                  type
                  predecessors {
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
    }
  }
`);

export type DependencyEnd = { id: string; text: string; type: string };

// An end of a listed dependency, with the module it is in (its artifact
// key; External Types for a type outside the workspace), its package (its
// qualified name; `""` in the default package), in a hierarchy view the view
// group it is in, and the child of the root it is under (a module, External
// Types, a view's top group).
export type DependencyListEnd = DependencyEnd & {
  module: string | undefined;
  package: string;
  group: string | undefined;
  top: string | undefined;
  // The nodes of the module, the package and the view group, to select
  // them (`undefined` without one).
  moduleId: string | undefined;
  packageId: string | undefined;
  groupId: string | undefined;
  // Every node above it, nearest first, up to the root.
  path: string[];
};

export type DependencyListEntry = {
  id: string;
  weight: number;
  // What its references are, the most frequent first.
  kinds: { kind: string; count: number }[];
  source: DependencyListEnd;
  target: DependencyListEnd;
};

type EndWithAncestors = DependencyEnd & {
  predecessors: { id: string; text: string; type: string }[];
};

function listEnd({
  predecessors,
  ...end
}: EndWithAncestors): DependencyListEnd {
  const module = predecessors.find((node) => node.type === "java.module");
  const package_ = predecessors.find((node) => node.type === "java.package");
  const group = predecessors.find((node) => node.type === "view.group");
  return {
    ...end,
    module: module?.text,
    package: package_?.text ?? "",
    group: group?.text,
    moduleId: module?.id,
    packageId: package_?.id,
    groupId: group?.id,
    path: predecessors.map((node) => node.id),
    // The predecessors end at the root.
    top: predecessors.at(-2)?.text,
  };
}

// The dependency list's set: at most `DEPENDENCY_GROUP_LIMIT` of its
// dependencies (all of them, unless `total` is larger).
export type DependencyListSet = {
  total: number;
  // The individual references all of them stand for.
  references: number;
  dependencies: DependencyListEntry[];
  // The selected nodes, by id.
  picked: Map<string, DependencyEnd>;
};

// The most dependencies the list shows (#106): it groups them all at once,
// asked for as one page of this size. A larger set isn't listed; the list
// says why (grouping on the server: #107).
export const DEPENDENCY_GROUP_LIMIT = 2000;

export function dependencyListQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  self: SelfReferences,
  direction: DependencyDirection,
  picks: DependencyPicks,
  filter: ServerFilter | null,
) {
  const page = 1;
  const pageSize = DEPENDENCY_GROUP_LIMIT;
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "dependencyList",
      selectionIds.join(","),
      self,
      direction,
      pickKey(picks.source),
      pickKey(picks.target),
      filterKey(filter),
    ),
    async queryFn(): Promise<DependencyListSet> {
      const data = await execute(DependencySetPageQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
        incoming: direction === "incoming",
        picks: nodeSelection(picks),
        ...(filter === null ? {} : { filter }),
        picked: [
          ...new Set([...(picks.source ?? []), ...(picks.target ?? [])]),
        ],
        page,
        pageSize,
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
// the kind filter: what ticking a kind would add. `shared`: the
// self-references in both sets, to count them once.
export const DependencyKindCountsQuery = graphql(`
  query DependencyKindCounts(
    $view: String
    $ids: [ID!]!
    $selfReferences: SelfReferences! = EXCLUDE
    $withIncoming: Boolean!
    $withOutgoing: Boolean!
    $withShared: Boolean! = false
    $incomingPicks: [NodeSelection!]!
    $outgoingPicks: [NodeSelection!]!
    $incomingFilter: DependencyFilter
    $outgoingFilter: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies(selfReferences: $selfReferences)
          @include(if: $withIncoming) {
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
        outgoingDependencies(selfReferences: $selfReferences)
          @include(if: $withOutgoing) {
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
        shared: incomingDependencies(selfReferences: ONLY)
          @include(if: $withShared) {
          filteredDependencies(
            nodeSelection: $incomingPicks
            filter: $incomingFilter
          ) {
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
  }
`);

// One set's part of the kind counts: its picks and its filter without the
// kinds; `null` when the set isn't on display.
export type KindCountSet = {
  picks: DependencyPicks;
  filter: ServerFilter | null;
} | null;

// Whether the two sets on display share dependencies: the self-references,
// which are in both.
function sharesSelfReferences(
  self: SelfReferences,
  incoming: object | null,
  outgoing: object | null,
): boolean {
  return self !== "exclude" && incoming !== null && outgoing !== null;
}

function kindCountPart(set: KindCountSet): string {
  return set === null
    ? "-"
    : `${pickKey(set.picks.source)}|${pickKey(set.picks.target)}|${filterKey(set.filter)}`;
}

export function dependencyKindCountsQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  self: SelfReferences,
  incoming: KindCountSet,
  outgoing: KindCountSet,
) {
  return queryOptions({
    queryKey: graphQueryKey(
      "start",
      scope,
      "kindCounts",
      selectionIds.join(","),
      self,
      kindCountPart(incoming),
      kindCountPart(outgoing),
    ),
    async queryFn(): Promise<Map<string, number>> {
      const data = await execute(DependencyKindCountsQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
        withIncoming: incoming !== null,
        withOutgoing: outgoing !== null,
        ...(sharesSelfReferences(self, incoming, outgoing)
          ? { withShared: true }
          : {}),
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
      for (const entry of set?.shared?.filteredDependencies.filteredDependencies
        .kindCounts ?? []) {
        counts.set(entry.kind, (counts.get(entry.kind) ?? 0) - entry.count);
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
    $selfReferences: SelfReferences! = EXCLUDE
    $withIncoming: Boolean!
    $withOutgoing: Boolean!
    $withShared: Boolean! = false
    $incomingWith: DependencyFilter
    $incomingWithout: DependencyFilter
    $outgoingWith: DependencyFilter
    $outgoingWithout: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies(selfReferences: $selfReferences)
          @include(if: $withIncoming) {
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
        outgoingDependencies(selfReferences: $selfReferences)
          @include(if: $withOutgoing) {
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
        shared: incomingDependencies(selfReferences: ONLY)
          @include(if: $withShared) {
          with: filteredDependencies(nodeSelection: [], filter: $incomingWith) {
            with: filteredDependencies(
              nodeSelection: []
              filter: $outgoingWith
            ) {
              size
            }
            without: filteredDependencies(
              nodeSelection: []
              filter: $outgoingWithout
            ) {
              size
            }
          }
          without: filteredDependencies(
            nodeSelection: []
            filter: $incomingWithout
          ) {
            with: filteredDependencies(
              nodeSelection: []
              filter: $outgoingWith
            ) {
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
  }
`);

// One set's two filters: with the tree's marks, and without them.
export type IgnoreEffectSet = {
  with: ServerFilter | null;
  without: ServerFilter | null;
} | null;

// The dependencies a tree's marks remove from its sets, each counted once.
export function ignoredDependenciesQueryOptions(
  scope: GraphScope,
  selectionIds: string[],
  self: SelfReferences,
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
      self,
      part(incoming),
      part(outgoing),
    ),
    async queryFn(): Promise<number> {
      const data = await execute(IgnoredDependenciesQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
        withIncoming: incoming !== null,
        withOutgoing: outgoing !== null,
        ...(sharesSelfReferences(self, incoming, outgoing)
          ? { withShared: true }
          : {}),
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
      // A self-reference the marks take out of both sets counts once: of
      // those in both without the marks, the ones in neither with them.
      const shared = set?.shared;
      const twice = shared
        ? shared.without.without.size -
          shared.with.without.size -
          shared.without.with.size +
          shared.with.with.size
        : 0;
      return (
        removed(set?.incomingDependencies) +
        removed(set?.outgoingDependencies) -
        twice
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
    $selfReferences: SelfReferences! = EXCLUDE
    $incoming: Boolean!
    $picks: [NodeSelection!]!
    $withoutKinds: DependencyFilter
  ) {
    hierarchicalGraph(view: $view) {
      nodes(ids: $ids) {
        incomingDependencies(selfReferences: $selfReferences)
          @include(if: $incoming) {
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
        outgoingDependencies(selfReferences: $selfReferences)
          @skip(if: $incoming) {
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
  self: SelfReferences,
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
      self,
      direction,
      pickKey(picks.source),
      pickKey(picks.target),
      filterKey(withoutKinds),
    ),
    async queryFn(): Promise<EmptyHint> {
      const data = await execute(DependencyEmptyHintQuery, {
        view: scope.view ?? null,
        ids: selectionIds,
        ...selfReferencesVariable(self),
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
