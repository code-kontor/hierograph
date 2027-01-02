// Records the GraphQL fixtures the browser tests run against, from a running
// Hierograph server serving the fixture-app (see README.md in this directory).
//
//   pnpm fixtures:record                      the default scenario: a loaded graph
//   pnpm fixtures:record --scenario no-graph  a server without a graph
//
// Writes `<Operation>.json` (default scenario) or `<Operation>.<scenario>.json`
// next to this script. Responses are normalised (normalize.ts), so re-recording
// unchanged data yields identical files.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { GraphQLClient } from "graphql-request";

import {
  DependencyDirectionSizesDocument,
  DependencyEmptyHintDocument,
  DependencyKindCountsDocument,
  DependencyKindsDocument,
  DependencyPickPathDocument,
  DependencySearchDocument,
  DependencySetChildrenDocument,
  DependencySetDocument,
  DependencySetPageDocument,
  GraphStatusDocument,
  HierarchyArcsDocument,
  HierarchySearchDocument,
  HierarchyTreeChildrenDocument,
  HierarchyTreeRootDocument,
  HierarchyViewsDocument,
  IgnoredDependenciesDocument,
  IgnoreMarksDocument,
  NodeCopyDetailsDocument,
  ServerStatusDocument,
  StructureCellsDocument,
  StructureGivenDocument,
  StructureLevelDocument,
  StructureNodePathDocument,
  StructureRootDocument,
  ViewExclusionsDocument,
} from "../../graphql/generated/graphql.ts";
import { normalize } from "./normalize.ts";

const GRAPHQL_URL =
  process.env.HIEROGRAPH_GRAPHQL_URL ?? "http://localhost:8765/graphql";
const FIXTURES_DIR = import.meta.dirname;

// The operations without variables, recorded in every scenario. A new
// operation the tests need is added here, or below like the tree queries when
// it takes variables (and a handler in ../msw/handlers.ts).
const OPERATIONS = [
  { name: "GraphStatus", document: GraphStatusDocument },
  { name: "HierarchyViews", document: HierarchyViewsDocument },
  { name: "ServerStatus", document: ServerStatusDocument },
  { name: "ViewExclusions", document: ViewExclusionsDocument },
] as const;

const { values } = parseArgs({
  options: { scenario: { type: "string", default: "default" } },
});
const scenario = values.scenario;
const client = new GraphQLClient(GRAPHQL_URL);

type Entry = { variables: Record<string, unknown>; data: unknown };

function write(name: string, entries: Entry[]) {
  const file = resolve(
    FIXTURES_DIR,
    scenario === "default" ? `${name}.json` : `${name}.${scenario}.json`,
  );
  const fixture = { operation: name, scenario, entries };
  writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`Recorded ${name} (${scenario}) → ${file}`);
}

for (const operation of OPERATIONS) {
  const data = await client.request<Record<string, unknown>>(
    operation.document,
  );
  write(operation.name, [{ variables: {}, data: normalize(data as never) }]);
}

// The hierarchy tree, only with a graph: the complete tree (the fixture-app is
// small), in the scanned hierarchy, in the `layers` view, whose groups sit
// deep inside the module, and in the `locations` view, which excludes a tenant. Each level is asked for as the screen asks for it:
// in dependency order, a type's members in source order (`ordersChildren`).
type TreeNode = {
  id: string;
  text: string;
  type: string;
  hasChildren: boolean;
};
type TreeChildren = {
  nodes?: TreeNode[];
  orderedAdjacencyMatrix?: { orderedNodes: TreeNode[] };
};

// The screen's rules (start/treeLabels.ts), repeated here: the recorder may
// not import a screen (dependency-cruiser's folder cycles). Should they drift
// apart, the tests fail on a request without a recorded answer.
const TYPE_KINDS = new Set([
  "java.class",
  "java.interface",
  "java.enum",
  "java.record",
  "java.annotation",
  "external.type",
]);
// A type's children are its members, which keep source order.
const ordersChildren = (node: TreeNode) => !TYPE_KINDS.has(node.type);

const childNodes = (children: TreeChildren) =>
  children.orderedAdjacencyMatrix?.orderedNodes ?? children.nodes ?? [];

// The dependency filters, as the screen sends them (start/dependencyFilters.ts,
// `toServerFilter`; repeated here, as the recorder may not import a screen).
// A state names at most one ignored node per tree, and no kept ones.
type FilterTree = "used_by" | "selection" | "uses";
const FILTER_TREES: FilterTree[] = ["used_by", "selection", "uses"];
type FilterState = {
  kinds?: string[];
  ignored: Partial<Record<FilterTree, string>>;
};
type ServerFilter = {
  kinds?: string[];
  ignoredSourceIds?: string[];
  ignoredTargetIds?: string[];
};
const FILTER_SIDES = {
  incoming: { source: "used_by", target: "selection" },
  outgoing: { source: "selection", target: "uses" },
} as const;

// A set's filter, `null` without one; `without`: that tree's marks left out
// (what its ignored nodes remove).
function serverFilter(
  state: FilterState,
  direction: "incoming" | "outgoing",
  without?: FilterTree,
): ServerFilter | null {
  const { source, target } = FILTER_SIDES[direction];
  const ignored = (tree: FilterTree) =>
    tree === without ? undefined : state.ignored[tree];
  const filter: ServerFilter = {};
  if (state.kinds !== undefined) filter.kinds = state.kinds;
  const sourceId = ignored(source);
  const targetId = ignored(target);
  if (sourceId !== undefined) filter.ignoredSourceIds = [sourceId];
  if (targetId !== undefined) filter.ignoredTargetIds = [targetId];
  return Object.keys(filter).length > 0 ? filter : null;
}

