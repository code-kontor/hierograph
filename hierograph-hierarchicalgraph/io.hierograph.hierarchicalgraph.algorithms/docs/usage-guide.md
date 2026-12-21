# Working with the hierarchical graph algorithms

This guide shows you how to use `io.hierograph.hierarchicalgraph.algorithms` through the tasks
you typically have: get the coupling numbers among a set of modules or packages, find out whether
they're layered, build a dependency structure matrix (DSM), lay them out in levels, show a tree
with folded package chains, and compare a proposed restructuring with the code as it is.

It's written for Kotlin developers who answer architectural questions from a hierarchical graph
model, such as the MCP tools and the GraphQL resolvers. It assumes you know the model: nodes,
hierarchies, accumulated and aggregated dependencies, and forks. If you don't, read the
[model usage guide](../../io.hierograph.hierarchicalgraph.model/docs/usage-guide.md) first.
Every public class of the package is covered; [Class index](#class-index) lists where.

This guide doesn't cover:

- How the algorithms work inside (Tarjan, FastFAS, the exact ordering) and their formal
  guarantees. See the [algorithms specification](../spec/hierarchicalgraph-algorithms.md).
- The classes in the `internal` package. They implement the entry points and aren't meant to
  be used directly.

## Contents

1. [The idea in one minute](#the-idea-in-one-minute)
2. [The running example](#the-running-example)
3. [Choose a node set](#choose-a-node-set)
4. [Get the coupling numbers of a node set](#get-the-coupling-numbers-of-a-node-set)
5. [Find out whether a node set is layered](#find-out-whether-a-node-set-is-layered)
6. [Build a dependency structure matrix](#build-a-dependency-structure-matrix)
7. [Lay a node set out in levels](#lay-a-node-set-out-in-levels)
8. [Order nodes yourself](#order-nodes-yourself)
9. [Show a tree with folded package chains](#show-a-tree-with-folded-package-chains)
10. [Compare a restructuring with the baseline](#compare-a-restructuring-with-the-baseline)
11. [Keep it fast and safe](#keep-it-fast-and-safe)
12. [Avoid common mistakes](#avoid-common-mistakes)
13. [Class index](#class-index)

---

## The idea in one minute

The model answers questions about **one pair** of nodes, such as "how strongly does this package
depend on that one?". The algorithms answer questions about a **whole set** of nodes at once:
which of them form cycles, in which order they layer, and what the full matrix of their mutual
dependencies looks like.

Every algorithm takes the same two inputs, and changes neither:

- a **node set**: a list of `INode`s, typically the children of one node, such as the packages
  of a module;
- a **hierarchy**: the tree those nodes live in.

Each node of the set stands for its whole **subtree**. A dependency counts from node `a` to
node `b` when its source lies in `a`'s subtree and its target in `b`'s. Because the hierarchy is
an input, the same code analyses the code as it is and any restructured fork of it.

The entry points are on three types:

| Type | What it gives you |
|------|-------------------|
| `DependencyAggregation` | the raw numbers: a weight matrix, an adjacency list, or a list of `AggregatedEdge`s |
| `GraphAlgorithms` | the analyses: cycles, a node sorter, the DSM (`IDependencyStructureMatrix`) and the levelization (`ILevelization`) |
| `ChainFolding` | the presentation of a tree in which chains of lone packages are shown as one node |

Results are indexed by **position in the node list** you pass in, or, for a DSM, by position in
the DSM's own order.

### Where Hierograph uses them

To see working code next to this guide, look at these consumers in the server:

| Class | Used by |
|-------|---------|
| `IDependencyStructureMatrix`, `DependencyAggregation`, `AggregatedEdge` | `PairwiseMatrices` and `PairwiseMatrix` (the `pairwise_dependencies` tool), `NodeSetController` (GraphQL) |
| `ILevelization`, `Tangle` | `LevelizedStructureTool` (the `levelized_structure` tool), `NodeSetController` (GraphQL) |
| `ChainFolding`, `DisplayChild` | `CompactTree`, `ListChildrenTool`, `ListDescendantsTool`, `StructureMapLinkTool`, `LevelizedStructureTool`, `NodeController` (GraphQL) |
| `INodeSorter`, `SortResult` | no consumer outside this module: the DSM uses the sorter internally |

---

## The running example

All examples use this module. Like Java code, its packages nest: `com` holds only `com.shop`,
which holds four packages with seven classes:

```
<root>
└── shop-app                         module
    └── com                          package
        └── com.shop                 package
            ├── com.shop.web         package:  OrderController
            ├── com.shop.service     package:  OrderService, PriceCalculator
            ├── com.shop.model       package:  Order, Money
            └── com.shop.util        package:  Strings
```

The classes have these dependencies. `USES` and `EXTENDS` are flags in the dependencies'
`attributesBitmap`:

| From | To | Weight | Flags |
|------|----|-------:|-------|
| `OrderController` | `OrderService` | 4 | `USES` |
| `OrderController` | `Order` | 1 | `USES` |
| `OrderService` | `Order` | 3 | `USES` |
| `OrderService` | `PriceCalculator` | 2 | `USES` |
| `OrderService` | `Strings` | 1 | `USES` |
| `PriceCalculator` | `Money` | 5 | `EXTENDS`, `USES` |
| `Order` | `PriceCalculator` | 1 | `USES` |
| `Money` | `Strings` | 2 | `USES` |

`Order → PriceCalculator` points from the model back into the service package, so the two
packages form a cycle.

In the examples, `m` is the `HierarchicalGraphModel`, `h` is its hierarchy, `packages` is
`h.childrenOf(comShop)` (`[web, service, model, util]`), and the package and class variables
are named after their last segment, such as `service` or `calculator`.

---

## Choose a node set

The node set decides the question you ask. Pick nodes that **don't overlap**: no node of the set
may be an ancestor of another. These are the typical choices:

| Question | Node set |
|----------|----------|
| How are the modules of the project layered? | `h.childrenOf(h.rootNode)` |
| How are the packages of a package layered? | `h.childrenOf(comShop)` |
| Are there cycles among the classes of a module? | `h.descendantsOf(module, "class")` |
| How do these few subtrees relate? | a hand-picked list of unrelated nodes |
| How are the packages *as a user sees them* layered? | the folded display children; see [Show a tree with folded package chains](#show-a-tree-with-folded-package-chains) |

If the set overlaps, every result is still defined but hard to read. A dependency inside the
inner node is charged to the row of both nodes, and to the column of the one that comes later in
the list. For `listOf(comShop, service)`, the matrix is `[[12, 7], [9, 2]]`: the first row
counts the service package's dependencies again.

---

## Get the coupling numbers of a node set

### Get the weight matrix

`computeAdjacencyMatrix` returns an `n × n` array. Cell `[i][j]` holds the summed weight of
all dependencies from subtree `i` to subtree `j`. The diagonal holds each subtree's internal
weight:

```kotlin
val matrix = DependencyAggregation.computeAdjacencyMatrix(packages, h)
```

For `[web, service, model, util]`, the result is:

| from \ to | `web` | `service` | `model` | `util` |
|-----------|------:|----------:|--------:|-------:|
| `web` | 0 | 4 | 1 | 0 |
| `service` | 0 | **2** | 8 | 1 |
| `model` | 0 | 1 | 0 | 2 |
| `util` | 0 | 0 | 0 | 0 |

The 2 on the diagonal is `OrderService → PriceCalculator`, internal to the service package.
For disjoint nodes, an off-diagonal cell equals
`h.getAggregatedDependency(packages[i], packages[j])?.aggregatedWeight ?: 0`, but the matrix
costs one pass over the dependencies instead of `n²` aggregations.

### Get only who depends on whom

`computeAdjacencyList` is the unweighted form. Entry `i` lists, ascending and without
duplicates, the indices that subtree `i` depends on. It includes `i` itself when the subtree has
internal dependencies:

```kotlin
DependencyAggregation.computeAdjacencyList(packages, h)
// [[1, 2], [1, 2, 3], [1, 3], []]
```

It accepts any `Collection<INode>` and indexes it in iteration order.

### Get the edges with their nature

A matrix cell holds only a weight. `computePairwiseAggregation` returns one `AggregatedEdge` per
non-empty off-diagonal cell, with two more facts about the coupling:

- `typePairCount`: how many distinct node pairs make up the edge. Weight 40 from one pair of
  classes is a different problem from weight 40 spread over 30 pairs.
- `attributesBitmap`: the bitwise OR of the dependencies' flags. It tells you, for example,
  whether any of them is an inheritance.

```kotlin
val edges = DependencyAggregation.computePairwiseAggregation(packages, h)
    .sortedWith(compareBy({ it.fromIndex }, { it.toIndex }))

val serviceToModel = edges.first { it.fromIndex == 1 && it.toIndex == 2 }
// AggregatedEdge(fromIndex=1, toIndex=2, weight=8, typePairCount=2, attributesBitmap=9)
serviceToModel.attributesBitmap and EXTENDS != 0   // true: PriceCalculator extends Money
```

The list has no defined order, so sort it when the order matters. The diagonal and cells with a
weight of 0 or less are left out. In Hierograph, `JavaEdgeAttributes` defines the flags.

---

## Find out whether a node set is layered

A node set is layered when it has no **cycles**: no group of nodes in which each one depends,
directly or indirectly, on every other. `detectCycles` returns the cycles, each as a list of its
nodes:

```kotlin
val cycles = GraphAlgorithms.detectCycles(packages, h)   // [[model, service]]
val isLayered = cycles.isEmpty()                         // false
```

A node with internal dependencies only, like `service`'s diagonal 2, is never a cycle on its own.

To get every **strongly connected component**, single nodes included, use
`detectStronglyConnectedComponents`. It returns them in reverse topological order: a component
comes before every component that depends on it.

```kotlin
GraphAlgorithms.detectStronglyConnectedComponents(packages, h)
// [[util], [model, service], [web]]
```

The level you look at matters. The packages `service` and `model` form a cycle, but the classes
don't: with `h.descendantsOf(comShop, "class")` as the node set, `detectCycles` returns an
empty list. The cycle comes from how the classes are grouped, so moving one class can remove it;
see [Compare a restructuring with the baseline](#compare-a-restructuring-with-the-baseline).

Use `detectCycles` when you only need the cycles. It's cheaper than a DSM, which also orders the
nodes.

---

## Build a dependency structure matrix

A DSM is the weight matrix over an **ordered** node set. The order puts **dependents first**, so
in a layered set every dependency lies above the diagonal, and each cycle forms a contiguous
block. A cell below the diagonal is an **upward dependency**: a dependency against the order,
which exists only inside a cycle.

```kotlin
val dsm = GraphAlgorithms.createDependencyStructureMatrix(packages, h)
```

`IDependencyStructureMatrix` has these members:

| Member | Example value |
|--------|---------------|
| `orderedNodes` | `[web, service, model, util]` |
| `getMatrix()` | `[[0, 4, 1, 0], [0, 2, 8, 1], [0, 1, 0, 2], [0, 0, 0, 0]]`, rows and columns in `orderedNodes` order |
| `getWeight(1, 2)` | `8`; `-1` for an index out of range |
| `cycles` | `[[service, model]]`, each in `orderedNodes` order, sorted by their first node |
| `upwardDependencies` | `[model → service (1)]`, as `IAggregatedDependency`s |
| `isCellInCycle(1, 2)` | `true`: `service` and `model` share a cycle; `false` for an index out of range |
| `isRowInCycle(1)` | `true`; `isRowInCycle(0)` is `false` |
| `isOrderExact` | `true`: no order puts less weight against the order |

Read the example: `web` depends on `service` and `model`, `service` and `model` depend on each
other, and everything depends on `util`. The heavier direction of the cycle, `service → model`
(8), points down; the lighter one, `model → service` (1), is the upward dependency. That
dependency is the cheapest one to cut.

### Print a DSM

The following code prints each row, and marks the rows that belong to a cycle:

```kotlin
val matrix = dsm.getMatrix()
dsm.orderedNodes.forEachIndexed { i, node ->
    val marker = if (dsm.isRowInCycle(i)) "*" else " "
    println("$marker ${NodeMetadata.getName(node).padEnd(8)} ${matrix[i].joinToString(" ")}")
}
```

The output is:

```
  web      0 4 1 0
* service  0 2 8 1
* model    0 1 0 2
  util     0 0 0 0
```

### Add the nature of each cell

To show more than a weight in each cell, compute the pairwise edges over the DSM's
`orderedNodes`. Their indices then match the DSM's rows and columns:

```kotlin
val cells = DependencyAggregation.computePairwiseAggregation(dsm.orderedNodes, h)
    .associateBy { it.fromIndex to it.toIndex }

cells[1 to 2]?.typePairCount   // 2: OrderService → Order and PriceCalculator → Money
```

### When the order is exact

For each cycle of at most 12 nodes, the DSM computes the order with the least possible upward
weight. For a larger cycle it uses a heuristic, and `isOrderExact` is `false`. The order is then
good but not proven optimal; say so when you present it.

---

## Lay a node set out in levels

A **levelization** arranges a node set in rows, the way a levelized structure map draws the
contents of a container: each node sits above everything it depends on, so ordinary
dependencies all point down. The nodes of a cycle, called a **tangle**, share a row.

```kotlin
val levels = GraphAlgorithms.levelize(packages, h)
```

`ILevelization` has these members:

| Member | Example value |
|--------|---------------|
| `levels` | `[[util], [service, model], [web]]`: bottom first |
| `levelOf(node)` | `levelOf(web)` is `2`, `levelOf(util)` is `0`; `-1` for a node that isn't in the set |
| `tangles` | `[Tangle(level = 1, members = [service, model], rows = [[model], [service]])]` |
| `feedbackDependencies` | `[model → service (1)]`, heaviest first |

`levels[0]` holds the nodes that depend on no other node of the set. A node is one row above the
highest row it depends on. A node's internal dependencies never lift it.

A `Tangle` describes one cycle:

- `level`: the row the whole tangle sits in.
- `members`: the members, dependents first, in the DSM's order.
- `rows`: the members in rows inside the tangle, bottom first. A member sits above the members
  it depends on, ignoring the feedback dependencies. Here, `service` sits above `model`.

The **feedback dependencies** point against a tangle's order. They're the cheapest set of
dependencies whose removal untangles all tangles, so they're your refactoring candidates. Here
there's one: `Order → PriceCalculator`, summarized as `model → service` with weight 1.

`levelize` builds a DSM of its own, so asking for both computes the DSM twice. The tangles are
that DSM's cycles, in the same order.

---

## Order nodes yourself

The DSM orders whole node sets for you. To order a single group of nodes with the same heuristic,
create the sorter and pass the nodes:

```kotlin
val sorter: INodeSorter = GraphAlgorithms.createFasNodeSorter()
val result: SortResult = sorter.sort(listOf(model, service), h)
```

`SortResult` is a data class with three properties:

| Property | Example value |
|----------|---------------|
| `orderedNodes` | `[model, service]` |
| `upwardDependencies` | `[model → service (1)]` |
| `isExact` | `true`: the group has at most 12 nodes |

Note the direction: the sorter's `orderedNodes` runs **from depended-on to depending**, the
reverse of a DSM. `service` depends on `model` more heavily, so `model` comes first. The DSM
reverses the sorter's order to put dependents first. `upwardDependencies` is relative to that
dependents-first order.

The sorter is meant for a single strongly connected component. For a whole node set, prefer the
DSM: it orders the components topologically and sorts each one.

---

## Show a tree with folded package chains

Java packages often nest in chains of lone wrappers: `com` holds nothing but `com.shop`.
Showing every step wastes space, so a tree view shows such a chain as its last node.
`ChainFolding` computes that presentation for any hierarchy, without changing it:

```kotlin
val folding = ChainFolding(h) { it.kind == "package" }
```

The lambda says which nodes may form a chain. A node is **skipped** when it may, has exactly one
child, and that child may too. Here `com` is skipped, and `com.shop` isn't, because it has four
children.

### Build the displayed tree

`displayChildrenOf` returns the children of a node as they're shown. Each `DisplayChild` holds
the shown `node` and the `skipped` nodes it stands for, outermost first:

```kotlin
folding.displayChildrenOf(app)       // [DisplayChild(node = com.shop, skipped = [com])]
folding.displayChildrenOf(comShop)   // web, service, model and util, each with skipped = []
```

To label the shown node like `com.shop`, use its qualified name, or join the skipped nodes'
names with its own.

### Map between real and displayed nodes

A search hit or a link can name a skipped node. These methods map between the hierarchy and
what the user sees:

| Call | Example | Returns |
|------|---------|---------|
| `isSkipped(node)` | `isSkipped(com)` is `true` | whether the node is hidden in a chain |
| `chainFrom(node)` | `chainFrom(com)` is `DisplayChild(com.shop, [com])` | the chain that starts at the node |
| `displayNodeOf(node)` | `displayNodeOf(com)` is `com.shop` | where the node is shown: itself, or its chain's end |
| `skippedAbove(node)` | `skippedAbove(comShop)` is `[com]` | the skipped nodes a shown node stands for |
| `displayParentOf(node)` | `displayParentOf(comShop)` is `shop-app` | the nearest ancestor that's shown |
| `displayPredecessorsOf(node)` | `displayPredecessorsOf(money)` is `[model, com.shop, shop-app, <root>]` | the shown ancestors, parent first |

Folding changes no dependency, so you can pass the shown nodes to every other algorithm. To
levelize what the user sees, use the display children:

```kotlin
val shown = folding.displayChildrenOf(app).map { it.node }
GraphAlgorithms.levelize(shown, h)
```

A skipped node stays a real node of the hierarchy: you can still look it up, name it, and pass
it to any algorithm.

---

## Compare a restructuring with the baseline

The algorithms read the hierarchy you pass, so you analyse a proposed restructuring by passing a
restructured fork. The following example moves `PriceCalculator` into the model package to see
whether that removes the cycle:

```kotlin
val proposal = m.fork()
proposal.hierarchy.move(calculator, model)

GraphAlgorithms.detectCycles(packages, h)                    // [[model, service]]: unchanged
GraphAlgorithms.detectCycles(packages, proposal.hierarchy)   // []: the cycle is gone
GraphAlgorithms.levelize(packages, proposal.hierarchy).levels
// [[util], [model], [service], [web]]
```

In the fork, the DSM's matrix over `[web, service, model, util]` is
`[[0, 4, 1, 0], [0, 0, 5, 1], [0, 0, 6, 2], [0, 0, 0, 0]]`: everything lies on or above the
diagonal. The package set is the same list in both hierarchies; only the tree differs. For
packages that exist only in the proposal, such as a new module's, use the fork's local nodes;
see the model usage guide.

---

## Keep it fast and safe

- **Cache what you reuse.** Every call computes its result afresh. Only a DSM caches anything,
  its own weight matrix. If you need the same analysis twice, keep the result.
- **Keep node sets DSM-sized.** Cycle detection and levelization recurse, so their depth grows
  with the node set and the number of levels. They're meant for the children of a node or a
  module's types, not for every type of a codebase at once.
- **Expect a heuristic order for big cycles.** Cycles of more than 12 nodes get a heuristic
  order; check `isOrderExact` or `isExact`.
- **Run on several threads.** The algorithms keep no shared state and never modify the
  hierarchy. They only read it, and the hierarchy's reads are thread-safe. Don't restructure a
  hierarchy while an algorithm reads it.
- **Treat returned arrays as read-only.** `getMatrix()` returns the DSM's own array; changing it
  changes what `getWeight` returns.

---

## Avoid common mistakes

### Pass overlapping nodes

A node set that contains a node and one of its ancestors counts dependencies twice. Pass
siblings, or other unrelated nodes. See [Choose a node set](#choose-a-node-set).

### Mix up the two orders

The DSM's `orderedNodes` lists dependents first; a `SortResult`'s `orderedNodes` lists them last.
See [Order nodes yourself](#order-nodes-yourself).

### Index pairwise edges by the wrong list

`AggregatedEdge.fromIndex` and `toIndex` are positions in the list you passed to
`computePairwiseAggregation`. To match them with a DSM's rows, pass `dsm.orderedNodes`, not the
original node list.

### Read the diagonal as a cycle

The diagonal holds a node's internal weight. A node is in a cycle only when it shares a
component with another node; use `isRowInCycle` or `cycles`.

### Assume the pairwise edges are sorted

`computePairwiseAggregation` returns its edges in no defined order. Sort them before you
display or compare them.

---

## Class index

The following table lists each public class of the package with the sections that use it:

| Class | What it is | Covered in |
|-------|------------|------------|
| `DependencyAggregation` | the weight matrix, adjacency list and pairwise edges of a node set | [Get the coupling numbers](#get-the-coupling-numbers-of-a-node-set) |
| `AggregatedEdge` | one off-diagonal cell with its weight, type-pair count and flags | [Get the edges with their nature](#get-the-edges-with-their-nature), [Add the nature of each cell](#add-the-nature-of-each-cell) |
| `GraphAlgorithms` | cycles, components, the sorter, the DSM and the levelization | [Find out whether a node set is layered](#find-out-whether-a-node-set-is-layered) to [Order nodes yourself](#order-nodes-yourself) |
| `IDependencyStructureMatrix` | an ordered weight matrix with its cycles and upward dependencies | [Build a dependency structure matrix](#build-a-dependency-structure-matrix) |
| `ILevelization` | a node set in rows by level, with tangles and feedback dependencies | [Lay a node set out in levels](#lay-a-node-set-out-in-levels) |
| `Tangle` | one cycle of a levelization: its level, members and inner rows | [Lay a node set out in levels](#lay-a-node-set-out-in-levels) |
| `INodeSorter` | orders a group of nodes with the least weight against the order | [Order nodes yourself](#order-nodes-yourself) |
| `SortResult` | the order, upward dependencies and exactness of a sort | [Order nodes yourself](#order-nodes-yourself) |
| `ChainFolding` | the presentation of a tree with lone-wrapper chains folded | [Show a tree with folded package chains](#show-a-tree-with-folded-package-chains) |
| `DisplayChild` | one shown child, with the skipped nodes it stands for | [Build the displayed tree](#build-the-displayed-tree) |
