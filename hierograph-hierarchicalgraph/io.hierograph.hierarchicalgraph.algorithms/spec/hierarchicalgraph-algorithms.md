# Hierograph Hierarchical Graph Algorithms — Specification

`io.hierograph.hierarchicalgraph.algorithms` is Hierograph's **structure analysis
toolkit**. Given a set of nodes of a hierarchical graph and the hierarchy they live
in, it computes how those nodes depend on one another: weighted adjacency between
their subtrees, the cycles among them, and an ordering that makes the layering
visible. Its central product is the **dependency structure matrix** (DSM) behind
Hierograph's matrix views and pairwise dependency analysis.

This document explains why the algorithms exist, what each one computes, how they
behave, and how to work with them.

---

## Contents

1. [Purpose](#1-purpose)
2. [Where it sits](#2-where-it-sits)
3. [Concepts](#3-concepts)
4. [Adjacency](#4-adjacency)
5. [Strongly connected components](#5-strongly-connected-components)
6. [Ordering](#6-ordering)
7. [The dependency structure matrix](#7-the-dependency-structure-matrix)
8. [Chain folding](#8-chain-folding)
9. [Example](#9-example)
10. [Limits](#10-limits)
11. [API reference](#11-api-reference)
12. [Working with the algorithms](#12-working-with-the-algorithms)
13. [Guarantees](#13-guarantees)
14. [Boundaries](#14-boundaries)

---

## 1. Purpose

The [hierarchical graph model](../../io.hierograph.hierarchicalgraph.model/spec/hierarchicalgraph-model.md)
answers questions about **one pair** of nodes: what does this subtree depend on, and
how strongly does it depend on that one. Architectural analysis asks about a **whole
set** of nodes at once. Which of these modules form cycles? In which order do they
layer? What does the full matrix of their mutual dependencies look like? Answering
such questions pair by pair costs `n²` aggregations and still leaves the cycle and
ordering problems unsolved. This module answers them for the set as a whole.

Its design goals:

**Structure-aware.** Every algorithm takes the hierarchy explicitly. A node stands
for its whole subtree, and the dependencies between two nodes are those between
their subtrees *in that hierarchy*. The same node set gives different results under
a different arrangement. This is exactly what makes a forked scenario hierarchy
analysable with the same code.

**One pass, not `n²`.** Adjacency is computed by walking each selected subtree's
accumulated outgoing dependencies once and sorting each dependency into its cell.
The cost is proportional to the dependencies involved, not to the number of node
pairs.

**Cycles and layers together.** The DSM groups each cycle into a contiguous block,
orders the blocks so that dependencies point one way, and names the dependencies
that point the other way. One object answers "is it layered", "where are the
cycles" and "what would have to be cut".

**Deterministic.** For the same node list and the same model, every result has the
same content in the same order. Two views of the same matrix never disagree.

---

## 2. Where it sits

```
         ┌─────────────────────────────────────────────┐
         │  HierarchicalGraphModel: graph + hierarchy  │
         └──────────────────────┬──────────────────────┘
                                │ accumulatedOutgoing, traverse,
                                │ getAggregatedDependency
                                ▼
 ┌─────────────────────────────────────────────────────────────┐
 │  DependencyAggregation                                      │
 │  adjacency matrix · adjacency list · pairwise aggregation   │
 │  GraphAlgorithms                                            │
 │  SCCs / cycles (Tarjan) · ordering (FastFAS) · DSM · levels │
 └──────────────┬───────────────────────────────┬──────────────┘
                ▼                               ▼
     pairwise_dependencies tool        GraphQL NodeSet
     (DSM order + pairwise edges)      (orderedAdjacencyMatrix)
```

The module depends only on the hierarchical graph model. It reads the hierarchy
through its public API (accumulated outgoing dependencies, subtree traversal,
aggregated dependencies) and never modifies it.

**Consumers** are the server's analysis surfaces. The `pairwise_dependencies` MCP
tool builds a DSM for a node set and lists its edges with pairwise aggregation, in
DSM order. The GraphQL `NodeSet` type serves the DSM's ordered nodes and weight
matrix.

---

## 3. Concepts

### 3.1 Node sets and subtrees

Every algorithm takes a **node set**, a list of `INode`s, together with a
`IHierarchy`. Each node in the set stands for its **subtree** in that hierarchy: the
node itself and all its descendants. A dependency counts between two nodes of the
set when its source lies in the first node's subtree and its target in the second
one's.

Results are indexed by **position in the node list**: index `i` is the `i`-th node
passed in, or, for a DSM, the `i`-th node of its ordering.

Node sets are meant to be **disjoint**: no node of the set is an ancestor of
another. Typical sets are the children of one node (the modules of a project, the
packages of a module) or a hand-picked set of unrelated subtrees. Section 4.4
describes what happens when subtrees overlap.

### 3.2 Bucketing

The adjacency computations share one mechanism. First, a **bucket map** assigns
every node in every selected subtree the index of its selected node, by traversing
each subtree once. Then, for each selected node `i`, every dependency in the
hierarchy's `accumulatedOutgoing` of node `i` is charged to the cell `(i, j)`, where
`j` is the bucket of the dependency's target. Dependencies whose target lies outside
every selected subtree are ignored.

### 3.3 Reading a DSM

A DSM is a square matrix over an ordered node list. Cell `(i, j)` holds the weight
with which row node `i` depends on column node `j`. The diagonal holds each
subtree's internal weight: dependencies between nodes of the same subtree.

The ordering puts **dependents before their dependencies**. In a layered set, every
non-zero off-diagonal cell lies **above the diagonal**: each node depends only on
nodes further down the list. A cell below the diagonal is a dependency pointing back
up the list. The DSM calls these **upward dependencies**. In an acyclic set the
ordering avoids them entirely. In a set with cycles they are unavoidable, and they
are the dependencies whose removal would break the cycles.

### 3.4 Cycles

A **cycle** is a strongly connected component with more than one node: a group of
nodes in which every node depends, directly or indirectly, on every other.
Single-node components are not cycles, even when the node's subtree has internal
dependencies (a non-zero diagonal cell).

---

## 4. Adjacency

### 4.1 Adjacency matrix

```kotlin
fun computeAdjacencyMatrix(nodes: List<INode>, hierarchy: IHierarchy): Array<IntArray>
```

An `n × n` matrix: `matrix[i][j]` is the summed `weight` of all core dependencies
from subtree `i` to subtree `j`, and `0` where there are none. The diagonal holds
each subtree's internal weight.

For disjoint subtrees, `matrix[i][j]` equals
`hierarchy.getAggregatedDependency(nodes[i], nodes[j])?.aggregatedWeight ?: 0` for
`i ≠ j`.

```kotlin
fun computeAdjacencyMatrix(
    nodes: List<INode>,
    hierarchy: IHierarchy,
    weight: (ICoreDependency) -> Int,
): Array<IntArray>
```

The same matrix with each core dependency charged `weight(dependency)` instead of
its own `weight`: a matrix over part of each dependency's references, such as the
references of some kinds (the GraphQL `orderedAdjacencyMatrix(kinds:)`). A
dependency charged `0` adds nothing. The one-pass bucketing is unchanged.

### 4.2 Adjacency list

```kotlin
fun computeAdjacencyList(nodes: Collection<INode>, hierarchy: IHierarchy): Array<IntArray>
```

The unweighted form of the matrix: `result[i]` lists, in ascending order and without
duplicates, every index `j` that subtree `i` depends on. `i` itself appears in
`result[i]` when the subtree has internal dependencies. The collection is indexed in
its iteration order.

The adjacency list is the input to cycle detection (§5).

### 4.3 Pairwise aggregation

```kotlin
fun computePairwiseAggregation(nodes: List<INode>, hierarchy: IHierarchy): List<AggregatedEdge>

data class AggregatedEdge(
    val fromIndex: Int,        // depending node, an index into nodes
    val toIndex: Int,          // depended-on node, an index into nodes
    val weight: Int,           // summed weight of the contributing dependencies
    val typePairCount: Int,    // distinct (from, to) node pairs among them
    val attributesBitmap: Int, // bitwise OR of their attribute bitmaps
)
```

One `AggregatedEdge` per non-empty **off-diagonal** cell, computed in the same single
pass as the matrix. It carries what a matrix cell can't hold:

| Field | Meaning | Why it exists |
|-------|---------|---------------|
| `weight` | the cell's weight, as in the matrix | strength of the coupling |
| `typePairCount` | the number of distinct `(from.identifier, to.identifier)` pairs among the cell's dependencies | breadth of the coupling. In models built from a GraphStore, core dependencies connect types, so this counts how many type-to-type relations make up the edge. Weight 40 from one pair is a different problem from weight 40 spread over 30 pairs. |
| `attributesBitmap` | the union of the dependencies' `attributesBitmap`s | the *nature* of the coupling. In GraphStore models, this tells whether any of the dependencies is an *extends*, *implements*, *annotated by* or *other use*. |

The diagonal is omitted, as is any cell whose summed weight is `0` or less. The list
has no defined order; sort it if an order matters. Pass the DSM's `orderedNodes` as
`nodes` to get edges indexed in DSM order.

### 4.4 Overlapping subtrees

When one selected node is an ancestor of another, the results are well-defined but
rarely meaningful:

- **Rows count twice.** A dependency inside the inner subtree is in the accumulated
  outgoing dependencies of both selected nodes, so it is charged to both rows.
- **Columns count once.** A node in both subtrees is bucketed to whichever of the
  two selected nodes comes **later** in the list.

Select disjoint subtrees to get a matrix in which every dependency appears once.

---

## 5. Strongly connected components

```kotlin
fun detectStronglyConnectedComponents(nodes: Collection<INode>, hierarchy: IHierarchy): List<List<INode>>
fun detectCycles(nodes: Collection<INode>, hierarchy: IHierarchy): List<List<INode>>
```

`detectStronglyConnectedComponents` partitions the node set into its strongly
connected components, single nodes included. `detectCycles` returns only the
components with more than one node (§3.4).

Both run **Tarjan's algorithm** over the adjacency list (§4.2):

1. Compute the adjacency list of the node set.
2. Depth-first search from each unvisited node, in input order, assigning each node
   a discovery index and a low-link value, and keeping visited nodes on a stack.
3. When a node's low-link equals its own index, pop the stack down to that node.
   The popped nodes form one component.

Components are returned in the order Tarjan completes them, which is **reverse
topological**: a component comes before every component that depends on it. Within
a component, nodes are in stack-pop order.

The cost is `O(V + E)` over the node set and its adjacency. The search is recursive,
so its depth can reach the size of the node set. It is meant for node sets of
DSM size, not for running over every type of a codebase at once.

---

## 6. Ordering

### 6.1 FastFAS

`FastFAS` orders the rows of a weighted adjacency matrix with the greedy
feedback-arc-set heuristic of Eades, Lin and Smyth (*A fast and effective heuristic
for the feedback arc set problem*, 1993). It builds two sequences, `s1` from the
front and `s2` from the back, by repeatedly removing one vertex:

1. **A sink** (no outgoing edges to remaining vertices): prepend it to `s2`.
2. Otherwise **a source** (no incoming edges from remaining vertices): append it to
   `s1`.
3. Otherwise the vertex with the largest **weighted out-degree minus weighted
   in-degree**: append it to `s1`, and record each of its incoming edges from a
   remaining vertex as a **skipped edge**.

The result is `s1` followed by `s2`. Ties go to the lowest index in every step. The
diagonal is ignored. Sinks and sources are recognised by the presence of edges,
while step 3 uses weights, so that the heaviest dependencies are the least likely
to be skipped. Degrees are computed once and updated as vertices are removed. The
cost is `O(n²)`, which is the size of the matrix itself.

In the result, dependencies point from earlier to later vertices, except for the
skipped edges, which point backwards.

### 6.2 Node sorter

```kotlin
interface INodeSorter {
    fun sort(nodes: List<INode>, hierarchy: IHierarchy): SortResult
}

data class SortResult(
    val orderedNodes: List<INode>,                      // a permutation of nodes
    val upwardDependencies: List<IAggregatedDependency>,  // edges pointing back in the final order
    val isExact: Boolean = false,                        // no order has less upward weight
)
```

`GraphAlgorithms.createFasNodeSorter()` returns the FastFAS-based sorter. `sort`:

1. computes the adjacency matrix of `nodes` (§4.1);
2. orders it with FastFAS;
3. **refines** the order with a bubble pass: walking from front to back, a vertex is
   moved forward past its predecessor as long as it depends on that predecessor more
   heavily than the predecessor depends on it;
4. for a component of at most `EXACT_LIMIT` (12) vertices, computes the **exact
   order**, the one with the least upward weight, and takes it when its upward weight
   is lower than the refined order's; such a result has `isExact = true`;
5. collects the **upward dependencies** from the refined order: every edge from a
   vertex to one placed before it, mapped to its aggregated dependency
   (`hierarchy.getAggregatedDependency`);
6. **reverses** the order.

The upward dependencies are derived from the refined order, not from FastFAS's
skipped edges. The bubble pass can swap two vertices and so reverse the direction of
the edges between them, which would leave the skipped edges stale. The cost is
`O(k²)` for a component of `k` nodes, the same as FastFAS.

The exact order is a dynamic program over subsets: placing a vertex `v` after the set
`S` of vertices placed before it costs the weight of `v`'s edges into `S`, and the
cheapest order of each subset is built from the cheapest orders of its subsets with one
vertex fewer. It costs `O(2^k · k²)` for `k` vertices, a few milliseconds at the limit.
It replaces the heuristic order only when it is strictly cheaper, so an order that is
already optimal does not change. Ties go to the lowest vertex, so the result is
deterministic.

The reversal makes the sorter's order run from depended-on to depending. The DSM
reverses it once more (§7.1), so that in the DSM, dependents come first.

---

## 7. The dependency structure matrix

```kotlin
fun createDependencyStructureMatrix(nodes: Collection<INode>, hierarchy: IHierarchy): IDependencyStructureMatrix
```

### 7.1 Construction

1. **Components.** Detect the strongly connected components of the node set (§5).
2. **Sort each component** with the node sorter (§6.2), single-node components
   included, and collect every component's upward dependencies.
3. **Assemble.** Build a list, first of the **sinks**, then of all other components
   in Tarjan order, each in its sorted order. A sink is a single-node component whose
   row in the node set's adjacency list (§4.2) is empty or contains only the node
   itself: it depends on no other node of the set. The adjacency list aggregates each
   node's subtree, so the rule holds for container nodes (modules, packages), which
   usually have no core dependencies of their own.
4. **Reverse** the list. This is `orderedNodes`.
5. **Cycles** are the sorted components with more than one node, each listed in the
   order of `orderedNodes`, and sorted by their first node.
6. **Exactness.** The order is exact when every cycle's sort result is.

Tarjan returns components in reverse topological order, so the reversal in step 4
puts dependents before their dependencies. Moving the sinks to the end keeps the
order topological, since nothing in the set is below a sink. Every cell below the
diagonal therefore lies inside a cycle block, and these cells are exactly the
`upwardDependencies`. The weight matrix is computed lazily, on
first access, over `orderedNodes`.

### 7.2 Members

| Member | Description |
|--------|-------------|
| `orderedNodes` | The node set in DSM order: a permutation of the input. Each cycle forms a contiguous block. |
| `cycles` | The cycles (§3.4). Each lists its nodes in the order of `orderedNodes`; the cycles are sorted by their first node. |
| `isOrderExact` | Whether no order of the node set has less weight in `upwardDependencies`: every cycle has at most `EXACT_LIMIT` nodes. `true` for an acyclic set. |
| `upwardDependencies` | The dependencies that point back up the list: one aggregated dependency for each non-zero cell below the diagonal. All of them lie inside cycles. Empty for an acyclic set. |
| `getMatrix()` | The `n × n` weight matrix over `orderedNodes` (§4.1), diagonal included. The DSM's own array: read it, don't modify it. |
| `getWeight(i, j)` | `getMatrix()[i][j]`, or `-1` when either index is out of range. |
| `isCellInCycle(i, j)` | Whether `orderedNodes[i]` and `orderedNodes[j]` belong to the same cycle. `false` when either index is out of range. |
| `isRowInCycle(i)` | Whether `orderedNodes[i]` belongs to a cycle; the same as `isCellInCycle(i, i)`. |

### 7.3 Levelization

```kotlin
fun levelize(nodes: Collection<INode>, hierarchy: IHierarchy): ILevelization
```

The node set in rows by level, as a levelized structure map draws the children of a
container: a node sits above everything it depends on, so every ordinary dependency
points down, and the nodes of a cycle (a **tangle**) share a row. Built on the DSM of
the set:

1. **Tangles** are the DSM's cycles, with their members in DSM order (dependents
   first, the heaviest dependencies pointing down, §6.2).
2. **Levels.** Condense every tangle to one node. A node's level is the length of the
   longest chain of dependencies beneath it on the condensed graph: `0` for a node
   that depends on no other node of the set. The members of a tangle get its level.
3. **Feedback dependencies** are the dependencies inside a tangle from a member to an
   earlier one: the DSM's `upwardDependencies` (§7.2), as aggregated dependencies,
   sorted heaviest first (ties in DSM order of source, then target). They are the
   cheapest set whose removal untangles the tangles, so they are the refactoring
   candidates.
4. **Rows inside a tangle.** Ignoring the feedback dependencies, a member's row inside
   its tangle is the longest chain beneath it of dependencies on later members.

| Member | Description |
|--------|-------------|
| `levels` | The rows, bottom first: `levels[0]` holds the nodes that depend on no other node of the set. Each row lists its nodes in DSM order; the order carries no other meaning. |
| `tangles` | One `Tangle(level, members, rows)` per cycle, sorted by the first member's DSM position. `members` dependents first; `rows` bottom first. |
| `feedbackDependencies` | The aggregated dependencies against a tangle's order, heaviest first. Empty for an acyclic set. |
| `levelOf(node)` | The row `node` sits in; `-1` for a node not in the set. |

Dependencies inside a node's own subtree (the DSM's diagonal) never lift it. The
condensed graph is walked recursively, like the component search (§5), so the depth
grows with the number of levels.

---

## 8. Chain folding

```kotlin
class ChainFolding(hierarchy: IHierarchy, foldable: (INode) -> Boolean)
```

A presentation of a hierarchy for every tree a user or an agent reads: a chain of
lone wrappers is shown as its last node. In a Java module, a package that holds
nothing but one package, and so on down, is shown as the chain's end, named in full
(`io` › `hierograph` › `server` is shown as `io.hierograph.server`).

**Presentation, not fact.** A package whose only content is one subpackage has
exactly the aggregated dependencies of that subpackage, so folding changes no
dependency, no aggregation and no analysis result. It is therefore computed on
demand over whatever hierarchy is given (a view's, a scenario's fork) and stored
nowhere; the skipped nodes stay real nodes that can be looked up, named and passed
to every other algorithm. Only transformations that change results (moves, virtual
packages, excluded nodes) belong in a `IHierarchy`.

**The rule.** `foldable` says which nodes may form a chain (the server passes "is a
package"). A node is **skipped** when it is foldable, has exactly one child, and that
child is foldable too. A node's **display children** are its children with each
chain replaced by its end: starting at a child, follow the only child while the
current node is skipped. So:

- a chain ends at the first node with no children, more than one child, or a child
  that isn't foldable (a package with types is never skipped, even with exactly one
  subpackage);
- a chain never crosses a node that isn't foldable: no module, view group or
  External Types container;
- folding applies at every level, not only below a module: the display children of a
  chain's end are folded in turn.

| Method | Returns |
|--------|---------|
| `displayChildrenOf(node)` | the display children: one `DisplayChild(node, skipped)` per child, in hierarchy order; `skipped` are the skipped nodes it stands for, outermost first |
| `chainFrom(start)` | the chain starting at `start`: its end and the skipped nodes |
| `isSkipped(node)` | whether `node` is skipped |
| `skippedAbove(node)` | the skipped nodes `node` stands for, outermost first; empty if it isn't folded, and for a skipped node |
| `displayNodeOf(node)` | where `node` is shown: itself, or for a skipped node its chain's end (to reveal a search hit or a link) |
| `displayParentOf(node)` | the nearest ancestor that isn't skipped |
| `displayPredecessorsOf(node)` | the predecessors without the skipped ones, parent first |

**Levelizing display children.** Folding changes no weight, so the levelization of a
container's display children (§7.3) is that of the chain ends: its tangles and
feedback dependencies name the chain ends directly.

---

## 9. Example

Four types of a billing application, each a node of the set. `Invoice` and `Ledger`
depend on each other:

| From | To | Weight | Attributes |
|------|----|-------:|------------|
| `Invoice` | `Money` | 3 | other use |
| `Invoice` | `Ledger` | 1 | other use |
| `Ledger` | `Invoice` | 2 | other use |
| `Ledger` | `Money` | 1 | extends |
| `Report` | `Ledger` | 1 | other use |
| `Report` | `Money` | 1 | other use |

Passing the nodes in the order `Money, Invoice, Ledger, Report`:

**Components** (§5): `[Money]`, `[Ledger, Invoice]`, `[Report]`. `Money` depends on
nothing and completes first, and `Report`, which depends on the cycle, completes
last.

**DSM** (§7):

```
                 Report  Ledger  Invoice  Money
   0  Report        ·       1       ·       1
   1  Ledger        ·       ·       2       1      ┐ cycle
   2  Invoice       ·       1       ·       3      ┘
   3  Money         ·       ·       ·       ·
```

- `orderedNodes` is `Report, Ledger, Invoice, Money`. Every cell lies above the
  diagonal, except `Invoice → Ledger`.
- `cycles` is `[[Invoice, Ledger]]`, the reverse of their order in the DSM.
- `upwardDependencies` is the single aggregated dependency `Invoice → Ledger`, weight
  `1`. The ordering keeps the heavier direction, `Ledger → Invoice` (weight 2),
  pointing down. Cutting the lighter one would break the cycle.
- `isRowInCycle` is `true` for rows 1 and 2, and `getWeight(9, 9)` is `-1`.

**Pairwise aggregation** (§4.3) over `orderedNodes` gives six edges. One of them
reads:

```kotlin
AggregatedEdge(fromIndex = 1, toIndex = 3, weight = 1, typePairCount = 1, attributesBitmap = 1)
```

`Ledger → Money`, weight 1, from one node pair, and bit 0 set: an *extends*.

---

## 10. Limits

**Overlapping subtrees** double-count rows (§4.4).

**Recursion depth** of the component search grows with the node set (§5).

**Pairwise edges are unordered** (§4.3).

---

## 11. API reference

The entry points are on two objects. `DependencyAggregation` computes the aggregated
dependencies among a node set; `GraphAlgorithms` runs the structural analyses and creates
the DSM, the levelization and the sorter. Both only delegate: the classes in the `internal`
package (`DependencyAggregator`, `Tarjan`, `FastFAS`, `FastFasSorter`,
`DependencyStructureMatrixImpl`, `LevelizationImpl`) implement them, are not meant to be
used directly, and never refer back to the two objects. The types the entry points take and
return (`IDependencyStructureMatrix`, `ILevelization`, `INodeSorter`, `AggregatedEdge`,
`ChainFolding` and their result types) live in the `api` package, which refers to neither the
two objects nor `internal`.

**`DependencyAggregation`**

| Method | Returns | Section |
|--------|---------|---------|
| `computeAdjacencyMatrix(nodes, hierarchy)` | `Array<IntArray>`: summed weights, diagonal included | §4.1 |
| `computeAdjacencyList(nodes, hierarchy)` | `Array<IntArray>`: ascending neighbour indices | §4.2 |
| `computePairwiseAggregation(nodes, hierarchy)` | `List<AggregatedEdge>`: non-empty off-diagonal cells | §4.3 |

**`GraphAlgorithms`**

| Method | Returns | Section |
|--------|---------|---------|
| `detectStronglyConnectedComponents(nodes, hierarchy)` | `List<List<INode>>`: all components | §5 |
| `detectCycles(nodes, hierarchy)` | `List<List<INode>>`: components with more than one node | §5 |
| `createFasNodeSorter()` | `INodeSorter` | §6.2 |
| `createDependencyStructureMatrix(nodes, hierarchy)` | `IDependencyStructureMatrix` | §7 |
| `levelize(nodes, hierarchy)` | `ILevelization`: levels, tangles, feedback dependencies | §7.3 |

`ChainFolding(hierarchy, foldable)` (§8) is a class of its own: it carries the hierarchy
and the rule for a series of questions about one tree.

Every call computes its result afresh. Only the DSM caches anything, and only its
own weight matrix.

---

## 12. Working with the algorithms

### 12.1 The DSM of a module's packages

```kotlin
val packages = model.hierarchy.childrenOf(module)
val dsm = GraphAlgorithms.createDependencyStructureMatrix(packages, model.hierarchy)

val matrix = dsm.getMatrix()
dsm.orderedNodes.forEachIndexed { i, node ->
    val marker = if (dsm.isRowInCycle(i)) "*" else " "
    println("$marker ${node.identifier}  ${matrix[i].joinToString(" ")}")
}
```

### 12.2 Cycles only

```kotlin
val cycles = GraphAlgorithms.detectCycles(packages, model.hierarchy)
val isLayered = cycles.isEmpty()
```

`detectCycles` is cheaper than building a DSM when the order isn't needed.

### 12.3 DSM edges with their nature

```kotlin
val dsm = GraphAlgorithms.createDependencyStructureMatrix(nodes, hierarchy)
val edges = DependencyAggregation.computePairwiseAggregation(dsm.orderedNodes, hierarchy)
    .sortedWith(compareBy({ it.fromIndex }, { it.toIndex }))
```

Indexing the pairwise edges by `dsm.orderedNodes` makes their indices match the DSM's
rows and columns.

### 12.4 Evaluate a scenario

```kotlin
val scenario = model.fork()
scenario.hierarchy.move(ledgerType, accountingPackage)

val before = GraphAlgorithms.detectCycles(packages, model.hierarchy)
val after  = GraphAlgorithms.detectCycles(packagesInScenario, scenario.hierarchy)
```

The algorithms read the hierarchy they are given, so the same calls analyse the
baseline and the restructured fork side by side.

### 12.5 Concurrency

The algorithms keep no shared state and only read the hierarchy. Reads of a
hierarchy are thread-safe, also while its caches are still empty, so algorithms may
run concurrently on the same hierarchy. Restructuring a hierarchy while an algorithm
reads it is never safe (see the model specification, §11.4).

---

## 13. Guarantees

For a node set of distinct nodes:

1. **Permutation.** `orderedNodes` of a DSM and of a sort result contain every input
   node exactly once.
2. **Partition.** The strongly connected components contain every input node exactly
   once, and two nodes share a component exactly when each depends on the other,
   directly or through other nodes of the set.
3. **Contiguous cycles.** In a DSM, the nodes of each cycle are adjacent in
   `orderedNodes`.
4. **Consistent weights.** For disjoint subtrees, matrix cells, pairwise edge
   weights and aggregated dependency weights agree.
5. **Matrix and accessor agree.** `getWeight(i, j) == getMatrix()[i][j]` for every
   valid index pair.
6. **Upward dependencies are real.** Every upward dependency is a non-null aggregated
   dependency between two nodes of the same cycle.
7. **Determinism.** The same node list over the same model gives the same results,
   in the same order (apart from pairwise edges, §4.3).
8. **Read-only.** No algorithm modifies the hierarchy or the graph.
9. **Levels point down.** In a levelization, every dependency between two nodes of
   the set goes to a lower row, except those between members of one tangle; of
   those, only the feedback dependencies point against the tangle's order.

---

## 14. Boundaries

| Not in the algorithms | Where it lives |
|-----------------------|----------------|
| Accumulated and aggregated dependencies of a single pair | the hierarchy |
| Choosing the node set (children, scopes, filters) | the caller: MCP tools and GraphQL resolvers |
| Rendering, labelling, direction (incoming vs outgoing) | the consumers (the shape of a displayed tree, chain folding, is here: §8) |
| Interpreting attribute bits | whoever built the model (`JavaEdgeAttributes` for GraphStore models) |
| Restructuring and scenarios | the hierarchy's `fork`, `move` and local nodes |
| Caching results across calls | the caller; only a DSM caches its own matrix |

Keeping the algorithms to "a node set and a hierarchy in, an analysis out" is what
lets the same code analyse any level of the tree, and any scenario, without knowing
what the nodes are.
