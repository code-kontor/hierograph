# Hierograph GraphQL API — Specification

`io.hierograph.server.graphql` is Hierograph's **client-driven query surface**: a
GraphQL schema over the served hierarchical graph, published at `POST /graphql` on
the Hierograph server. Where the MCP tools answer fixed questions in fixed shapes for
language models, the GraphQL API lets a program (a UI, a script, a notebook) walk
the tree, follow dependencies and request dependency structure matrices in exactly
the shape it needs, in one round trip.

This document explains why the API exists, how it maps the hierarchical graph onto
GraphQL types, how each field behaves, and how to query it.

---

## Contents

1. [Purpose](#1-purpose)
2. [Where it sits](#2-where-it-sits)
3. [The schema at a glance](#3-the-schema-at-a-glance)
4. [Identity](#4-identity)
5. [Matching nodes: subtrees and endpoints](#5-matching-nodes-subtrees-and-endpoints)
6. [Derived node sets](#6-derived-node-sets)
7. [Node properties](#7-node-properties)
8. [Pagination](#8-pagination)
9. [Errors](#9-errors)
10. [Consistency and cost](#10-consistency-and-cost)
11. [API reference](#11-api-reference)
    1. [`Query` and `HierarchicalGraph`](#111-query-and-hierarchicalgraph)
    2. [`Node`](#112-node)
    3. [`NodeSet`](#113-nodeset)
    4. [`Dependency`](#114-dependency)
    5. [`DependencySet`](#115-dependencyset)
    6. [`FilteredDependencies`](#116-filtereddependencies)
    7. [`DependencyPage` and `PageInfo`](#117-dependencypage-and-pageinfo)
    8. [`OrderedAdjacencyMatrix`](#118-orderedadjacencymatrix)
    9. [Enums, inputs and `MapEntry`](#119-enums-inputs-and-mapentry)
    10. [`server` and `views`](#1110-server-and-views)
12. [Working with the API](#12-working-with-the-api)
13. [Guarantees](#13-guarantees)
14. [Boundaries](#14-boundaries)

---

## 1. Purpose

The hierarchical graph answers architectural questions at every level of a codebase:
what a module contains, how strongly two packages are coupled, where the cycles among
a set of modules are. The MCP tools expose these answers to language models, as
fourteen tools with fixed parameters, fixed result shapes and token-conscious
defaults. A program that renders a dependency structure matrix, drills from a module
into its packages, or lists the type-level dependencies behind one matrix cell needs
something different: it wants to choose the fields, combine several steps in one
request, and get structured data back rather than text.

The GraphQL API is that surface. It is a thin mapping of the hierarchical graph
model onto GraphQL types. Every resolver reads the graph the server serves and
computes its answer from the model and the algorithms module; the API holds no state
of its own.

It has four design goals:

**One model, two surfaces.** The GraphQL API reads the same `IHierarchy` the MCP tools
read, through the same `HierarchicalGraphService`. A node has the same handle in both,
a name search ranks identically in both (`findNodes` and `find_node` share one
implementation), and a DSM is the same DSM. A program and an assistant looking at the
same server see the same codebase.

**The client chooses the shape.** A field is computed only when a query selects it.
Expensive data (a DSM, the per-node properties read from Parquet) costs nothing in a
query that does not ask for it, and a query that asks for it on many nodes pays once:
`Node.properties` is resolved in a single batch per response (§7).

**Ids round-trip.** Every node is addressed by its handle and every dependency by an
id composed of handles (§4). Any id a response contains can be passed back as an
argument in the next query, so a client can navigate step by step without keeping
anything but ids.

**Navigation by composition.** The schema offers a small set of building blocks
(nodes, node sets, dependency sets, matrices) that nest into one another. A query
can start at the root, select a node set, take its DSM, and resolve the dependency
set behind one cell, all in one request.

### The GraphQL API and the MCP tools

Both surfaces answer questions about the same graph, so it is fair to ask why both
exist.

| | GraphQL API | MCP tools |
|---|---|---|
| Client | programs: UIs, scripts, notebooks | language models |
| Result shape | chosen by the query | fixed per tool |
| Steps per request | many, nested | one |
| Node addressing | handles only (plus `findNodes` by name) | handles, qualified names, or partial names |
| Pagination | page number and size, on dependency lists | opaque cursors bound to the graph's fingerprint |
| Member-level detail (methods, fields, call sites) | not served | the detail tools |
| The server and its views | `server`, `views` (read-only) | `server_info`, `list_views` |
| Graph administration | not served | `reload_graph` |

Both are needed because:

1. **Their clients read differently.** A language model needs compact, labelled
   answers with sensible defaults and hints for the next step; a program needs
   complete, typed data it can render or compute with.
2. **Composition belongs to the client.** A UI that shows a matrix and its drill-down
   would need several tool calls and would receive text it must parse. One GraphQL
   query returns exactly the data the view binds to.
3. **The tools carry policy the API does not need.** Token budgets, cursor
   invalidation and "rebuilding, retry" states exist for an assistant's conversation.
   A GraphQL client asks again when it wants fresh data.

---

## 2. Where it sits

```
   ┌──────────────────────────────────────────────────────────┐
   │  HierarchicalGraphService      (io.hierograph.server.    │
   │   current snapshot: model,       graphservice)           │
   │   search index, Parquet dir                              │
   └───────┬────────────────────┬────────────────────┬────────┘
           │ model.hierarchy    │ searchIndex        │ parquet dir
           ▼                    ▼                    ▼
   HierarchicalGraphProvider  NodeSearch    ParquetNodePropertiesProvider
           │                    │            (NodePropertiesProvider)
           └──────────┬─────────┴────────────────────┘
                      ▼
   ┌──────────────────────────────────────────────────────────┐
   │  io.hierograph.server.graphql                            │
   │   schema (graphql/*.graphqls) + @Controller resolvers    │
   │   uses: IHierarchy (model), GraphAlgorithms (algorithms) │
   └───────────────────────────┬──────────────────────────────┘
                               │  POST /graphql  (Spring GraphQL)
                               ▼
              GraphQL clients · GraphiQL (/graphiql/index.html)
```

**Producers.** The API produces nothing; it reads. `GraphQlConfiguration` defines a
`HierarchicalGraphProvider` that returns `graphService.model.hierarchy`: the hierarchy
of the snapshot pinned for the request (§10), and a `GRAPH_UNAVAILABLE` error when no
graph is loaded (§9). `GraphSnapshotPinning` does the pinning. `NodeSearch` and
`NodePropertiesProvider` come from the graph-service module, so the GraphQL API and the
MCP tools share them. The hierarchy itself is defined by
the [hierarchical graph model specification](../../../hierograph-hierarchicalgraph/io.hierograph.hierarchicalgraph.model/spec/hierarchicalgraph-model.md),
and the service by the
[hierarchical graph service specification](../../io.hierograph.server.graphservice/spec/hierarchical-graph-service.md).

**Consumers.**

- **GraphQL clients** post queries to `/graphql`. Any standard client works; the
  endpoint speaks the GraphQL-over-HTTP JSON protocol of Spring GraphQL.
- **GraphiQL** is a browser IDE served as a static page by the Hierograph server at
  `/graphiql/index.html`. It points at `/graphql` on the same host and adds the
  Explorer plugin for building queries by clicking through the schema. Spring's
  built-in GraphiQL endpoint is switched off (`spring.graphql.graphiql.enabled=false`)
  in favour of this page.

The server application picks the module up by component scan of
`io.hierograph.server.graphql`; Spring GraphQL loads the schema files from
`classpath:graphql/`. The module has no configuration properties of its own.

---

## 3. The schema at a glance

The schema has three query fields. `hierarchicalGraph` serves the graph, and
everything about the graph is reached from it. `server` and `views` describe the
running server and the views it knows (§11.10); they answer also while no graph is
loaded.

```
Query.hierarchicalGraph ──► HierarchicalGraph
                              │ rootNode, node(id), findNodes(name)
                              ├──────────────► Node ◄──────────────┐
                              │                 │ children,         │ sourceNode,
                              │ nodes(ids)      │ referencedNodes…  │ targetNode
                              ├──────────────► NodeSet ──► OrderedAdjacencyMatrix
                              │                 │ levelization      │
                              │                 └──► Levelization ──► FeedbackDependency ──► DependencySet
                              │                                     │
                              │ dependencySetForAggregatedDependency│
                              ├──────────────► DependencySet ──► Dependency
                              │                 │ filteredDependencies
                              │                 ▼
                              │               FilteredDependencies ──► Dependency
                              │                 │ dependencyPage
                              │                 ▼
                              └ dependency(id)  DependencyPage ──► PageInfo
```

Each GraphQL type is backed by one object on the server:

| GraphQL type | Backing object | What it stands for |
|---|---|---|
| `HierarchicalGraph` | `IHierarchy` | the served tree over the core graph |
| `Node` | `INode` | a module, package, type or member |
| `NodeSet` | `NodeSetModel(nodeList)` | an ordered list of nodes |
| `Dependency` | `ICoreDependency` | one direct, weighted type-to-type dependency |
| `DependencySet` | `DependencySetModel(dependencyList)` | an ordered list of core dependencies |
| `FilteredDependencies` | `FilteredDependenciesModel(dependencyList)` | a `DependencySet` narrowed by a node selection |
| `OrderedAdjacencyMatrix` | `OrderedAdjacencyMatrixModel` | a dependency structure matrix |
| `Levelization` | `LevelizationModel` | a node set in rows by level, with its tangles and feedback dependencies |
| `DependencyPage` / `PageInfo` | `DependencyPageModel` / `PageInfoModel` | one page of a dependency list |

A **core dependency** is a direct fact between two nodes. In Hierograph the graph
holds one core dependency per ordered pair of types that reference each other, with
type `DEPENDS_ON` and a weight equal to the number of individual references. Modules,
packages and members are never endpoints of a core dependency; a dependency between
two packages exists only as the core dependencies between their types.

---

## 4. Identity

**Node ids.** A node's `id` is its **handle**: a number below 2⁵³ derived from the
node's stable key, the same handle the MCP tools return. GraphQL's `ID` type carries
it as a decimal string (`"2297145530186402"`). Every argument that takes a node id
parses it with `toLong()` and looks it up in the hierarchy. Handles are stable across
rescans and restarts, so an id stored by a client stays valid as long as the node
exists.

**Dependency ids.** A core dependency has no handle of its own. Its `id` is composed
of its endpoints and its type:

```
<source handle>_<target handle>_<type>
```

| Dependency | Id |
|---|---|
| `Invoice → Money` | `2297145530186402_4719020663158837_DEPENDS_ON` |
| `Ledger → Invoice` | `6043318829475510_2297145530186402_DEPENDS_ON` |

The id is unique because the graph holds at most one core dependency per source,
target and type. It is stable for the same reason handles are.

**Hierarchy identifier.** `HierarchicalGraph.identifier` is the root node's handle.
It changes only when the root's key does, so a client can use it to recognise the
served graph.

The examples in this document use one small codebase:

```
root                                   handle
└── billing-core          (module)     3820417756210044
    ├── com.example.billing (package)  1188503342907715
    │   ├── Invoice                    2297145530186402
    │   └── Ledger                     6043318829475510
    └── com.example.money  (package)   5501274918330269
        └── Money                      4719020663158837

core dependencies (weight):  Invoice → Money   (3)
                             Ledger  → Money   (1)
                             Ledger  → Invoice (2)
```

---

## 5. Matching nodes: subtrees and endpoints

Only types are endpoints of core dependencies (§3), yet clients think in packages
and modules. Fields that take node ids therefore relate them to dependencies by
**subtree matching**: a node stands for everything below it, and a core dependency
matches a node when its endpoint is the node or one of its descendants. A package id
matches the dependencies of every type in the package and its sub-packages; a type id
matches the type's own dependencies.

The **accumulated** dependencies of a node (its subtree's outgoing or incoming core
dependencies) and the **aggregated** dependency between two nodes (every core
dependency from the first subtree into the second) are defined the same way; the
model specification defines them.

| Field | Receiver | Given ids |
|---|---|---|
| `dependencySetForAggregatedDependency(sourceNodeId, targetNodeId)` | — | subtree, both sides |
| `Node.dependenciesTo(targetNodes)` / `dependenciesFrom(sourceNodes)` | subtree | subtree |
| `Node.childrenFilteredByReferencedNodes` / `…ByReferencingNodes` | each child: subtree | subtree |
| `Node.incomingDependencies` / `outgoingDependencies` | subtree: the far end outside it; with `selfReferences`, also or only inside it | — |
| `DependencySet.filteredChildren` / `filteredChildrenIds` | — | the child whose subtree contains an endpoint |
| `DependencySet.filteredDependencies` | — | subtree, per selected side |
| `Node` / `NodeSet` `filterReferencedNodes` / `filterReferencingNodes` | subtree | expanded by `NodesToConsider`, see below |

With the example codebase:

| Query | Result |
|---|---|
| `dependencySetForAggregatedDependency(billing, money)` | `Invoice → Money`, `Ledger → Money` |
| `node(billing) { dependenciesTo(targetNodes: [money]) }` | `Invoice → Money`, `Ledger → Money` |
| `node(billing) { dependenciesTo(targetNodes: [Money]) }` | `Invoice → Money`, `Ledger → Money` |
| `node(billing-core) { childrenFilteredByReferencedNodes(referencedNodeIds: [money]) }` | `com.example.billing` |

**`NodesToConsider`** gives the `filter*` fields an explicit choice instead. They
return referenced or referencing *nodes*, and keep a node only when it is in the
given set after expansion:

| Value | Expands a node to |
|---|---|
| `SELF` | the node alone |
| `SELF_AND_CHILDREN` | the node and its direct children |
| `SELF_AND_SUCCESSORS` | the node and all its descendants |

`filterReferencedNodes(nodeIds: [money], nodesToConsider: SELF_AND_SUCCESSORS)` on
`billing` therefore finds `Money`, which `SELF` would not.

---

## 6. Derived node sets

Several fields compute a set of nodes from dependencies: `referencedNodes`,
`referencingNodes`, `filterReferencedNodes`, `filterReferencingNodes` on `Node` and
`NodeSet`, and `nodes` / `referencedNodes` on `FilteredDependencies`. They share
four rules.

**Results are endpoints.** A referenced node is the `targetNode` of a core dependency,
a referencing node its `sourceNode`. Results are therefore types.

**The receiver's own subtree is left out.** On `Node` and `NodeSet`, a node's
accumulated dependencies include its internal ones (§5), but an internal dependency is
not a reference to anything else. The fields drop every result that lies inside the
subtree of the node it was reached from: `billing.referencedNodes` is `Money` alone,
although `Ledger` uses `Invoice`. In a node set the rule applies per member, so a
member's reference to another member counts: the referenced nodes of the set
`[Invoice, Ledger]` are `Money` and `Invoice`. The `filter*` fields select from these
results, so they leave out the receiver's subtree too.

**Predecessors are optional.** With `includePredecessors: true` every result node is
followed by its ancestors, nearest first, up to and including the root. This turns a
set of types into the set of every tree node a UI needs to expand to show them.
`billing.referencedNodes(includePredecessors: true)` is `Money`, `com.example.money`,
`billing-core`, root.

**No duplicates, first-seen order.** A node appears once, at the position where it
was first reached: receivers in their order, each receiver's accumulated dependencies
in the model's accumulation order, and each result node directly followed by its
not-yet-listed ancestors.

Every field that offers predecessors names the argument `includePredecessors`,
declared `Boolean! = false`: a client may leave it out but not pass `null`.

---

## 7. Node properties

`Node.properties` returns key–value facts about a node as a list of `MapEntry`. The
graph-service module supplies them through a `NodePropertiesProvider`; the Hierograph
server's provider reads them from the in-memory hierarchy and, for types, from the
Parquet snapshot.

| Node | Keys |
|---|---|
| every node with a graph-store source | `fqn`, `name`, `kind` |
| module | `artifact` (or `external: "true"` for the external module), `packageCount`, `typeCount` |
| package | `artifact`, `subPackageCount`, `directTypeCount`, `descendantTypeCount` |
| type | `artifact`, `sourceFile`, `workspacePath`, `sourceRootPath`, `repositoryPath`, `classHash`, `visibility`, `modifiers`, `abstract`, `final`, `static`, `methodCount`, `constructorCount`, `fieldCount` |
| external type | `external: "true"` |
| root | none |

All values are strings; a value is `null` only where the underlying fact is (a node
without a kind has `kind: null`). A type's `sourceFile`, `classHash` and modifier keys
appear only when the snapshot row carries them.

**Where a type's source file is.** `sourceFile` is the file's name, as the class file
records it. The file itself is looked up in the source roots the manifest declares for
the type's artifact: in the package's directory first, and failing that (a Kotlin file
may omit the common root package) a root's only file of that name. When found,
`sourceRootPath` names it relative to its source root, `workspacePath` relative to the
workspace (the build root, which `server.workspace` names as the host sees it, also in a
container), and `repositoryPath` relative to the nearest directory up from the build
root that holds `.git`. Paths use `/`. Each key appears only when known: none of them
without a manifest that names source roots, `repositoryPath` without a repository
around the workspace.

**Why batched.** Type properties come from Parquet, and reading Parquet once per node
would make a query over a hundred types a hundred file scans. The resolver is a
`@BatchMapping`: Spring GraphQL collects every `Node` in the response whose
`properties` is selected and resolves them in **one** provider call, which reads each
Parquet table once, filtered to the requested types. A query that does not select
`properties` triggers no read at all.

A node the provider does not answer gets an empty list, because the field is
non-null. Without a provider bean, or without a loaded graph, every node gets an
empty list.

---

## 8. Pagination

`DependencySet` and `FilteredDependencies` can return their dependencies whole
(`dependencies`) or one page at a time (`dependencyPage(pageNumber, pageSize)`).
Pages are **1-based** slices of the list in its fixed order (§11.5):

```
5 dependencies, pageSize 2
page 1 → d0 d1      page 2 → d2 d3      page 3 → d4      page 4 → (empty)
pageInfo: maxPages 3, totalCount 5
```

| `PageInfo` field | Value |
|---|---|
| `pageNumber` | the requested page |
| `pageSize` | the requested size |
| `totalCount` | the number of dependencies in the whole set |
| `maxPages` | `ceil(totalCount / pageSize)`; `0` for an empty set |

A page past the end is empty, not an error, so a client can stop at the first empty
page or at `maxPages`. A `pageNumber` or `pageSize` below 1 is a `BAD_REQUEST` (§9).

The pages of one set are consistent with each other only while the served graph does
not change. Unlike the MCP tools' cursors, page numbers carry no fingerprint; a
client that pages across a reload can see a dependency twice or miss one.

---

## 9. Errors

GraphQL reports errors in the response's `errors` array, alongside whatever data
could be resolved. The API distinguishes three classes.

**Invalid arguments** are `BAD_REQUEST` errors with a message that names the problem.
A resolver throws `InvalidArgumentException`, and `InvalidArgumentExceptionResolver`
maps it to a GraphQL error of type `BAD_REQUEST` with the exception's message. Without
this mapping the client would see an opaque `INTERNAL_ERROR` for its own mistake.

**No graph** is a `GRAPH_UNAVAILABLE` error. The server starts without a graph when
its source cannot be built, for example before the project is compiled. The
`HierarchicalGraphProvider` then throws `GraphUnavailableException`, and
`GraphUnavailableExceptionResolver` reports it with the classification
`GRAPH_UNAVAILABLE` and a message saying how to make a graph available. A client
recognises the state by its classification and retries later, rather than taking it
for its own mistake or a server fault.

**Anything else** is reported by Spring GraphQL's default handling as an
`INTERNAL_ERROR`, without the exception's message.

| Situation | Effect |
|---|---|
| `findNodes` with a `limit` outside 1..200 | `BAD_REQUEST`: `limit must be between 1 and 200, was …` |
| `findNodes` with a blank `name` | `BAD_REQUEST`: `name must not be blank` |
| `findNodes` with an unknown kind | `BAD_REQUEST` naming the unknown kinds and listing every valid kind and group alias |
| `findNodes` without a `NodeSearch` bean | `BAD_REQUEST`: `findNodes is not available: no search index is configured` |
| `dependencyPage` with `pageNumber` < 1 or `pageSize` < 1 | `BAD_REQUEST`: `pageNumber must be >= 1 (pages are 1-based), was …` / `pageSize must be >= 1, was …` |
| A node id that is not a number | `BAD_REQUEST`: `Invalid node id '…': a node id is a numeric handle`; the field resolves to `null`, or, for a non-null field such as `nodes(ids)`, its nearest nullable parent does |
| A dependency id not of the form `<number>_<number>_<type>` | `BAD_REQUEST`: `Invalid dependency id '…': expected <source id>_<target id>_<type>` |
| A node or dependency id that is well-formed but names nothing | `NOT_FOUND`, non-fatal: the field answers without the id, and the error lists it; except `aggregatedDependencies`, which answers the pair with that end `null` (§11.1) |
| `aggregatedDependencies` with more than 1000 pairs | `BAD_REQUEST`: `At most 1000 pairs, was …` |
| `matchTree` or `matchDependencyTree` with a `limit` outside 1..200 | `BAD_REQUEST`: `limit must be between 1 and 200, was …` |
| A `DependencyFilter`, `matchingDescendantIds`, `matchTree` or `matchDependencyTree` text of more than 200 characters | `BAD_REQUEST`: `A filter text has at most 200 characters, was …` |
| A `DependencyFilter` ignored or kept id that names no node | no effect, not reported |
| No graph loaded yet | `GRAPH_UNAVAILABLE`; `hierarchicalGraph` is `null` |
| `hierarchicalGraph(view)` naming no view | `VIEW_NOT_FOUND`, listing the known views; `hierarchicalGraph` is `null` |
| `hierarchicalGraph(view)` naming a view whose document does not parse | `VIEW_INVALID`, with its problems |
| Two `hierarchicalGraph` fields in one request with different views (or one without) | `BAD_REQUEST`: `A request answers in one view, …` |

**Unknown ids** are a fourth class. A client that holds ids across a rebuild can
legitimately ask for a node that has since disappeared, so an unknown id does not
fail the field: a single lookup returns `null`, a list argument drops the id, and a
filter ignores it. The field reports the id all the same, so the client can tell a
stale id from an empty result. Resolvers report each unknown id to `UnknownIds`; the
`UnknownIdReporting` instrumentation collects the reports of each data fetcher and
attaches one `NOT_FOUND` error to that field's result, next to its data:

```json
{
  "message": "Unknown ids, left out of the result: no node with id '424242'",
  "path": ["hierarchicalGraph", "nodes"],
  "extensions": {
    "classification": "NOT_FOUND",
    "unknownNodeIds": ["424242"],
    "unknownDependencyIds": []
  }
}
```

A well-formed query that finds nothing, such as an aggregated dependency between two
unconnected subtrees, reports no error.

**Where an error lands.** A rejected argument makes its field `null`. The top-level
fields that take ids (`node`, `nodes`, `dependency`, `dependencies`,
`dependencySetForAggregatedDependency`) and `dependencyPage` are nullable, so a
rejection nulls only that field. On a non-null nested field, the `null` moves up to
the nearest nullable ancestor, as GraphQL prescribes.

---

## 10. Consistency and cost

**One graph per request.** Resolvers read the graph service many times in one
request: the hierarchy in nearly every field, the search index in `findNodes`, the
hierarchy and the Parquet tables in the properties batch. A reload can complete
between any two of those reads. `GraphSnapshotPinning` keeps one request on one graph,
in two roles:

- As a `WebGraphQlInterceptor`, it captures the service's live snapshot into the
  request's GraphQL context when the request arrives.
- As a graphql-java `Instrumentation`, it pins that snapshot
  (`HierarchicalGraphService.withPinnedSnapshot`) around every non-trivial data
  fetcher, on whichever thread the fetcher runs. The properties batch loader runs
  outside any data fetcher and pins the same snapshot itself.

A response is therefore computed entirely from the graph that was live when the
request arrived, as an MCP tool call is.

**One view per request.** `hierarchicalGraph(view: …)` answers in a
[view](../../io.hierograph.server.views/spec/hierograph-views.md#83-graphql). `QueryController` resolves the view against the request's
snapshot and stores the view's snapshot in the GraphQL context; from then on
`GraphSnapshotPinning` pins that snapshot instead, around every data fetcher and in
the properties batch. A request therefore answers in one view: a second
`hierarchicalGraph` field naming another view, or none, is rejected. A reload that completes meanwhile takes
effect from the next request on. Different requests may see different graphs, so ids
and page numbers held across requests follow the rules of §4 and §8.

**Cost per field.** Fields that start at a node cost in proportion to its subtree;
fields that start at the whole graph cost in proportion to the graph.

| Field | Cost |
|---|---|
| `node`, `nodes`, `rootNode`, `parent`, `children`, `hasChildren` | lookups: constant per id |
| `referencedNodes`, `dependenciesTo`, `filter*`, … | the receiver's accumulated dependencies, cached per hierarchy |
| `dependencySetForAggregatedDependency` | the aggregated dependency, cached per hierarchy |
| `aggregatedDependencies` | per pair: the aggregated dependency, cached per hierarchy |
| `orderedAdjacencyMatrix` | builds a DSM over the set: SCCs, ordering and a weight matrix |
| `findNodes` | one pass over the search index |
| `dependency(id)`, `dependencies(ids)` | per id: the source node's outgoing core dependencies |
| `properties` | one batched Parquet read per response (§7) |

A dependency id names both endpoints, so `dependency(id)` looks up the source node
and searches only its outgoing core dependencies, never the whole graph.

---

## 11. API reference

The schema lives in two files under `src/main/resources/graphql/`:
`hierograph.graphqls` declares `Query` and the empty `HierarchicalGraph` type, and
`hierograph-hierarchicalgraph.graphqls` extends `HierarchicalGraph` and declares every
other type. Every type, field and enum value carries a description, which GraphiQL
shows in its documentation pane. One `@Controller` per GraphQL type holds its
resolvers.

### 11.1 `Query` and `HierarchicalGraph`

```graphql
type Query {
    hierarchicalGraph(view: String): HierarchicalGraph
}
```

`hierarchicalGraph` returns the served hierarchy (`QueryController`); with `view`,
the hierarchy of that [view](../../io.hierograph.server.views/spec/hierograph-views.md), whose groups are nodes of type `view.group` above
the nodes they group. Their ids work in every field that takes node ids, and
`findNodes` finds them. Its fields
(`HierarchicalGraphController`):

| Field | Returns | Description |
|---|---|---|
| `identifier` | `ID!` | The root node's handle. |
| `rootNode` | `Node!` | The root of the tree. Its children are the modules. |
| `node(id)` | `Node` | The node with this handle, or `null` with a `NOT_FOUND` error (§9). |
| `nodes(ids)` | `NodeSet` | The nodes with these handles, in argument order; unknown ids are dropped and reported (§9), duplicates kept. |
| `findNodes(name, kinds, limit = 50)` | `[Node!]!` | Name search, see below. |
| `dependency(id)` | `Dependency` | The core dependency with this id (§4), or `null` with a `NOT_FOUND` error. A malformed id is a `BAD_REQUEST`. |
| `dependencies(ids)` | `DependencySet` | The core dependencies with these ids, in argument order without duplicates; unknown ids are dropped and reported. `null` only when an id is malformed. |
| `dependencySetForAggregatedDependency(sourceNodeId, targetNodeId)` | `DependencySet` | The core dependencies of the aggregated dependency from the first subtree to the second; `null` when either id names no node or no core dependency connects the subtrees. |
| `aggregatedDependencies(pairs)` | `[NodePairDependency!]!` | Each pair's aggregated weight, source subtree into target subtree, in argument order, duplicates kept; 0 when none. An id that names no node is not reported: its end is `null` (see below). At most 1000 pairs. |
| `dependencyKinds` | `[String!]!` | Every dependency kind id that occurs in the graph, ordered by id: the vocabulary of `DependencyFilter.kinds` (§11.5). It depends on the graph only, not on a view; computed once per graph. Empty for a graph that doesn't record kinds. |

**`aggregatedDependencies`** answers for a list of dependencies a client was handed,
such as the pairs in a structure map link: for each pair, whether its ends still name
nodes and how heavily the source's subtree depends on the target's. A link outlives
the graph it was made from, and the client reports every pair itself, so an id that
names no node is not a `NOT_FOUND` error here: the pair comes back with `sourceNode`
or `targetNode` `null` and weight 0. An id that is not a number is still a
`BAD_REQUEST`, and so are more than 1000 pairs.

**`findNodes`** is the only name-based entry point; every other field takes ids. It
delegates to the graph service's `NodeSearch`, the implementation behind the MCP
`find_node` tool, so both match and rank identically:

- **Matching.** Case-insensitive substring match on the node's simple name and on its
  fully-qualified name.
- **Ranking.** Exact name first, then exact fully-qualified name, then name prefix,
  then substring anywhere. Ties go to the shorter fully-qualified name.
- **`kinds`.** Restricts the result to node kinds (`java.module`, `java.package`,
  `java.class`, `java.interface`, `java.enum`, `java.record`, `java.annotation`,
  `java.method`, `java.field`, `external.type`) and the group aliases `types`,
  `members` and `packages`. Without `kinds` only modules, packages and types are
  searched; methods and fields appear only when requested.
- **`limit`.** 1 to 200, default 50. The result is the best `limit` matches, not a
  page; there is no way to ask for the next ones.

`findNodes(name: "invoice")` returns `Invoice`. `findNodes(name: "billing")` returns
the package `com.example.billing` (exact name) before the module `billing-core`
(name prefix).

### 11.2 `Node`

Resolvers in `NodeController`. The receiver is an `INode`; structure comes from the
served hierarchy.

| Field | Returns | Description |
|---|---|---|
| `id` | `ID!` | The handle (§4). |
| `text` | `String!` | The node's qualified name: the type FQN, the package name, the artifact key for a module, `<owner fqn>#<signature>` for a member; empty for the root. |
| `type` | `String!` | The node's kind as a string (`java.class`, `java.package`, `external.type`, …); `Unknown` when the node has no kind, as the root. |
| `parent` | `Node` | The parent; `null` for the root. |
| `predecessors(compact)` | `[Node!]!` | The ancestors, nearest first, up to and including the root. With `compact: true`, without the packages chain folding skips: the ancestors as a folded tree shows them. |
| `hasChildren` | `Boolean!` | Whether the node has children. Lets a tree view draw an expander without loading them. |
| `children(compact)` | `NodeSet!` | The children, in insertion order. With `compact: true`, the display children of chain folding (below). |
| `compactedFrom` | `[Node!]!` | The packages the node stands for in a folded tree, outermost first; empty when it isn't folded, and for a skipped package. |
| `displayText` | `String!` | The node's name in a folded tree (below). |
| `displayNode` | `Node!` | Where the node is shown in a folded tree: itself, or for a skipped package the end of its chain. |
| `childrenFilteredByReferencedNodes(referencedNodeIds, compact = false)` | `NodeSet!` | The children whose subtree depends on the subtree of at least one of the given nodes (§5); with `compact`, of the display children of chain folding. |
| `childrenFilteredByReferencingNodes(referencingNodeIds, compact = false)` | `NodeSet!` | The children whose subtree is depended on by the subtree of at least one of the given nodes; with `compact`, of the display children. |
| `childrenContainingNodes(nodeIds, compact = false)` | `NodeSet!` | The children whose subtree holds at least one of the given nodes (or is one): the path down to them, a level at a time; with `compact`, of the display children. |
| `properties` | `[MapEntry!]!` | Key–value facts about the node (§7). |
| `dependenciesTo(targetNodes)` | `[Dependency!]!` | The core dependencies from this subtree whose target lies in the subtree of one of the given nodes. |
| `dependenciesFrom(sourceNodes)` | `[Dependency!]!` | The core dependencies into this subtree whose source lies in the subtree of one of the given nodes. |
| `incomingDependencies(selfReferences = EXCLUDE)` | `DependencySet!` | The core dependencies into this subtree from outside it, see below. |
| `outgoingDependencies(selfReferences = EXCLUDE)` | `DependencySet!` | The core dependencies from this subtree to outside it. |
| `referencedNodes(includePredecessors)` | `NodeSet!` | The targets of this subtree's outgoing core dependencies, outside the subtree (§6). |
| `referencingNodes(includePredecessors)` | `NodeSet!` | The sources of this subtree's incoming core dependencies, outside the subtree (§6). |
| `filterReferencedNodes(nodeIds, nodesToConsider, includePredecessors)` | `NodeSet!` | The referenced nodes that lie in the expanded node set (§5). |
| `filterReferencingNodes(nodeIds, nodesToConsider, includePredecessors)` | `NodeSet!` | The referencing nodes that lie in the expanded node set. |

**`childrenFilteredBy…`** answers the drill-down question "which of my children
cause this dependency?". A UI that shows `billing → money` can ask
`billing.childrenFilteredByReferencedNodes([money])` and get `Invoice` and `Ledger`.
With `compact`, the filtered children are display children, so a tree reduced to
the nodes with a dependency folds exactly as the hierarchy tree does.
`childrenContainingNodes` walks down to given nodes a level at a time: a tree of
the nodes on the other end of a selection's dependencies, folded the same way.

**Chain folding.** `children(compact: true)` folds each chain of lone packages (a
package holding nothing but one package, and so on down) to its last package, by the
rule of the
[algorithms specification, §8](../../../hierograph-hierarchicalgraph/io.hierograph.hierarchicalgraph.algorithms/spec/hierarchicalgraph-algorithms.md#8-chain-folding)
with packages as the foldable nodes (`PackageFolding`): a chain never crosses a
module, a view group or External Types, and External Types' packages fold like any
other. It is computed in the request's hierarchy, so a view's moves and exclusions
are folded as they leave the tree, and nothing is stored. The skipped packages stay
real nodes: `node(id)` finds them, and `displayNode` says where they are shown, so a
client reveals a link to `io.hierograph` at `io.hierograph.server`. `displayText`
names a folded node by its qualified name relative to the package it is shown under
(`server.mcp` under `io.hierograph`), in full under a module (`io.hierograph.server`),
and any other node by its own name. Folding changes no dependency and no weight, so
`children(compact: true) { levelization }` levelizes the chain ends, and its tangles
and feedback dependencies name them.

**`dependenciesTo` / `dependenciesFrom`** list the dependencies in the order of the
node's accumulated dependencies, so they include internal ones when a target lies in
the node's own subtree.

**`incomingDependencies` / `outgoingDependencies`** are the dependencies that cross the
node's boundary in one direction, as a dependency set: those whose target lies in the
subtree and whose source doesn't (incoming), and the mirror image (outgoing).
Dependencies inside the subtree are left out, as `referencingNodes` and
`referencedNodes` leave them out, unless `selfReferences` asks for them: `EXCLUDE` (the
default) leaves them out, `INCLUDE` takes them too, `ONLY` holds nothing else. A
self-reference has both ends in the subtree, so it is in both sets: `ONLY` gives the
same dependencies for both, and with `INCLUDE` the sizes of the two don't add up to the
number of distinct dependencies. What two narrowed sets share is counted by narrowing
twice, `FilteredDependencies.filteredDependencies`. On a `NodeSet`, the members are one
group: a dependency between two members is a self-reference. A type's references to
itself are not in the graph, so a single type has none. The dependencies are in the
order of the node's accumulated dependencies. A client builds both trees of a node's
dependencies from one set, with `filteredChildren(…, SOURCE)` and `filteredChildren(…,
TARGET)`, narrows it with `filteredDependencies`, and pages it. The set is not stored:
it is filtered per request from the hierarchy's per-node accumulated dependencies, which
are cached for the hierarchy's lifetime, so a new graph generation or a dropped view
takes them along and nothing has to be released.

### 11.3 `NodeSet`

Resolvers in `NodeSetController`. A node set is an ordered list of nodes.

| Field | Returns | Description |
|---|---|---|
| `nodes` | `[Node!]!` | The nodes, in set order. |
| `nodeIds` | `[ID!]!` | Their handles, in the same order. |
| `orderedAdjacencyMatrix(kinds)` | `OrderedAdjacencyMatrix!` | The DSM over the set (§11.8); with `kinds`, the cells count only the references of those kinds. |
| `matchingDescendantIds(text, includePredecessors = false)` | `[ID!]!` | The handles of the members' display descendants (`children(compact: true)`, down to types, not their members) that match `text` themselves, in tree order; with `includePredecessors`, each match preceded by its display ancestors up to and including the member. The node match is the one of `DependencyFilter` (§11.5). Empty for a blank `text`; more than 200 characters is a `BAD_REQUEST`. |
| `matchTree(text, limit = 100)` | `MatchTree!` | The rows a search finds in the tree whose top rows are the members (*Match tree*, below). |
| `incomingDependencies(selfReferences = EXCLUDE)` / `outgoingDependencies(selfReferences = EXCLUDE)` | `DependencySet!` | The core dependencies into and out of the members' subtrees, the set taken as one group (§11.2). |
| `matchDependencyTree(text, ends, directions, incomingFilter, outgoingFilter, limit = 100, selfReferences = EXCLUDE)` | `MatchTree!` | The same for a tree built from the members' dependencies (*Match tree*, below). |
| `levelization` | `Levelization!` | The set in rows by level, with its tangles and feedback dependencies (§11.8, *Levelization*). |
| `referencedNodes(includePredecessors)` | `NodeSet!` | The union of the members' referenced nodes (§6). |
| `referencingNodes(includePredecessors)` | `NodeSet!` | The union of the members' referencing nodes. |
| `filterReferencedNodes(nodeIds, nodesToConsider, includePredecessors)` | `NodeSet!` | The union of the members' filtered referenced nodes (§5). |
| `filterReferencingNodes(nodeIds, nodesToConsider, includePredecessors)` | `NodeSet!` | The union of the members' filtered referencing nodes. |

The set-level fields exist so a client can ask about a selection (the children of a
module, a user's multi-select) in one field rather than one per node, and get the
union without duplicates.

*Match tree.* `matchTree` searches the tree a client draws from the members: the
members themselves and their display descendants (`children(compact: true)`, down to
types). It returns `total`, the number of matching rows; `rows`, the first `limit` of
them in tree order, each with its display ancestors, every row once and after its
parent (`parentId`, `null` for a top row; `matches` is false for a row that is only an
ancestor); and `bestId`, the match a client offers first: the first row whose
`displayText` equals the text, else the first that starts with it, else the first
match. Siblings are in the order of `orderedAdjacencyMatrix` over their whole level,
so the result has the order of the tree it searches. A member inside another member is
a row below it, not a top row. The node match is the one of `DependencyFilter`
(§11.5): a type also matches by its qualified name, so the name of a package finds
every type below it. The hierarchy's search asks
`rootNode.children(compact: true).matchTree(text)`.

`matchDependencyTree` searches a tree built from the members' dependencies, the members
taken as one group. It has only the rows whose subtree holds an end of a dependency in
the sets of `directions` (`INCOMING`, `OUTGOING`), each set narrowed by its
`DependencyFilter`; two directions give the union of both sets, each row once. `ends`
names the side: the tree of the `OTHER` ends starts at the root's children and has the
rows `filteredDependencies(…).filteredChildren(compact: true)` drills down to; the tree
of the `OWN` ends starts at the members, in the order given, which are rows also when
they hold no end. An empty `directions` therefore finds nothing but members.
`selfReferences` applies to both sets as it does to the two fields; with it, the tree of
the `OTHER` ends also has rows in the members. Everything else is as in `matchTree`.

### 11.4 `Dependency`

Resolvers in `DependencyController`. The receiver is an `ICoreDependency`.

| Field | Returns | Description |
|---|---|---|
| `id` | `ID!` | `<source handle>_<target handle>_<type>` (§4). |
| `sourceNode` | `Node!` | The depending type. |
| `targetNode` | `Node!` | The type depended upon. |
| `type` | `String!` | The dependency's type; `DEPENDS_ON` in Hierograph. |
| `weight` | `Int!` | The number of individual references from source to target. |
| `kinds` | `[DependencyKindCount!]!` | What the references are, by kind (`DependencyKind`: `extends`, `implements`, `calls`, `has_type`, …), each `{ kind count }`, the most frequent first, ties by name. Empty for a graph that doesn't record kinds. |

The schema does not expose the dependency's attribute bits (extends, implements,
annotated-by, other uses) as such; `kinds` counts the same facts in more detail.

### 11.5 `DependencySet`

Resolvers in `DependencySetController`. A dependency set is an ordered list of core
dependencies: the aggregated dependency's order for
`dependencySetForAggregatedDependency`, argument order for `dependencies(ids)`, the
node's accumulated dependencies for `Node.incomingDependencies` / `outgoingDependencies`.

| Field | Returns | Description |
|---|---|---|
| `size` | `Int!` | The number of dependencies. |
| `references` | `Int!` | The individual references the dependencies stand for: the sum of their weights. |
| `dependencies` | `[Dependency!]!` | All of them, in set order. |
| `dependencyPage(pageNumber, pageSize)` | `DependencyPage` | One page (§8). |
| `filteredChildren(parentNode, parentNodeType, compact = false)` | `[Node!]!` | The children of `parentNode` whose subtree contains a source (`SOURCE`) or a target (`TARGET`) of a dependency in the set, in child order; with `compact`, of the display children (§11.2). Empty, with a `NOT_FOUND` error, when `parentNode` names no node. |
| `filteredChildrenIds(parentNode, parentNodeType, compact = false)` | `[ID!]!` | Their handles. |
| `filteredChildrenWithCounts(parentNode, parentNodeType, compact = false)` | `[FilteredChild!]!` | The same children, each with the number of dependencies whose end on that side lies in its subtree (`dependencies`) and their summed weight (`references`): what a tree built from the set shows next to its rows. |
| `filteredDependencies(nodeSelection, filter)` | `FilteredDependencies!` | The dependencies whose endpoints lie in the selected subtrees and that pass the filter, see below. |

**`filteredChildren`** drills a dependency set down one level (§5): it returns the
children of `parentNode` that contain a source or a target. For the set behind
`billing → money`, `filteredChildren(parentNode: billing-core, parentNodeType: SOURCE)`
is `com.example.billing`, and with `parentNode: com.example.billing` it is `Invoice`
and `Ledger`. A child is returned once, however many endpoints it contains. With
`compact`, the children are display children, so a tree built from the set folds
chains of lone packages as the hierarchy tree does: a folded child stands for its
chain, whose skipped packages hold nothing else.

**`filteredDependencies`** narrows the set to the dependencies between a chosen group
of sources and a chosen group of targets. Each `NodeSelection` contributes its ids to
the source side (`SOURCE`) or the target side (`TARGET`). A dependency is kept when
its source lies in the subtree of a source-side node **and** its target lies in the
subtree of a target-side node (§5). A side restricts as soon as a selection names an
id for it: a side no selection names, or only with an empty id list, does not
restrict. Ids that name no node match nothing, so a side selected only with unknown
ids keeps no dependency at all, and a stale selection yields an empty result rather
than the whole set.

```graphql
filteredDependencies(nodeSelection: [
  { selectedNodeIds: ["6043318829475510"], selectedNodesType: SOURCE }
])
# from dependencySetForAggregatedDependency(billing, money): Ledger → Money only
```

**`filter`** (`DependencyFilter`, optional) constrains the set further: by kind, by
the names of the endpoints, and by ignored subtrees with kept subtrees as exceptions
below them. Every field is optional; an
absent field does not constrain, and a filter without fields gives the result
without it. A dependency passes when it passes every field
(`DependencyFilters.apply`).

| Field | A dependency passes when |
|---|---|
| `kinds: [String!]` | it has references of at least one of the kinds. Unknown kind ids are ignored; an empty list lets nothing pass. |
| `sourceText: String` | its source passes the text: the source or one of its ancestors below the root matches it. Blank does not constrain. |
| `targetText: String` | the same for its target. |
| `ignoredSourceIds: [ID!]`, `keptSourceIds: [ID!]` | its source is not ignored by the nearest mark (below). Unknown ids have no effect and are not reported. |
| `ignoredTargetIds: [ID!]`, `keptTargetIds: [ID!]` | the same for its target. |

*The nearest mark* (`SideMarks`) decides for an endpoint: the endpoint itself and
then its ancestors, nearest first, are looked up in the ignored and the kept ids of
its side, and the first node found in either decides. Found among the ignored ids,
the dependency is removed; found among the kept ids, or not found at all, the
endpoint passes. An id in both lists counts as ignored; a kept id without an ignored
id among its ancestors has no effect. The lists need not be in any normal form.

*The node match* (`NodeTextMatcher`) is a case-insensitive substring test in the
root locale of the trimmed text against the node's `displayText` and, for a package
or a type, its `text`. A module's `text` is its artifact coordinate with the version,
so it is not matched: `0.4` would match every module. Because a matching ancestor
passes its subtree, a package or module name passes every type below it. A text of
more than 200 characters is a `BAD_REQUEST`.

*Filtered references.* Under `kinds`, a dependency counts only the references of the
allowed kinds (`DependencyFilters.weight`): `calls 1, annotated_by 9` counts 1 under
`kinds: [calls]`. Every aggregate of the result uses them: `references`,
`filteredChildrenWithCounts.references` and `kindCounts`. `Dependency.weight` and
`Dependency.kinds` are facts of the graph and stay unfiltered; a client derives a
row's filtered references from `kinds`.

For the worked example of the dependency filters specification, the outgoing set of
`com.example.billing` holds 5 dependencies with 20 references; `kinds: [calls,
instantiates]` leaves 4 with 13, ignoring `Ledger` on the source side 3 with 8, and
ignoring `java` on the target side 2 with 5. Without kinds, ignoring `External Types`
on the target side leaves 3 with 10, and keeping `java.math` below it 4 with 14
(`DependencyFiltersTest`).

### 11.6 `FilteredDependencies`

Resolvers in `FilteredDependenciesController`. The result of
`DependencySet.filteredDependencies`; it has the same list fields, plus node
extraction.

| Field | Returns | Description |
|---|---|---|
| `filteredDependencies(nodeSelection, filter)` | `FilteredDependencies!` | These dependencies narrowed once more (§11.5): those that pass both, with the kinds both filters allow. |
| `size` | `Int!` | The number of dependencies. |
| `references` | `Int!` | The individual references the dependencies stand for: the sum of their weights; under a kind filter, of their references of the allowed kinds. |
| `kindCounts` | `[DependencyKindCount!]!` | The references of the set per kind the filter allows (every kind without `kinds`); kinds with none left out, ordered by kind id. Their sum is `references`. Requested with a filter without `kinds`, the counts tell what each kind would add (a facet). |
| `dependencies` | `[Dependency!]!` | All of them, in set order. |
| `dependencyPage(pageNumber, pageSize)` | `DependencyPage` | One page (§8). |
| `filteredChildren(parentNode, parentNodeType, compact = false)` | `[Node!]!` | As `DependencySet.filteredChildren`, over the narrowed set: the tree of one side, reduced to what the other side's selection reaches. |
| `filteredChildrenIds(parentNode, parentNodeType, compact = false)` | `[ID!]!` | Their handles. |
| `filteredChildrenWithCounts(parentNode, parentNodeType, compact = false)` | `[FilteredChild!]!` | As `DependencySet.filteredChildrenWithCounts`, over the narrowed set; `references` are filtered references. |
| `nodes(nodeType, includePredecessors)` | `[Node!]!` | The distinct sources (`SOURCE`) or targets (`TARGET`) of the dependencies (§6). |
| `nodeIds(nodeType, includePredecessors)` | `[ID!]!` | Their handles. |
| `referencedNodes(nodeType, includePredecessors)` | `[Node!]!` | Every node that those sources or targets depend on, across the whole graph (§6). |
| `referencedNodeIds(nodeType, includePredecessors)` | `[ID!]!` | Their handles. |

**`referencedNodes`** is not limited to the filtered set: it follows *all* outgoing
dependencies of the extracted nodes. It answers "what else do the types in this cell
depend on?".

### 11.7 `DependencyPage` and `PageInfo`

| Type | Field | Returns | Description |
|---|---|---|---|
| `DependencyPage` | `pageInfo` | `PageInfo!` | Where the page sits (§8). |
| | `dependencies` | `[Dependency!]!` | The page's dependencies. |
| `PageInfo` | `pageNumber` | `Int!` | The requested page, 1-based. |
| | `maxPages` | `Int!` | The number of non-empty pages. |
| | `pageSize` | `Int!` | The requested size. |
| | `totalCount` | `Int!` | The size of the whole set. |

### 11.8 `OrderedAdjacencyMatrix`

`NodeSet.orderedAdjacencyMatrix` builds a dependency structure matrix with
`GraphAlgorithms.createDependencyStructureMatrix` over the set's nodes and the served
hierarchy. The
[algorithms specification](../../../hierograph-hierarchicalgraph/io.hierograph.hierarchicalgraph.algorithms/spec/hierarchicalgraph-algorithms.md)
defines the ordering and the cycle detection; this type serialises the result.

| Type | Field | Returns | Description |
|---|---|---|---|
| `OrderedAdjacencyMatrix` | `orderedNodes` | `[Node!]!` | The set in DSM order: dependents first, each cycle a contiguous block. |
| | `cells` | `[Cell!]!` | The non-zero cells, row by row, column by column. |
| | `stronglyConnectedComponents` | `[StronglyConnectedComponent!]!` | The cycles: components of more than one node. Empty for an acyclic set. |
| `Cell` | `row` | `Int!` | Index into `orderedNodes` of the depending node. |
| | `column` | `Int!` | Index into `orderedNodes` of the node depended upon. |
| | `value` | `Int!` | The summed weight of the core dependencies from the row's subtree into the column's; with `kinds`, of their references of those kinds. |
| `StronglyConnectedComponent` | `nodes` | `[Node!]!` | The cycle's nodes, in DSM order. |
| | `nodeIds` | `[ID!]!` | Their handles, in the same order. |
| | `nodePositions` | `[Int!]!` | Their indices into `orderedNodes`, in the same order, so ascending. |

**`kinds`.** With `orderedAdjacencyMatrix(kinds:)`, the cells are computed with
`DependencyAggregation.computeAdjacencyMatrix` charging each core dependency its
references of the kinds; cells of 0 are left out as without the argument. The order
and the cycles stay those of all references, so a client that orders rows by the
matrix (the hierarchy tree) never sees them move when the kinds change. Unknown kind
ids are ignored.

**Sparse cells.** A matrix over *n* nodes has *n*² cells, most of them zero. Sending
only the non-zero ones keeps a 200-package matrix small. A cell on the diagonal
(`row == column`) is the subtree-internal weight of that node.

**Parallel lists.** `nodes[k]`, `nodeIds[k]` and `nodePositions[k]` describe the
same member: `orderedNodes[nodePositions[k]]` is `nodes[k]`. A client marks the cycle's
rows with the positions and labels them from `nodes`, without a second lookup. The
algorithm reports a cycle's members in the reverse of DSM order; the API re-sorts them
so the three lists line up.

For `nodes(ids: [billing, money]) { orderedAdjacencyMatrix }`:

```
orderedNodes  billing, money
cells         (0,0) 2    Ledger → Invoice, internal to billing
              (0,1) 4    Invoice → Money 3 + Ledger → Money 1
stronglyConnectedComponents  []
```

#### Levelization

`NodeSet.levelization` lays the set out in rows by level with
`GraphAlgorithms.levelize`, as a levelized structure map draws a container's children:
`node(id) { children(compact: true) { levelization } }`, over the chain ends of a
folded tree. The
[algorithms specification](../../../hierograph-hierarchicalgraph/io.hierograph.hierarchicalgraph.algorithms/spec/hierarchicalgraph-algorithms.md#73-levelization)
defines the levels, tangles and feedback dependencies; this type serialises them.

| Type | Field | Returns | Description |
|---|---|---|---|
| `Levelization` | `levels` | `[Level!]!` | The rows, bottom first: `levels[0]` holds the members that depend on no other member, and a member sits one row above the highest member it depends on. |
| | `tangles` | `[Tangle!]!` | The cycles of two or more members, each on one row, in DSM order of their first member. Empty for an acyclic set. |
| | `feedbackDependencies` | `[FeedbackDependency!]!` | The dependencies against a tangle's order, heaviest first: the cheapest set whose removal untangles the tangles. |
| `Level` | `index` | `Int!` | The row, `0` at the bottom. |
| | `nodes` | `[Node!]!` | The members in the row, in DSM order; the order carries no other meaning. |
| `Tangle` | `level` | `Int!` | The row the tangle sits in. |
| | `nodes` | `[Node!]!` | The members, dependents first: the order that keeps the heaviest dependencies pointing down. |
| | `rows` | `[Level!]!` | The members in rows inside the tangle, bottom first: a member sits above the later members it depends on. |
| `FeedbackDependency` | `sourceNode`, `targetNode` | `Node!` | The member that depends, and the member it depends on, placed before it. |
| | `weight` | `Int!` | The summed weight of the core dependencies from the source's subtree into the target's. |
| | `dependencies` | `DependencySet!` | Those core dependencies: what has to change to remove it. Paged like any dependency set (`dependencyPage`). |

Every dependency between two members points to a lower row, except those inside a
tangle. A client draws the rows bottom-up and only the feedback dependencies as
arrows: a clean set is all rows and no arrows. A container's map is loaded one
container at a time, as it is expanded.

### 11.9 Enums, inputs and `MapEntry`

| Name | Kind | Values / fields | Used by |
|---|---|---|---|
| `SelfReferences` | enum | `EXCLUDE`, `INCLUDE`, `ONLY` | `incomingDependencies`, `outgoingDependencies`, `matchDependencyTree` |
| `NodeType` | enum | `SOURCE`, `TARGET` | `filteredChildren`, `NodeSelection`, `FilteredDependencies` node fields |
| `NodesToConsider` | enum | `SELF`, `SELF_AND_CHILDREN`, `SELF_AND_SUCCESSORS` | the `filter*` fields (§5) |
| `NodeSelection` | input | `selectedNodeIds: [ID!]!`, `selectedNodesType: NodeType!` | `filteredDependencies` |
| `DependencyFilter` | input | `kinds: [String!]`, `sourceText: String`, `targetText: String`, `ignoredSourceIds: [ID!]`, `keptSourceIds: [ID!]`, `ignoredTargetIds: [ID!]`, `keptTargetIds: [ID!]`, all optional | `filteredDependencies` (§11.5) |
| `NodePair` | input | `sourceId: ID!`, `targetId: ID!` | `aggregatedDependencies` |
| `NodePairDependency` | type | `sourceId: ID!`, `targetId: ID!` (as given), `sourceNode: Node`, `targetNode: Node` (`null` when the id names no node), `weight: Int!` | `aggregatedDependencies` |
| `MapEntry` | type | `key: String!`, `value: String` | `Node.properties` |

`NodeType` names a side of a dependency, not a node kind: `SOURCE` is the depending
end, `TARGET` the end depended upon.

### 11.10 `server` and `views`

```graphql
extend type Query {
    server: ServerInfo!
    views: [ViewInfo!]!
    defaultView: DefaultView!
}
```

`server` and `views` are the GraphQL counterparts of the MCP tools `server_info` and
`list_views`, and answer from the same values (`ServerInstance` and the graph
service's typed status, `ViewService.infos()`). Both answer also while no graph is
loaded. A web UI uses them for its start screen and to follow the graph: it polls
`{ server { graph { state generation } } }` and refetches when the generation changes.

`server` (`ServerInfoController`, in the server module because `ServerInstance` is
part of the application) returns `ServerInfo`:

| Field | Type | Description |
|---|---|---|
| `url`, `uiUrl`, `port` | `String`, `String`, `Int` | The MCP URL, the web UI's URL, the port; `null` until the web server is started. |
| `pid` | `Int!` | The server process. |
| `version`, `commit`, `buildTime` | `String`, `Commit`, `String` | From the build and git info in the jar; `null` without it. `Commit` has `id`, `dirty` and `time`. |
| `startedAt` | `String!` | ISO-8601. |
| `workspace`, `stateDir` | `String!` | The workspace served and the state directory. |
| `source` | `GraphSource!` | `kind` (`manifest`, `parquet`, or `null`), and `manifest`, `buildRoot`, `includeTests`, `watchMode`, `buildFilesMode` in manifest mode or `parquetDir` in Parquet mode. |
| `artifacts` | `ArtifactStatus` | Manifest mode: `declared`, `scanned`, and `notCompiled` (`artifact`, `dirs`), the outputs missing from the graph. An output whose source roots hold no file is never written by the build: it is neither declared nor listed, as in `server_info`. `null` otherwise. |
| `graph` | `GraphStatus!` | See below. |
| `jvm` | `JvmStatus!` | The server JVM's current metrics; see below. `server_info` doesn't report them. |
| `viewsVersion` | `String!` | Changes whenever a view document is added, changed or removed, in the project or at runtime; an opaque token. Defining a view doesn't change the graph's `generation`, so a client that follows the views polls this. |

`GraphStatus`:

| Field | Type | Description |
|---|---|---|
| `state` | `GraphState!` | `UNAVAILABLE` without a graph, `UPDATING` while the graph updater is busy, otherwise `LOADED`. |
| `update` | `String` | Manifest mode: `idle`, `pending`, `rescanning`, `applying-manifest` or `reloading`. |
| `generation` | `String` | Changes with every graph build; an opaque token to compare. `null` without a graph. |
| `dataHash`, `loadedAt` | `String` | The graph's data hash and when it became live (ISO-8601). |
| `counts` | `NodeCounts` | `modules`, `packages` and `types` of the scanned code (the synthetic *External Types* module and its packages are not counted), and `total`, all nodes. |

Everything but `counts` is cheap. `counts` walks the graph once per graph build and
is then cached; it is resolved only when the query asks for it.

`JvmStatus` is read from the JVM's platform MXBeans on each request; the server keeps
no history. Byte and millisecond values are `Float`s (GraphQL's `Int` is 32 bits),
exact up to 2^53.

| Field | Type | Description |
|---|---|---|
| `javaVersion`, `javaVendor`, `vmName` | `String!` | The Java runtime. |
| `uptimeMs`, `availableProcessors` | `Float!`, `Int!` | Since the JVM started; the processors it may use. |
| `heap`, `nonHeap` | `MemoryUsage!` | `usedBytes`, `committedBytes`, and `maxBytes` (`null` when the JVM sets no limit, usual for non-heap). For the heap, `usedAfterGcBytes` is what the last collection left in use: the memory really kept, while `usedBytes` also counts garbage between collections. `null` for non-heap and before the first collection. |
| `garbageCollectors` | `[GarbageCollector!]!` | Per collector: `name`, `count` and `timeMs` since the JVM started. |
| `threads` | `ThreadCounts!` | `live`, `peak`, `daemon`. |
| `processCpuLoad` | `Float` | The process's recent CPU load, 0 to 1; `null` when the JVM doesn't report it. |

```graphql
type Mutation {
    runGarbageCollection: JvmStatus!
}
```

`runGarbageCollection` (`ServerInfoController`) asks the JVM for a full collection
(`System.gc()`) and answers its `JvmStatus` afterwards, so `heap.usedAfterGcBytes` is
the memory really kept right now. The web UI's JVM tab offers it as *Run GC*. The JVM
may ignore the request (e.g. with `-XX:+DisableExplicitGC`); the answer is then just
the current metrics.

`views` (`ViewInfoController`) returns one `ViewInfo` per view, as `list_views`
lists them: `name`, `description`, `source` (`project` or `state`), `file`,
`shadowsProjectView`, `valid`, `problems` (empty for a valid view), `restructure`,
and, when the view could be applied to the graph in service, `groupCount`, `errors`
and `warnings` (`null` otherwise). `excludedCount` is the number of nodes a view with
exclusions leaves out, with everything inside them; `null` for a view without
exclusions, or when it was not applied. `excludedNodes` names the outermost nodes it
leaves out (`ExcludedNode`: `id`, `text`, `type`, as for a `Node`); they are not in
the view, so they are not `Node`s of it.

`defaultView` (`ViewInfoController`) is `default` of `list_views`: the hierarchy as
scanned, which a query without `view` answers in. It has a `description` and the
`topLevelCount` of the scanned hierarchy (`null` without a graph). It is listed beside
the views, not among them, so no view name is reserved for it: `view: "default"`
names a view like any other.

---

## 12. Working with the API

**Open the explorer.** With the server running, open
`http://localhost:8765/graphiql/index.html`. The Explorer sidebar lists every field
of the schema; the editor validates queries as you type.

**Query from the command line.**

```bash
curl -X POST http://localhost:8765/graphql \
  -H "Content-Type: application/json" \
  -d '{"query":"{ hierarchicalGraph { rootNode { children { nodes { id text type } } } } }"}'
```

**Find a node by name, then navigate by id.** Start with `findNodes`, keep the ids.

```graphql
{
  hierarchicalGraph {
    findNodes(name: "billing", kinds: ["packages"], limit: 5) { id text }
  }
}
```

```graphql
{
  hierarchicalGraph {
    node(id: "1188503342907715") {
      text
      predecessors { id text }
      children { nodes { id text type hasChildren } }
    }
  }
}
```

**Render a DSM and drill into a cell.** Take a node set's matrix; for a cell
`(row, column)`, pass `orderedNodes[row].id` and `orderedNodes[column].id` to
`dependencySetForAggregatedDependency`.

```graphql
{
  hierarchicalGraph {
    nodes(ids: ["1188503342907715", "5501274918330269"]) {
      orderedAdjacencyMatrix {
        orderedNodes { id text }
        cells { row column value }
        stronglyConnectedComponents { nodePositions }
      }
    }
    dependencySetForAggregatedDependency(
      sourceNodeId: "1188503342907715", targetNodeId: "5501274918330269"
    ) {
      size
      dependencyPage(pageNumber: 1, pageSize: 20) {
        pageInfo { maxPages totalCount }
        dependencies { sourceNode { text } targetNode { text } weight }
      }
    }
  }
}
```

**Explain a dependency from the source side.** Which children of `billing` depend on
anything in `com.example.money`?

```graphql
{
  hierarchicalGraph {
    node(id: "1188503342907715") {
      filterReferencedNodes(
        nodeIds: ["5501274918330269"], nodesToConsider: SELF_AND_SUCCESSORS
      ) { nodes { text } }
      childrenFilteredByReferencedNodes(referencedNodeIds: ["5501274918330269"]) {
        nodes { text }
      }
    }
  }
}
```

**Load properties for a list.** Selecting `properties` on many nodes costs one
batched read (§7).

```graphql
{
  hierarchicalGraph {
    node(id: "1188503342907715") {
      children { nodes { text properties { key value } } }
    }
  }
}
```

**Testing a resolver.** Controllers are plain classes. Build a hierarchy with
`HierarchicalGraphModelFactory`, wrap it in a `HierarchicalGraphProvider`, and
call the resolver method directly:

```kotlin
val graph = HierarchicalGraphModelFactory.createGraph()
val root = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(1L) }
val hierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)

val controller = NodeController(HierarchicalGraphProvider { hierarchy })
val children = controller.children(root, compact = false)
```

For `findNodes`, seed a `HierarchicalGraphService` with the model and pass a
`NodeSearch` over it to `HierarchicalGraphController`.

---

## 13. Guarantees

1. **Read-only.** No query changes the graph, the hierarchy or any file. The only
   mutation, `runGarbageCollection` (§11.10), touches none of them either.
2. **Ids round-trip.** Every `id`, `nodeIds` entry and `filteredChildrenIds` entry a
   response contains is accepted by the id arguments of the next query, and resolves
   to the same node or dependency while the node still exists.
3. **Shared semantics.** A node's handle, its kind string and the ranking of a name
   search are the same as in the MCP tools.
4. **One graph per request.** Every field of a response is computed from the graph
   that was live when the request arrived (§10).
5. **Deterministic for a given graph.** The same query against the same served graph
   returns the same lists in the same order.
6. **No duplicates in derived sets.** The node lists of §6 contain each node once.
7. **Non-null where declared.** `Node.properties` is an empty list, never `null`;
   list fields are empty rather than absent. A field is `null` only where §9 and §11
   say so.
8. **Errors are classified.** Every argument the API validates (§9), malformed ids
   included, produces a `BAD_REQUEST` with a message; a missing graph produces
   `GRAPH_UNAVAILABLE`; an id that names nothing produces a non-fatal `NOT_FOUND`
   listing it. None is an `INTERNAL_ERROR`.

---

## 14. Boundaries

| Not in the GraphQL API | Where it lives |
|---|---|
| Building, holding and reloading the graph | `HierarchicalGraphService` (`io.hierograph.server.graphservice`) |
| Name search matching and ranking | `NodeSearch` (graph service) |
| Reading node properties from Parquet | `ParquetNodePropertiesProvider` (graph service) |
| Tree structure, accumulation, aggregation | `IHierarchy` (`io.hierograph.hierarchicalgraph.model.api`) |
| DSM ordering and cycle detection | `GraphAlgorithms` (`io.hierograph.hierarchicalgraph.algorithms`) |
| Member-level detail (signatures, call sites, field access) | the MCP detail tools (`io.hierograph.mcp.server`) |
| Dependency attribute bits (extends, implements, …) | the MCP dependency tools |
| Graph reload | the MCP `reload_graph` tool |
| HTTP transport, query parsing, batching | Spring GraphQL |
| The GraphiQL page | the server application (`static/graphiql/index.html`) |

Keeping these out leaves the module a mapping layer: it adds no model, no cache and
no I/O of its own, so whatever the graph service serves, the API serves the same.