// A variable only when it has a value, as the screen's queries send them.
function optional(name: string, value: ServerFilter | null) {
  return value === null ? {} : { [name]: value };
}

// The kind filter of the filter tests (#96): `lib`'s users call it.
const FILTER_KINDS = ["calls"];

if (scenario === "default") {
  const roots: Entry[] = [];
  const children: Entry[] = [];
  const expand = async (view: string | null, nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (!node.hasChildren) continue;
      const variables = {
        view,
        id: node.id,
        ordered: ordersChildren(node),
      };
      const data = await client.request<{
        hierarchicalGraph: { node: { children: TreeChildren } };
      }>(HierarchyTreeChildrenDocument, variables);
      children.push({ variables, data: normalize(data as never) });
      await expand(view, childNodes(data.hierarchicalGraph.node.children));
    }
  };
  for (const view of [null, "layers", "locations"]) {
    const variables = { view };
    const data = await client.request<{
      hierarchicalGraph: { rootNode: { children: TreeChildren } };
    }>(HierarchyTreeRootDocument, variables);
    roots.push({ variables, data: normalize(data as never) });
    await expand(view, childNodes(data.hierarchicalGraph.rootNode.children));
  }
  write("HierarchyTreeRoot", roots);
  write("HierarchyTreeChildren", children);

  // What the Copy submenu (#88) asks for, for every node of the scanned
  // hierarchy a menu is on (all but members): its ancestors and, for a type
  // of the workspace, its source file (`needsSourceLocation`).
  const copyDetails: Entry[] = [];
  const scanned = [
    ...childNodes(
      (
        roots[0].data as {
          hierarchicalGraph: { rootNode: { children: TreeChildren } };
        }
      ).hierarchicalGraph.rootNode.children,
    ),
    ...children
      .filter((entry) => entry.variables.view === null)
      .flatMap((entry) =>
        childNodes(
          (
            entry.data as {
              hierarchicalGraph: { node: { children: TreeChildren } };
            }
          ).hierarchicalGraph.node.children,
        ),
      ),
  ];
  for (const node of scanned) {
    if (node.type === "java.method" || node.type === "java.field") continue;
    const variables = {
      view: null,
      id: node.id,
      withSource: TYPE_KINDS.has(node.type) && node.type !== "external.type",
    };
    const data = await client.request(NodeCopyDetailsDocument, variables);
    copyDetails.push({ variables, data: normalize(data as never) });
  }
  write("NodeCopyDetails", copyDetails);

  // The arcs between the visible rows, for every state the tests pass
  // through: from a collapsed tree, expanding the nodes along each path one by
  // one. The visible rows are computed as the screen marks them (`frontier` in
  // HierarchyTree.tsx): rows whose children aren't shown.
  const levels = new Map<string, TreeNode[]>();
  const levelKey = (view: string | null, id: string) => `${view}|${id}`;
  for (const entry of roots) {
    const view = entry.variables.view as string | null;
    const data = entry.data as {
      hierarchicalGraph: { rootNode: { children: TreeChildren } };
    };
    levels.set(
      levelKey(view, "root"),
      childNodes(data.hierarchicalGraph.rootNode.children),
    );
  }
  for (const entry of children) {
    const { view, id } = entry.variables as { view: string | null; id: string };
    const data = entry.data as {
      hierarchicalGraph: { node: { children: TreeChildren } };
    };
    levels.set(
      levelKey(view, id),
      childNodes(data.hierarchicalGraph.node.children),
    );
  }
  const frontier = (view: string | null, expanded: Set<string>) => {
    const ids: string[] = [];
    const visit = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (expanded.has(node.id) && node.hasChildren) {
          visit(levels.get(levelKey(view, node.id)) ?? []);
        } else {
          ids.push(node.id);
        }
      }
    };
    visit(levels.get(levelKey(view, "root")) ?? []);
    return ids.sort();
  };
  // The paths, by the nodes' qualified names (a view group's is `<view>:<name>`).
  // The tree is folded (#63): `org` › `org.hg` hold nothing but each other,
  // so the module's one row is `org.hg.fixture`.
  const BASIC = [
    "io.hierograph.examples:fixture-app:1.0.0",
    "org.hg.fixture",
    "org.hg.fixture.basic",
  ];
  const PATHS: { view: string | null; path: string[] }[] = [
    {
      view: null,
      path: [
        ...BASIC,
        "org.hg.fixture.basic.core",
        "org.hg.fixture.basic.core.PlainClass",
      ],
    },
    { view: null, path: [...BASIC, "org.hg.fixture.basic.cycle"] },
    { view: null, path: [...BASIC.slice(0, 2), "org.hg.fixture.locations"] },
    // To a package with a folded chain inside: `batch` holds only `nightly`.
    {
      view: null,
      path: [
        ...BASIC.slice(0, 2),
        "org.hg.fixture.locations",
        "org.hg.fixture.locations.app",
      ],
    },
    { view: null, path: ["External Types", "java"] },
    {
      view: "layers",
      path: [
        ...BASIC.slice(0, 2),
        "org.hg.fixture.locations",
        "layers:application",
      ],
    },
    // Without the excluded `basic` tenant, `org.hg.fixture` holds nothing but
    // `locations`, so the chain folds one package further.
    { view: "locations", path: [BASIC[0], "org.hg.fixture.locations"] },
  ];
  const arcs: Entry[] = [];
  const recorded = new Set<string>();
  const record = async (view: string | null, expanded: Set<string>) => {
    const ids = frontier(view, expanded);
    const key = `${view}|${ids.join(",")}`;
    if (ids.length < 2 || recorded.has(key)) return;
    recorded.add(key);
    const variables = { view, ids };
    const data = await client.request(HierarchyArcsDocument, variables);
    arcs.push({ variables, data: normalize(data as never) });
  };
  for (const { view, path } of PATHS) {
    const expanded = new Set<string>();
    // The collapsed tree has rows with arcs already: the modules and External
    // Types.
    await record(view, expanded);
    let level = levels.get(levelKey(view, "root")) ?? [];
    for (const text of path) {
      const node = level.find((candidate) => candidate.text === text);
      if (!node)
        throw new Error(`No "${text}" in the tree (${path.join(" › ")})`);
      expanded.add(node.id);
      level = levels.get(levelKey(view, node.id)) ?? [];
      await record(view, expanded);
    }
  }
  // The same arcs in the scanned hierarchy under the filter tests' kind
  // filter: the tree's arcs count only those kinds.
  for (const entry of arcs.filter((arc) => arc.variables.view === null)) {
    const variables = {
      view: null,
      ids: entry.variables.ids as string[],
      kinds: FILTER_KINDS,
    };
    const data = await client.request(HierarchyArcsDocument, variables);
    arcs.push({ variables, data: normalize(data as never) });
  }
  write("HierarchyArcs", arcs);

  // The dependency pane of a selection (#77, #79), in the scanned hierarchy,
  // as the screen asks for it (start/DependencyTrees.tsx,
  // start/DependencyList.tsx): its two sets; the three trees, every level that
  // can be opened (not below a type): "Used by" (the incoming dependencies'
  // sources), "Selection" (its parts with an incoming or an outgoing
  // dependency) and "Uses" (the outgoing dependencies' targets); and every
  // page of both lists. For `lib` and `app` also each node's path (a link
  // naming a pick opens the trees down to it) and each node picked in a tree:
  // the trees it narrows or marks and the lists narrowed by it, and the incoming list
  // for a user picked with a part (types). `lib` is used by `app` and uses
  // nothing outside itself; `app` uses `lib`; `isolated` has neither; the
  // module uses External Types. And `app` and `lib` selected together, a
  // group (#85): app → lib is inside it; with each node picked in a side
  // tree, the trees it marks, the list it narrows and whether each selected
  // node reaches it.
  // Every node's path is recorded, too: ⌘-click asks for the paths of the
  // node it adds and the selected ones.
  const idOf = (text: string) => {
    for (const [key, nodes] of levels) {
      if (!key.startsWith("null|")) continue;
      const node = nodes.find((candidate) => candidate.text === text);
      if (node) return node.id;
    }
    throw new Error(`No "${text}" in the tree`);
  };
  // The filter states of the filter tests, for `lib`: the kinds, and an
  // ignored node in each tree (a user, a part, and one Uses doesn't show,
  // as `lib` uses nothing: only the URL names it). Then the Used by mark
  // dropped, the Selection mark, and everything but the Uses mark cleared.
  const filterStates = (): FilterState[] => {
    const web = idOf("org.hg.fixture.locations.app.web");
    const customer = idOf("org.hg.fixture.locations.lib.customer");
    const java = idOf("java");
    return [
      {
        kinds: FILTER_KINDS,
        ignored: { used_by: web, selection: customer, uses: java },
      },
      { kinds: FILTER_KINDS, ignored: { selection: customer, uses: java } },
      { kinds: FILTER_KINDS, ignored: { uses: java } },
      { ignored: { uses: java } },
    ];
  };
  const dependencySets: Entry[] = [];
  const dependencyChildren: Entry[] = [];
  const dependencyPages: Entry[] = [];
  const dependencyPickPaths: Entry[] = [];
  const directionSizes: Entry[] = [];
  const emptyHints: Entry[] = [];
  const ignoredCounts: Entry[] = [];
  const kindCounts: Entry[] = [];
  const treeSearches: Entry[] = [];
  const recordedRequests = new Set<string>();
  type Side = "SOURCE" | "TARGET";
  // A side's picks: one node, or several (#96).
  type Picks = { source?: string | string[]; target?: string | string[] };
  const listOf = (ids: string | string[] | undefined) =>
    ids === undefined ? [] : typeof ids === "string" ? [ids] : ids;
  type Direction = "incoming" | "outgoing";
  const setField = (direction: Direction) =>
    direction === "incoming" ? "incomingDependencies" : "outgoingDependencies";
  const selectionOf = (picks: Picks) => [
    ...(picks.source
      ? [
          {
            selectedNodeIds: listOf(picks.source),
            selectedNodesType: "SOURCE" as const,
          },
        ]
      : []),
    ...(picks.target
      ? [
          {
            selectedNodeIds: listOf(picks.target),
            selectedNodesType: "TARGET" as const,
          },
        ]
      : []),
  ];
  type SetData = {
    hierarchicalGraph: {
      rootNode: TreeNode;
      nodes: {
        nodes: TreeNode[];
        incomingDependencies: { size: number };
        outgoingDependencies: { size: number };
      };
    };
  };
  type ChildrenData = {
    hierarchicalGraph: {
      nodes: Record<
        string,
        | {
            filteredDependencies: {
              filteredChildrenWithCounts: { node: TreeNode }[];
            };
          }
        | undefined
      >;
    };
  };
  type PageData = {
    hierarchicalGraph: {
      nodes: Record<
        string,
        | {
            filteredDependencies: {
              dependencyPage: { pageInfo: { maxPages: number } };
            };
          }
        | undefined
      >;
    };
  };
  // The list asks for its whole set as one page of this size, to group it
  // (#106); the fixture-app's sets are far smaller.
  const GROUP_LIMIT = 2000; // DEPENDENCY_GROUP_LIMIT in start/queries.ts
  const expandable = (node: TreeNode) =>
    node.hasChildren && !TYPE_KINDS.has(node.type);
  // A level's source, as start/DependencyTrees.tsx has it.
  type LevelSource = { direction: Direction; picks: Picks; side: Side };
  const LIB = "org.hg.fixture.locations.lib";
  const APP = "org.hg.fixture.locations.app";
  // Used by alpha, uses gamma: both directions, and a cycle through
  // `cycle` (#92).
  const BETA = "org.hg.fixture.basic.cycle.beta";
  const ALPHA = "org.hg.fixture.basic.cycle.alpha";
  for (const texts of [
    [LIB],
    [APP],
    ["org.hg.fixture.basic.isolated"],
    [BETA],
    ["io.hierograph.examples:fixture-app:1.0.0"],
    [APP, LIB],
    // `gamma` uses `alpha`, `beta` uses `gamma`: with `gamma` picked on
    // both sides, each selected node is connected to one side only (#96).
    [ALPHA, BETA],
  ]) {
    const ids = texts.map(idOf);
    const group = ids.length > 1;
    const data = await client.request<SetData>(DependencySetDocument, {
      view: null,
      ids,
    });
    dependencySets.push({
      variables: { view: null, ids },
      data: normalize(data as never),
    });
    const { nodes: selection, rootNode } = data.hierarchicalGraph;
    const incoming = selection.incomingDependencies.size;
    const outgoing = selection.outgoingDependencies.size;
    // The trees' searches (`dependencySearchQueryOptions`), with both
    // directions shown: a term per tree that finds rows in it, for `lib` also
    // one that is only in the hierarchy, and one under filters.
    const search = async (
      text: string,
      ends: "OWN" | "OTHER",
      directions: Direction[],
      filter: ServerFilter | null = null,
    ) => {
      const variables = {
        view: null,
        ids,
        text,
        ends,
        directions: directions.map(
          (direction) => direction.toUpperCase() as "INCOMING" | "OUTGOING",
        ),
        ...Object.assign(
          {},
          ...directions.map((direction) =>
            optional(`${direction}Filter`, filter),
          ),
        ),
      };
      const found = await client.request(DependencySearchDocument, variables);
      treeSearches.push({ variables, data: normalize(found as never) });
    };
    const shown: Direction[] = [
      ...(incoming > 0 ? (["incoming"] as const) : []),
      ...(outgoing > 0 ? (["outgoing"] as const) : []),
    ];
    if (!group && texts[0] === LIB) {
      await search("contr", "OTHER", ["incoming"]);
      await search(
        "contr",
        "OTHER",
        ["incoming"],
        serverFilter(filterStates()[1], "incoming"),
      );
      await search("orderservice", "OTHER", ["incoming"]);
      await search("order", "OWN", shown);
    }
    if (!group && texts[0] === BETA) {
      await search("gamma", "OTHER", ["outgoing"]);
      await search("beta", "OWN", shown);
    }
    // The sets' filters, as the screen sends them (`toServerFilter`); none
    // but in the filter states below.
    let filterOf: (direction: Direction) => ServerFilter | null = () => null;
    const withFilter = (direction: Direction) => {
      const filter = filterOf(direction);
      return filter === null ? {} : { filter };
    };
    // What the sets do with the selection's self-references (#110); nothing
    // sent but in the states below.
    let self: { selfReferences?: "INCLUDE" | "ONLY" } = {};
    const children = async (source: LevelSource, parent: TreeNode) => {
      const variables = {
        view: null,
        ids,
        ...self,
        incoming: source.direction === "incoming",
        picks: selectionOf(source.picks),
        ...withFilter(source.direction),
        parent: parent.id,
        side: source.side,
      };
      const level = await client.request<ChildrenData>(
        DependencySetChildrenDocument,
        variables,
      );
      const key = JSON.stringify(variables);
      if (!recordedRequests.has(key)) {
        recordedRequests.add(key);
        dependencyChildren.push({ variables, data: normalize(level as never) });
      }
      return (
        level.hierarchicalGraph.nodes[setField(source.direction)]
          ?.filteredDependencies.filteredChildrenWithCounts ?? []
      ).map((child) => child.node);
    };
    // A tree, every level that can be opened: each level the union of its
    // sources' children (a row connected to a pick on either side, #96).
    const walk = async (
      sources: LevelSource[],
      top: TreeNode,
      shown: boolean,
    ) => {
      const seen: TreeNode[] = shown ? [top] : [];
      const below = async (parent: TreeNode) => {
        const levels: TreeNode[][] = [];
        for (const source of sources)
          levels.push(await children(source, parent));
        const merged = [
          ...new Map(levels.flat().map((n) => [n.id, n])).values(),
        ];
        for (const child of merged) {
          seen.push(child);
          if (expandable(child)) await below(child);
        }
      };
      if (sources.length > 0 && expandable(top)) await below(top);
      return seen;
    };
    // `all`: every page; the list has a single one now.
    const pages = async (direction: Direction, picks: Picks, all: boolean) => {
      for (let page = 1; ; page++) {
        const variables = {
          view: null,
          ids,
          ...self,
          incoming: direction === "incoming",
          picks: selectionOf(picks),
          ...withFilter(direction),
          picked: [
            ...new Set([...listOf(picks.source), ...listOf(picks.target)]),
          ],
          page,
          pageSize: GROUP_LIMIT,
        };
        const key = JSON.stringify(variables);
        const result = await client.request<PageData>(
          DependencySetPageDocument,
          variables,
        );
        if (!recordedRequests.has(key)) {
          recordedRequests.add(key);
          dependencyPages.push({ variables, data: normalize(result as never) });
        }
        const maxPages =
          result.hierarchicalGraph.nodes[setField(direction)]
            ?.filteredDependencies.dependencyPage.pageInfo.maxPages ?? 0;
        if (!all || page >= maxPages) break;
      }
    };
    // The trees for the picks, as the screen builds them.
    type TreePicks = {
      usedBy?: string | string[];
      part?: string;
      uses?: string;
    };
    const usedByTree = (picks: TreePicks) =>
      incoming === 0
        ? Promise.resolve([])
        : walk(
            [
              {
                direction: "incoming",
                picks: { target: picks.part },
                side: "SOURCE",
              },
            ],
            rootNode,
            false,
          );
    const usesTree = (picks: TreePicks) =>
      outgoing === 0
        ? Promise.resolve([])
        : walk(
            [
              {
                direction: "outgoing",
                picks: { source: picks.part },
                side: "TARGET",
              },
            ],
            rootNode,
            false,
          );
    const selectionTree = async (picks: TreePicks) => {
      const sources: LevelSource[] = [];
      if (
        incoming > 0 &&
        !(picks.uses !== undefined && picks.usedBy === undefined)
      )
        sources.push({
          direction: "incoming",
          picks: { source: picks.usedBy },
          side: "TARGET",
        });
      if (
        outgoing > 0 &&
        !(picks.usedBy !== undefined && picks.uses === undefined)
      )
        sources.push({
          direction: "outgoing",
          picks: { target: picks.uses },
          side: "SOURCE",
        });
      const trees: TreeNode[] = [];
      for (const top of selection.nodes)
        trees.push(...(await walk(sources, top, true)));
      return trees;
    };
    // The Selection tree's own rows: the selection's side of the sets on
    // display, every level that can be opened, and each selected node's
    // count, from its parent's level.
    const own: LevelSource[] = [];
    if (incoming > 0)
      own.push({ direction: "incoming", picks: {}, side: "TARGET" });
    if (outgoing > 0)
      own.push({ direction: "outgoing", picks: {}, side: "SOURCE" });
    for (const top of selection.nodes) {
      await walk(own, top, true);
      const topPath = await client.request<{
        hierarchicalGraph: {
          node: { predecessors: { id: string }[] } | null;
        };
      }>(DependencyPickPathDocument, { view: null, id: top.id });
      const parentId = topPath.hierarchicalGraph.node?.predecessors[0]?.id;
      if (parentId === undefined) continue;
      for (const source of own)
        await children(source, { ...top, id: parentId });
    }
    if (incoming === 0 && outgoing === 0) {
      await pages("incoming", {}, false);
      await pages("outgoing", {}, false);
      continue;
    }
    const users = await usedByTree({});
    const parts = await selectionTree({});
    const used = await usesTree({});
    // A row in both Used by and Uses is in a cycle with the selection: each
    // level of one asks for the other's level under the same parent.
    if (incoming > 0 && outgoing > 0) {
      for (const parent of [rootNode, ...users.filter(expandable)])
        await children(
          { direction: "outgoing", picks: {}, side: "TARGET" },
          parent,
        );
      for (const parent of [rootNode, ...used.filter(expandable)])
        await children(
          { direction: "incoming", picks: {}, side: "SOURCE" },
          parent,
        );
    }
    await pages("incoming", {}, true);
    await pages("outgoing", {}, true);
    if (group) {
      // A side pick marks the selected nodes it reaches (start/
      // DependencyTrees.tsx, `TopRow`) and the parts below them.
      for (const user of users) {
        await selectionTree({ usedBy: user.id });
        await pages("incoming", { source: user.id }, true);
        for (const top of selection.nodes)
          await pages("incoming", { source: user.id, target: top.id }, false);
      }
      for (const target of used) {
        await selectionTree({ uses: target.id });
        await pages("outgoing", { target: target.id }, true);
        for (const top of selection.nodes)
          await pages("outgoing", { source: top.id, target: target.id }, false);
      }
      // A user and a used node picked together (#96): the selected nodes
      // and parts connected to either stay dark.
      for (const user of users)
        for (const target of used)
          await selectionTree({ usedBy: user.id, uses: target.id });
      continue;
    }
    if (texts[0] !== LIB && texts[0] !== APP && texts[0] !== BETA) continue;
    // A link that names a pick opens the trees down to it.
    for (const pickable of [...users, ...parts, ...used]) {
      const variables = { view: null, id: pickable.id };
      const key = `path|${pickable.id}`;
      if (recordedRequests.has(key)) continue;
      recordedRequests.add(key);
      const path = await client.request(DependencyPickPathDocument, variables);
      dependencyPickPaths.push({ variables, data: normalize(path as never) });
    }
    // A user or a used node sets the parts it connects to in bold: the
    // selection's tree narrowed by it, asked for below the bold rows only.
    for (const user of users) {
      const reached = await selectionTree({ usedBy: user.id });
      await pages("incoming", { source: user.id }, true);
      // For `beta` also a package picked together with a part (its tree
      // is small).
      if (!TYPE_KINDS.has(user.type) && texts[0] !== BETA) continue;
      for (const part of reached) {
        if (TYPE_KINDS.has(part.type))
          await pages("incoming", { source: user.id, target: part.id }, false);
      }
    }
    for (const target of used) {
      await selectionTree({ uses: target.id });
      await pages("outgoing", { target: target.id }, true);
    }
    // For `lib` also two users picked together (#96), in the order they are
    // ⌘-clicked: OrderController, then CustomerController.
    if (texts[0] === LIB) {
      const together = ["OrderController", "CustomerController"].map(
        (name) => users.find((user) => user.text.endsWith(`.${name}`))!.id,
      );
      await selectionTree({ usedBy: together });
      await pages("incoming", { source: together }, true);
    }
    // A part sets what it connects to in bold on both sides, the same way.
    for (const part of parts) {
      await usedByTree({ part: part.id });
      await usesTree({ part: part.id });
      await pages("incoming", { target: part.id }, true);
      await pages("outgoing", { source: part.id }, true);
    }
    if (texts[0] !== LIB) continue;
    // For `lib`, both directions shown, the filter states the filter chip's
    // tests pass through: the kinds and an ignored node in each tree, then
    // one filter after the other dropped. Each with the trees, the lists, the
    // sizes, an empty list's hint and what each tree's ignored nodes remove.
    for (const state of filterStates()) {
      filterOf = (direction) => serverFilter(state, direction);
      const sizesVariables = {
        view: null,
        ids,
        ...optional("incomingFilter", filterOf("incoming")),
        ...optional("outgoingFilter", filterOf("outgoing")),
      };
      const sizes = await client.request<{
        hierarchicalGraph: {
          nodes: Record<string, { filteredDependencies: { size: number } }>;
        };
      }>(DependencyDirectionSizesDocument, sizesVariables);
      directionSizes.push({
        variables: sizesVariables,
        data: normalize(sizes as never),
      });
      for (const top of selection.nodes) {
        await walk(own, top, true);
        const topPath = await client.request<{
          hierarchicalGraph: {
            node: { predecessors: { id: string }[] } | null;
          };
        }>(DependencyPickPathDocument, { view: null, id: top.id });
        const parentId = topPath.hierarchicalGraph.node?.predecessors[0]?.id;
        if (parentId === undefined) continue;
        for (const source of own)
          await children(source, { ...top, id: parentId });
      }
      await usedByTree({});
      await selectionTree({});
      await usesTree({});
      for (const direction of ["incoming", "outgoing"] as const) {
        await pages(direction, {}, true);
        const size =
          sizes.hierarchicalGraph.nodes[setField(direction)]
            .filteredDependencies.size;
        if (size > 0 || filterOf(direction) === null) continue;
        const hintVariables = {
          view: null,
          ids,
          incoming: direction === "incoming",
          picks: [],
          ...optional(
            "withoutKinds",
            serverFilter({ ...state, kinds: undefined }, direction),
          ),
        };
        const hint = await client.request(
          DependencyEmptyHintDocument,
          hintVariables,
        );
        emptyHints.push({
          variables: hintVariables,
          data: normalize(hint as never),
        });
      }
      for (const tree of FILTER_TREES) {
        if (state.ignored[tree] === undefined) continue;
        const effect = (direction: Direction) =>
          Object.values(FILTER_SIDES[direction]).includes(tree)
            ? {
                with: serverFilter(state, direction),
                without: serverFilter(state, direction, tree),
              }
            : null;
        const incomingEffect = effect("incoming");
        const outgoingEffect = effect("outgoing");
        const countVariables = {
          view: null,
          ids,
          withIncoming: incomingEffect !== null,
          withOutgoing: outgoingEffect !== null,
          ...optional("incomingWith", incomingEffect?.with ?? null),
          ...optional("incomingWithout", incomingEffect?.without ?? null),
          ...optional("outgoingWith", outgoingEffect?.with ?? null),
          ...optional("outgoingWithout", outgoingEffect?.without ?? null),
        };
        const key = `ignored|${JSON.stringify(countVariables)}`;
        if (recordedRequests.has(key)) continue;
        recordedRequests.add(key);
        const counts = await client.request(
          IgnoredDependenciesDocument,
          countVariables,
        );
        ignoredCounts.push({
          variables: countVariables,
          data: normalize(counts as never),
        });
      }
    }
    filterOf = () => null;
    // For `lib`, both directions shown, its self-references with the others
    // and alone (#110): the sizes, the trees, the lists, the search and the
    // kind counts. A row's cycle mark asks for the other set without them.
    for (const selfReferences of ["INCLUDE", "ONLY"] as const) {
      self = { selfReferences };
      const variables = { view: null, ids, ...self };
      const sets = await client.request(DependencySetDocument, variables);
      dependencySets.push({ variables, data: normalize(sets as never) });
      const usedBy: LevelSource = {
        direction: "incoming",
        picks: {},
        side: "SOURCE",
      };
      const uses: LevelSource = {
        direction: "outgoing",
        picks: {},
        side: "TARGET",
      };
      const parts: LevelSource[] = [
        { direction: "incoming", picks: {}, side: "TARGET" },
        { direction: "outgoing", picks: {}, side: "SOURCE" },
      ];
      const sources = await walk([usedBy], rootNode, false);
      const targets = await walk([uses], rootNode, false);
      for (const top of selection.nodes) {
        await walk(parts, top, true);
        const path = await client.request<{
          hierarchicalGraph: {
            node: { predecessors: { id: string }[] } | null;
          };
        }>(DependencyPickPathDocument, { view: null, id: top.id });
        const parentId = path.hierarchicalGraph.node?.predecessors[0]?.id;
        if (parentId === undefined) continue;
        for (const source of parts)
          await children(source, { ...top, id: parentId });
      }
      await pages("incoming", {}, true);
      await pages("outgoing", {}, true);
      const searched = {
        view: null,
        ids,
        text: "order",
        ends: "OTHER" as const,
        directions: ["OUTGOING" as const],
        ...self,
      };
      const found = await client.request(DependencySearchDocument, searched);
      treeSearches.push({
        variables: searched,
        data: normalize(found as never),
      });
      const counted = {
        view: null,
        ids,
        ...self,
        withIncoming: true,
        withOutgoing: true,
        withShared: true,
        incomingPicks: [],
        outgoingPicks: [],
      };
      const counts = await client.request(
        DependencyKindCountsDocument,
        counted,
      );
      kindCounts.push({ variables: counted, data: normalize(counts as never) });
      self = {};
      for (const parent of [rootNode, ...sources.filter(expandable)])
        await children(uses, parent);
      for (const parent of [rootNode, ...targets.filter(expandable)])
        await children(usedBy, parent);
    }
  }
  // Every node's path in the scanned hierarchy, for ⌘-click.
  for (const [key, nodes] of levels) {
    if (!key.startsWith("null|")) continue;
    for (const node of nodes) {
      const pathKey = `path|${node.id}`;
      if (recordedRequests.has(pathKey)) continue;
      recordedRequests.add(pathKey);
      const variables = { view: null, id: node.id };
      const path = await client.request(DependencyPickPathDocument, variables);
      dependencyPickPaths.push({ variables, data: normalize(path as never) });
    }
  }
  write("DependencySet", dependencySets);
  write("DependencySetChildren", dependencyChildren);
  write("DependencySetPage", dependencyPages);
  write("DependencyPickPath", dependencyPickPaths);
  write("DependencyDirectionSizes", directionSizes);
  write("DependencyEmptyHint", emptyHints);
  write("IgnoredDependencies", ignoredCounts);
  write("DependencyKindCounts", kindCounts);
  write("DependencySearch", treeSearches);

  // The graph's kinds, for a kind filter; and the nodes the filter states
  // mark, each asked for alone (start/queries.ts, `ignoreMarkQueryOptions`).
  const kinds = await client.request(DependencyKindsDocument, { view: null });
  write("DependencyKinds", [
    { variables: { view: null }, data: normalize(kinds as never) },
  ]);
  const marked = new Set(
    filterStates().flatMap((state) => Object.values(state.ignored)),
  );
  const markEntries: Entry[] = [];
  for (const id of [...marked].sort()) {
    const variables = { view: null, ids: [id] };
    const data = await client.request(IgnoreMarksDocument, variables);
    markEntries.push({ variables, data: normalize(data as never) });
  }
  write("IgnoreMarks", markEntries);

  // The hierarchy's search (hierarchy/queries.ts,
  // `hierarchySearchQueryOptions`), in the scanned hierarchy: a term with
  // types and packages among its hits, a type's name, a folded package's, a
  // module's, a qualified name, a term with many hits, and one without any.
  const searchEntries: Entry[] = [];
  for (const text of [
    "order",
    "orderservice",
    "org.hg",
    "fixture-app",
    "lib.order.ord",
    "java",
    "zzzz",
  ]) {
    const variables = { view: null, text };
    const data = await client.request(HierarchySearchDocument, variables);
    searchEntries.push({ variables, data: normalize(data as never) });
  }
  write("HierarchySearch", searchEntries);

  // The structure map: the root in both views, and the levelization of every
  // container (a node with children that isn't a type, as the map has it in
  // structure/structureLabels.ts), the root's included.
  const structureRoots: Entry[] = [];
  const structureLevels: Entry[] = [];
  for (const view of [null, "layers"]) {
    const variables = { view };
    const data = await client.request<{
      hierarchicalGraph: { rootNode: { id: string } };
    }>(StructureRootDocument, variables);
    structureRoots.push({ variables, data: normalize(data as never) });
    const ids = [data.hierarchicalGraph.rootNode.id];
    for (const [key, nodes] of levels) {
      if (!key.startsWith(`${view}|`)) continue;
      for (const node of nodes) {
        if (node.hasChildren && !TYPE_KINDS.has(node.type)) ids.push(node.id);
      }
    }
    for (const id of [...new Set(ids)].sort()) {
      const levelVariables = { view, id };
      const level = await client.request(
        StructureLevelDocument,
        levelVariables,
      );
      structureLevels.push({
        variables: levelVariables,
        data: normalize(level as never),
      });
    }
  }
  write("StructureRoot", structureRoots);
  write("StructureLevel", structureLevels);

  // Every node's path, in both views: the hierarchy tree's selection is the
  // map's root (docs/structure-root.md), and any row can be selected.
  const nodePaths: Entry[] = [];
  for (const view of [null, "layers"]) {
    const ids = new Set<string>();
    for (const [key, nodes] of levels) {
      if (!key.startsWith(`${view}|`)) continue;
      for (const node of nodes) ids.add(node.id);
    }
    for (const id of [...ids].sort()) {
      const variables = { view, id };
      const data = await client.request(StructureNodePathDocument, variables);
      nodePaths.push({ variables, data: normalize(data as never) });
    }
  }
  write("StructureNodePath", nodePaths);

  // The weights between the visible boxes for a hovered box: on the
  // collapsed map (the root's children), and with every container opened
  // along its ancestors, as the tests open them one by one. The visible boxes
  // are those of the open containers whose content isn't shown, as the map
  // has them (structure/mapModel.ts); the levels come folded from the server.
  type Node = { id: string; type: string; hasChildren: boolean };
  type Level = {
    hierarchicalGraph: {
      node: {
        children: {
          levelization: {
            levels: {
              nodes: Node[];
            }[];
          };
        };
      };
    };
  };
  const levelOf = (view: string | null, id: string) =>
    structureLevels.find(
      (entry) => entry.variables.view === view && entry.variables.id === id,
    )?.data as Level | undefined;
  const frontierOf = (
    view: string | null,
    rootId: string,
    open: Set<string>,
  ) => {
    const ids: string[] = [];
    const childrenOf = (id: string) =>
      (
        levelOf(view, id)?.hierarchicalGraph.node.children.levelization
          .levels ?? []
      ).flatMap((row) => row.nodes);
    const visit = (id: string) => {
      for (const node of childrenOf(id)) {
        const container = node.hasChildren && !TYPE_KINDS.has(node.type);
        if (container && open.has(node.id) && levelOf(view, node.id))
          visit(node.id);
        else ids.push(node.id);
      }
    };
    visit(rootId);
    return ids.sort();
  };
  const cellEntries: Entry[] = [];
  const cellKeys = new Set<string>();
  for (const [index, view] of [null, "layers"].entries()) {
    const rootId = (
      structureRoots[index].data as {
        hierarchicalGraph: { rootNode: { id: string } };
      }
    ).hierarchicalGraph.rootNode.id;
    // Each recorded container's parent, from the levels.
    const parents = new Map<string, string>();
    for (const entry of structureLevels) {
      if (entry.variables.view !== view) continue;
      const parent = entry.variables.id as string;
      const level = entry.data as Level;
      for (const row of level.hierarchicalGraph.node.children.levelization
        .levels) {
        for (const node of row.nodes) parents.set(node.id, parent);
      }
    }
    const opened = [new Set<string>()];
    for (const entry of structureLevels) {
      const id = entry.variables.id as string;
      if (entry.variables.view !== view || id === rootId) continue;
      const open = new Set<string>();
      for (let at: string | undefined = id; at && at !== rootId;) {
        open.add(at);
        at = parents.get(at);
      }
      opened.push(open);
    }
    // And each of the root's children with everything in it open, as
    // "Expand all" opens it.
    const recorded = structureLevels
      .filter((entry) => entry.variables.view === view)
      .map((entry) => entry.variables.id as string);
    for (const top of recorded) {
      if (parents.get(top) !== rootId) continue;
      const open = new Set<string>();
      for (const id of recorded) {
        for (let at: string | undefined = id; at && at !== rootId;) {
          if (at === top) {
            open.add(id);
            break;
          }
          at = parents.get(at);
        }
      }
      opened.push(open);
    }
    // The map rooted at a container, collapsed: a type selected in the tree
    // selects its box there.
    const rooted = recorded
      .filter((id) => id !== rootId)
      .map((id) => ({ root: id, open: new Set<string>() }));
    for (const { root, open } of [
      ...opened.map((open) => ({ root: rootId, open })),
      ...rooted,
    ]) {
      const ids = frontierOf(view, root, open);
      const key = `${view}|${ids.join()}`;
      if (ids.length < 2 || cellKeys.has(key)) continue;
      cellKeys.add(key);
      const variables = { view, ids };
      const data = await client.request(StructureCellsDocument, variables);
      cellEntries.push({ variables, data: normalize(data as never) });
    }
  }
  write("StructureCells", cellEntries);

  // Dependencies handed to the map (`dependency_ids`), in both views: types
  // by qualified name, so the tests take the ids from this file. Two that
  // exist, one in the cycle, one pair without a dependency, and one id that
  // names no node.
  const idOfText = new Map<string, string>();
  for (const entry of structureLevels) {
    if (entry.variables.view !== null) continue;
    for (const row of (entry.data as Level).hierarchicalGraph.node.children
      .levelization.levels) {
      for (const node of row.nodes as (Node & { text?: string })[]) {
        if (node.text) idOfText.set(node.text, node.id);
      }
    }
  }
  const typeId = (text: string) => {
    const id = idOfText.get(`org.hg.fixture.${text}`);
    if (!id) throw new Error(`No type org.hg.fixture.${text} in the levels`);
    return id;
  };
  const given = [
    ["locations.app.web.OrderController", "locations.lib.order.OrderService"],
    [
      "locations.app.web.CustomerController",
      "locations.lib.customer.CustomerApi",
    ],
    ["basic.cycle.beta.CycleB", "basic.cycle.gamma.CycleC"],
    ["basic.isolated.Island", "basic.core.PlainClass"],
  ].map(([source, target]) => ({
    sourceId: typeId(source),
    targetId: typeId(target),
  }));
  given.push({ sourceId: "424242", targetId: given[0].targetId });
  const givenEntries: Entry[] = [];
  for (const view of [null, "layers"]) {
    const variables = { view, pairs: given };
    const data = await client.request(StructureGivenDocument, variables);
    givenEntries.push({ variables, data: normalize(data as never) });
  }
  write("StructureGiven", givenEntries);
}
