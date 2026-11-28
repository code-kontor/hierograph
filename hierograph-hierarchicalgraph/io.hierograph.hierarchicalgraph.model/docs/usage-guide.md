# Working with the hierarchical graph model

This guide shows you how to use `io.hierograph.hierarchicalgraph.model` through the tasks you
typically have: build a model, find and describe nodes, navigate the tree, ask what something
depends on, measure coupling, and evaluate a restructuring before you touch the code.

It's written for Kotlin developers who produce a model (like the GraphStore bridge), analyse one
(like the algorithms module), or answer questions from one (like the MCP tools and the GraphQL
API). Every public class of the package is covered; [Class index](#class-index) lists where.

This guide doesn't cover:

- The exact semantics, invariants and caching rules. See the
  [model specification](../spec/hierarchicalgraph-model.md).
- Dependency structure matrices, cycle detection and orderings, which are built on this model.
  See the [algorithms specification](../../io.hierograph.hierarchicalgraph.algorithms/spec/hierarchicalgraph-algorithms.md).

## Contents

1. [The idea in one minute](#the-idea-in-one-minute)
2. [The running example](#the-running-example)
3. [Build a model from your data](#build-a-model-from-your-data)
4. [Find a node and read what it is](#find-a-node-and-read-what-it-is)
5. [Navigate the tree](#navigate-the-tree)
6. [Walk or collect a subtree](#walk-or-collect-a-subtree)
7. [Find out what a node depends on](#find-out-what-a-node-depends-on)
8. [Measure the coupling between two groups](#measure-the-coupling-between-two-groups)
9. [Evaluate a restructuring](#evaluate-a-restructuring)
10. [Leave nodes out of a view](#leave-nodes-out-of-a-view)
11. [Attach graph-wide data](#attach-graph-wide-data)
12. [Add your own vocabulary](#add-your-own-vocabulary)
13. [Share a model between threads](#share-a-model-between-threads)
14. [Avoid common mistakes](#avoid-common-mistakes)
15. [Class index](#class-index)

---

## The idea in one minute

The model separates **facts** from **structure**:

- The **core graph** (`HGGraph`) is a flat set of nodes (`HGNode`) and the direct, weighted
  dependencies between them (`HGCoreDependency`). A dependency from `OrderService` to `Order`
  exists however you group the two classes, so it's a fact.
- A **hierarchy** (`Hierarchy`) arranges those nodes in a tree: modules contain packages,
  packages contain classes. Everything that depends on the grouping, such as "what does this
  package depend on in total?", is computed by the hierarchy.

Because the structure is separate, several hierarchies can share one core graph. A *fork* of a
hierarchy copies two small maps and nothing else, so you can rearrange the fork, ask the same
questions as of the original, and compare the answers.

That separation explains the one rule that surprises people: **an `HGNode` has no parent and no
children**. You ask a hierarchy for them:

```kotlin
node.outgoingCoreDependencies          // a fact: on the node
hierarchy.childrenOf(node)             // structure: on the hierarchy
hierarchy.accumulatedOutgoing(node)    // derived from structure: on the hierarchy
```

The classes fall into these groups:

| Group | Classes |
|-------|---------|
| The model | `HGModel`, `HGGraph`, `Hierarchy`, `HGNode`, `HGCoreDependency`, `AggregatedDependency` |
| Building | `HGGraphFactory`, `HierarchyFactory` |
| Your data on nodes and edges | `INodeSource`, `IDependencySource`, `DefaultNodeSource`, `DefaultDependencySource`, `SyntheticNodeSource` |
| Helpers | `HierarchyScope`, `NodeMetadata`, `NodeHandle` |

---

## The running example

All examples use this small shop system. It has two modules, three packages and five classes:

```
<root>
├── shop-app                      module
│   ├── shop.web                  package
│   │   └── OrderController       class
│   └── shop.service              package
│       ├── OrderService          class
│       └── PriceCalculator       class
└── shop-domain                   module
    └── shop.model                package
        ├── Order                 class
        └── Money                 class
```

The classes have these dependencies:

| # | From | To | Weight |
|--:|------|----|-------:|
| 1 | `OrderController` | `OrderService` | 4 |
| 2 | `OrderController` | `Order` | 1 |
| 3 | `OrderService` | `Order` | 3 |
| 4 | `OrderService` | `PriceCalculator` | 2 |
| 5 | `PriceCalculator` | `Money` | 5 |
| 6 | `Order` | `Money` | 2 |
| 7 | `Order` | `PriceCalculator` | 1 |

Dependency 7 points from the domain back into the application, so the two modules form a cycle.
[Evaluate a restructuring](#evaluate-a-restructuring) shows how to find out whether moving
`PriceCalculator` would break it.

The variables `root`, `app`, `domain`, `web`, `service`, `model`, `controller`, `orderService`,
`calculator`, `order` and `money` stand for these nodes in all examples, and `d1` to `d7` for
the dependencies.

---

## Build a model from your data

You build a model once, in this order: **graph, nodes, tree, dependencies**. Finish all of it
before the first query, because the hierarchy caches what it computes. In Hierograph,
`GraphStoreToHGModel` in `io.hierograph.server.mapping` does this from the GraphStore.

### Choose the node identifiers

Every node has an `identifier`, and it must be unique in the graph. The graph indexes nodes by
it, and hierarchies store identifiers, not node objects. The model accepts any value with a
sound `equals` and `hashCode`: a string, a number or a data class.

Hierograph derives identifiers with `NodeHandle`. A handle is a pure function of a stable key,
so the same node gets the same identifier across rescans and restarts. It fits into 53 bits,
which is the largest integer a JSON or JavaScript number holds exactly:

```kotlin
val handle: Long = NodeHandle.of("shop.model.Order")   // same value on every run and machine
```

Two different keys can, very rarely, produce the same handle. When you assign handles to a whole
node set, check each one with `assertNoCollision`. It throws `IllegalStateException` when a
different key already produced the same handle:

```kotlin
val seen = HashMap<Long, String>()
fun handle(key: String): Long = NodeHandle.of(key).also { NodeHandle.assertNoCollision(key, it, seen) }
```

### Write a node source

Each node is backed by a **node source** (`INodeSource`): your object that supplies the node's
identifier and display data. You get the source back from the node later, so it's where your
domain data lives. Implement the interface, and override what you can supply:

```kotlin
class CodeNodeSource(
    val key: String,
    override val name: String,
    override val qualifiedName: String,
    override val labels: List<String> = emptyList(),
) : INodeSource {
    override val identifier: Any = NodeHandle.of(key)
    override var node: HGNode? = null   // the factory sets this
}
```

`name`, `qualifiedName` and `labels` are optional: they default to `""`, `""` and an empty list.
The `node` property is the link back from your object to its node. Leave it `null`; the factory
sets it.

You don't always need your own class. The package has three ready-made sources:

| Source | Use it for |
|--------|------------|
| `DefaultNodeSource(identifier, properties)` | a node that needs only an identity, and maybe a few string properties. Hierograph uses it for the synthetic root. It has no name. |
| `SyntheticNodeSource(identifier, name, qualifiedName = name)` | a node that exists only for the analysis, such as a module in a proposal. See [Evaluate a restructuring](#evaluate-a-restructuring). |
| `DefaultDependencySource(identifier, properties)` | a dependency's source when you have nothing more specific; `properties` is an open `MutableMap<String, String>`. |

### Create the nodes, the tree and the dependencies

The following code builds the running example. `HGGraphFactory` creates the graph, its nodes and
its dependencies; `HierarchyFactory` creates the tree:

```kotlin
val graph = HGGraphFactory.createHGGraph()

fun node(qualifiedName: String, kind: String, labels: List<String> = emptyList()): HGNode =
    HGGraphFactory.createNode(graph) {
        CodeNodeSource(qualifiedName, qualifiedName.substringAfterLast('.'), qualifiedName, labels)
    }.also { it.kind = kind }

val root = HGGraphFactory.createNode(graph) { DefaultNodeSource(NodeHandle.of("<root>")) }
val app = node("shop-app", "module")
val domain = node("shop-domain", "module")
val web = node("shop.web", "package")
val service = node("shop.service", "package")
val model = node("shop.model", "package")
val controller = node("shop.web.OrderController", "class", listOf("Spring"))
val orderService = node("shop.service.OrderService", "class", listOf("Spring"))
val calculator = node("shop.service.PriceCalculator", "class")
val order = node("shop.model.Order", "class")
val money = node("shop.model.Money", "class")

val hierarchy = HierarchyFactory.createHierarchy(graph, root)
fun place(parent: HGNode, vararg children: HGNode) =
    children.forEach { HierarchyFactory.addChild(hierarchy, parent, it) }
place(root, app, domain)
place(app, web, service)
place(domain, model)
place(web, controller)
place(service, orderService, calculator)
place(model, order, money)

fun dep(from: HGNode, to: HGNode, weight: Int, kind: String = "CALLS"): HGCoreDependency =
    HGGraphFactory.createCoreDependency(from, to, "DEPENDS_ON") {
        DefaultDependencySource("${NodeMetadata.getName(from)}->${NodeMetadata.getName(to)}", mutableMapOf("kind" to kind))
    }.also { it.weight = weight }

val d1 = dep(controller, orderService, 4)
val d2 = dep(controller, order, 1)
val d3 = dep(orderService, order, 3)
val d4 = dep(orderService, calculator, 2)
val d5 = dep(calculator, money, 5)
val d6 = dep(order, money, 2, "FIELD")
val d7 = dep(order, calculator, 1)
```

Notes on the code:

- **Pass a supplier, not an object.** `createNode` and `createCoreDependency` take a lambda that
  creates the source. The factory calls it, links source and element in both directions, and
  registers the node in the graph under the source's identifier.
- **Keep the graph's inferred type.** `createHGGraph()` returns the implementation class, and
  `createNode` requires it. If you declare `val graph: HGGraph`, the call no longer compiles.
- **`kind`** is your classifier for a node. The model compares kinds by equality only, for
  example in `descendantsOf(node, "class")`. Hierograph uses the `JavaNodeKind` constants
  such as `java.class` and `java.package`.
- **`type`**, the third argument of `createCoreDependency`, is your category for a dependency.
  The model treats all types alike; you can filter on it.
- **`weight`** defaults to `1`. It measures the strength of a dependency; Hierograph stores the
  number of references between two types. Aggregation sums it.
- **`attributesBitmap`** defaults to `0` and holds flags of your own. The model stores them and
  never reads them. Hierograph packs extends, implements, annotated-by and other uses into it
  (see `JavaEdgeAttributes`), and the algorithms module merges the bits when it aggregates.
- **`HierarchyFactory.addChild`** places a node without clearing the hierarchy's caches. That's
  the fast path while building. After the first query, use `Hierarchy.addChild` instead. Both
  throw `IllegalArgumentException` when a call would break the tree.

### Prune nodes that never made it into the tree

A producer sometimes creates a node and then finds no place for it. Such a node has no parent and
appears in no traversal, but the graph still lists it in `nodes`. Remove it from the graph so
that the graph and the tree agree:

```kotlin
HGGraphFactory.removeNode(graph, orphan)
```

Only remove a node that has no dependencies. `removeNode` takes it out of the graph's index, but
the dependency lists of other nodes would still point at it.

### Wrap the result in an `HGModel`

Most code passes around an `HGModel`: a core graph together with one hierarchy over it.

```kotlin
val m = HGModel(graph, hierarchy)
```

---

## Find a node and read what it is

### Look a node up by its identifier

Three classes have a `lookupNode`. They differ in which nodes they see:

| Call | Finds |
|------|-------|
| `graph.lookupNode(id)` | every node of the core graph |
| `hierarchy.lookupNode(id)` | the hierarchy's [local nodes](#evaluate-a-restructuring) first, then the core graph's nodes, except the ones [removed](#leave-nodes-out-of-a-view) from this hierarchy |
| `model.lookupNode(id)` | the same as `model.hierarchy.lookupNode(id)` |

Prefer the model or the hierarchy: they find what the view contains. With handles as identifiers,
a lookup by qualified name looks like this:

```kotlin
val order = m.lookupNode(NodeHandle.of("shop.model.Order"))   // the Order node, or null
```

To list every node, read `graph.nodes`. In the example it holds all 11 nodes, the root
included.

### Read a node's name, qualified name and kind

`NodeMetadata` reads display data from any node, whatever its source type:

```kotlin
NodeMetadata.getName(order)            // "Order"
NodeMetadata.getQualifiedName(order)   // "shop.model.Order"
NodeMetadata.getKind(order)            // "class"; "Unknown" when kind is null
NodeMetadata.getName(root)             // "": a DefaultNodeSource has no name
```

The labels of a source show up on the node itself, so you can classify a node without knowing its
source class:

```kotlin
controller.labels   // ["Spring"]
```

### Get your own data back

`getNodeSource` returns the source cast to the class you ask for, or `null` when it's a different
class:

```kotlin
order.getNodeSource(CodeNodeSource::class.java)?.key        // "shop.model.Order"
order.getNodeSource(SyntheticNodeSource::class.java)        // null
order.nodeSource.node === order                             // true: the factory linked them
```

Dependencies work the same way. A dependency source implements `IDependencySource`, with an
`identifier` and the back link `dependency`:

```kotlin
d6.getDependencySource(DefaultDependencySource::class.java)?.properties?.get("kind")   // "FIELD"
d6.dependencySource.identifier                                                       // "Order->Money"
d6.dependencySource.dependency === d6                                                // true
```

### Read a node's direct dependencies

A node holds its direct dependencies in both directions, in creation order:

```kotlin
order.outgoingCoreDependencies   // Order → Money, Order → PriceCalculator
order.incomingCoreDependencies   // OrderController → Order, OrderService → Order
```

Each `HGCoreDependency` has `from`, `to`, `type`, `weight`, `attributesBitmap` and
`dependencySource`. When you answer a question *about a view*, read the dependencies through the
hierarchy instead; see [Find out what a node depends on](#find-out-what-a-node-depends-on).

---

## Navigate the tree

`Hierarchy` answers every structural question:

```kotlin
hierarchy.childrenOf(app)                    // [shop.web, shop.service], in insertion order
hierarchy.parentOf(money)                    // shop.model
hierarchy.parentOf(root)                     // null
hierarchy.predecessorsOf(money)              // [shop.model, shop-domain, <root>]: nearest first
hierarchy.isPredecessorOf(domain, money)     // true
hierarchy.isSuccessorOf(money, domain)       // true
hierarchy.isPredecessorOf(app, money)        // false
hierarchy.rootNode                           // <root>
```

`parentOf` also returns `null` for a node that the hierarchy doesn't place at all. A node is in a
hierarchy only when it's reachable from the root.

### Write it as properties with `HierarchyScope`

Passing the hierarchy into every call gets noisy. A `HierarchyScope` turns the calls into
extension properties of `HGNode`, bound to one hierarchy. `HGModel.withScope` runs a block in a
scope and returns its result; `HGModel.scoped` does the same and returns nothing:

```kotlin
m.withScope {
    app.children                  // [shop.web, shop.service]
    money.parent                  // shop.model
    money.predecessors            // [shop.model, shop-domain, <root>]
    money.hasChildren             // false
    domain.isPredecessorOf(money) // true
    money.isSuccessorOf(domain)   // true
}
```

The scope makes explicit which view you're asking. The same expression, `calculator.parent`,
returns `shop.service` in a scope of the original and a different package in a scope of a
restructured fork.

---

## Walk or collect a subtree

The hierarchy offers two ways to go through a subtree. Both start below the given node, so the
node itself is never included, and both run in pre-order: a parent before its children, children
in insertion order.

### Collect the nodes of some kinds with `descendantsOf`

`descendantsOf` returns a list. When you pass kinds, it keeps only the nodes of those kinds but
still searches the whole subtree:

```kotlin
hierarchy.descendantsOf(root, "class")
// [OrderController, OrderService, PriceCalculator, Order, Money]

hierarchy.descendantsOf(app)
// [shop.web, OrderController, shop.service, OrderService, PriceCalculator]
```

To collect from several nodes at once, pass a list. A node reachable from more than one of them
appears only once:

```kotlin
hierarchy.descendantsOf(listOf(app, service), "class")
// [OrderController, OrderService, PriceCalculator]
```

In a scope, both forms are `node.descendants("class")` and `nodes.descendants("class")`.

### Walk the tree and stop descending with `traverse`

`traverse` calls an action for each node. With a filter, it skips a rejected node **together
with its whole subtree**. Use it to stay out of parts of the tree:

```kotlin
val visited = mutableListOf<HGNode>()
hierarchy.traverse(root, { visited += it }, { it !== domain })
// visited: shop-app, shop.web, OrderController, shop.service, OrderService, PriceCalculator
```

Don't filter on a leaf kind with `traverse`. `{ it.kind == "class" }` rejects the modules at the
top, so the walk never reaches a class and visits nothing. To collect classes, use
`descendantsOf(root, "class")`.

In a scope, `node.traverse { … }` walks without a filter.

---

## Find out what a node depends on

### A node's own dependencies in a view

`outgoingOf` and `incomingOf` return a node's direct dependencies **as the hierarchy sees them**:
the node's own lists, minus dependencies on nodes removed from this hierarchy. Without removed
nodes, they equal `outgoingCoreDependencies` and `incomingCoreDependencies`:

```kotlin
hierarchy.outgoingOf(orderService)   // OrderService → Order, OrderService → PriceCalculator
```

Code that answers a question about a hierarchy reads dependencies here, so that a view built by
[leaving nodes out](#leave-nodes-out-of-a-view) is consistent.

### Everything a subtree depends on

The **accumulated** dependencies of a node are its own dependencies plus those of every node in
its subtree. Use them to ask what a package or a module depends on in total:

```kotlin
hierarchy.accumulatedOutgoing(app)
// OrderController → OrderService, OrderController → Order,
// OrderService → Order, OrderService → PriceCalculator, PriceCalculator → Money
```

The list includes **internal** dependencies, whose both ends lie inside the subtree, such as
`OrderController → OrderService`. To keep only the dependencies that leave the subtree, drop
those whose target is inside it:

```kotlin
val leaving = hierarchy.accumulatedOutgoing(app).filterNot { hierarchy.isPredecessorOf(app, it.to) }
// OrderController → Order, OrderService → Order, PriceCalculator → Money
leaving.sumOf { it.weight }   // 9
```

The incoming direction works the same way:

```kotlin
hierarchy.accumulatedIncoming(service)
    .filterNot { hierarchy.isPredecessorOf(service, it.from) }
// OrderController → OrderService, Order → PriceCalculator
```

In a scope, these are `node.accumulatedOutgoingCoreDependencies` and
`node.accumulatedIncomingCoreDependencies`.

---

## Measure the coupling between two groups

### Get the aggregated dependency of two nodes

An `AggregatedDependency` summarizes every core dependency from anywhere in one subtree to
anywhere in another. It has `from`, `to`, the summarized `coreDependencies`, and their summed
`aggregatedWeight`. If no core dependency connects the two subtrees, you get `null`:

```kotlin
val appToDomain = hierarchy.getAggregatedDependency(app, domain)!!
appToDomain.aggregatedWeight     // 9
appToDomain.coreDependencies     // OrderController → Order, OrderService → Order, PriceCalculator → Money

hierarchy.getAggregatedDependency(domain, app)?.aggregatedWeight   // 1: Order → PriceCalculator
hierarchy.getAggregatedDependency(money, app)                      // null
```

The two nodes don't need to be at the same level. `getAggregatedDependency(web, domain)` is
`OrderController → Order`, with weight 1.

A node aggregated with itself returns its internal dependencies:
`getAggregatedDependency(app, app)` holds `OrderController → OrderService` and
`OrderService → PriceCalculator`, with weight 6. For a matrix, you usually skip that diagonal.

In a scope, `a.outgoingTo(b)` and `b.incomingFrom(a)` both return the aggregated dependency from
`a` to `b`.

### Build a dependency matrix

Aggregated dependencies are the cells of a dependency structure matrix (DSM). For a set of
nodes, compute the weight of each ordered pair:

```kotlin
val packages = listOf(web, service, model)
val dsm = m.withScope {
    packages.map { from -> packages.map { to -> if (from === to) null else from.outgoingTo(to)?.aggregatedWeight } }
}
```

The result reads row by row: each row is the depending package.

| from \ to | `shop.web` | `shop.service` | `shop.model` |
|-----------|-----------:|---------------:|-------------:|
| `shop.web` | | 4 | 1 |
| `shop.service` | | | 8 |
| `shop.model` | | 1 | |

The 1 in the bottom row is the cycle between `shop.service` and `shop.model`. The algorithms
module builds such matrices for you (`GraphAlgorithms`, `DependencyAggregation`), with orderings
and cycle detection on top.

### Query one node against many

The list forms return the non-null aggregated dependencies, in the order of the list you pass:

| Call | Scope form | Returns |
|------|------------|---------|
| `getAggregatedDependencies(from, targets)` | `from.outgoingTo(targets)` | from `from` to each target |
| `getAggregatedDependenciesFrom(to, sources)` | `to.incomingFrom(sources)` | from each source to `to` |

For example:

```kotlin
hierarchy.getAggregatedDependencies(service, listOf(web, model))       // [shop.service → shop.model (8)]
hierarchy.getAggregatedDependenciesFrom(service, listOf(web, model))   // [shop.web → shop.service (4), shop.model → shop.service (1)]
```

---

## Evaluate a restructuring

To find out what a refactoring would change, apply it to a fork and ask the fork the same
questions. The core graph is shared, so the fork costs two small maps.

The following example moves `PriceCalculator` into a new module, `shop-pricing`, to see whether
that breaks the cycle between the modules:

1. Fork the model, and optionally name the view:

   ```kotlin
   val proposal = m.fork()
   val h = proposal.hierarchy
   h.name = "extract pricing"
   ```

2. Create the new module and package as **local nodes**. A local node exists only in this
   hierarchy and in the forks you make from it later; the core graph doesn't know it.
   `SyntheticNodeSource` carries the names a local node needs:

   ```kotlin
   val pricingModule = h.createLocalNode("module") {
       SyntheticNodeSource(NodeHandle.of("view:pricing"), "shop-pricing")
   }
   val pricingPackage = h.createLocalNode("package") {
       SyntheticNodeSource(NodeHandle.of("view:pricing/shop.pricing"), "pricing", "shop.pricing")
   }
   ```

3. Place the new nodes, and move the class:

   ```kotlin
   h.addChild(h.rootNode, pricingModule)
   h.addChild(pricingModule, pricingPackage)
   h.move(calculator, pricingPackage)
   ```

4. Ask the fork:

   ```kotlin
   proposal.withScope {
       app.outgoingTo(domain)?.aggregatedWeight             // 4: was 9
       app.outgoingTo(pricingModule)?.aggregatedWeight      // 2: OrderService → PriceCalculator
       pricingModule.outgoingTo(domain)?.aggregatedWeight   // 5: PriceCalculator → Money
       domain.outgoingTo(pricingModule)?.aggregatedWeight   // 1: Order → PriceCalculator
       domain.outgoingTo(app)                               // null: the app–domain cycle is gone
   }
   ```

The answer: the cycle between `shop-app` and `shop-domain` disappears, but `shop-domain` and
`shop-pricing` now depend on each other. The original model is unchanged:

```kotlin
m.withScope { app.outgoingTo(domain)?.aggregatedWeight }   // still 9
```

### What a fork copies and shares

A fork copies the tree, the local nodes, the removed nodes and the `name`. It starts with empty
caches. It shares the core graph and the root. A local node is visible in its own hierarchy only:

```kotlin
proposal.lookupNode(NodeHandle.of("view:pricing"))   // pricingModule
m.lookupNode(NodeHandle.of("view:pricing"))          // null
h.localNodes                                         // [pricingModule, pricingPackage]
```

A local node has no dependencies of its own. Its accumulated and aggregated dependencies are
those of the real nodes you place under it, which is exactly what answers "what would this new
module depend on?".

### Which changes the hierarchy rejects

Each structural change keeps the hierarchy a tree. A call that would break it throws
`IllegalArgumentException` and leaves the hierarchy unchanged:

| Call | Throws when |
|------|-------------|
| `move(node, newParent)` | `node` is the root, or `newParent` is `node` or lies in its subtree |
| `addChild(parent, child)` | `child` already has a parent (use `move`), is the root, or contains `parent` |
| `remove(node)` | `node` is the root, or still has children |
| `createLocalNode(kind, source)` | the identifier is taken by a core node or a local node of this hierarchy |

`move` appends the node to the end of the new parent's children.

---

## Leave nodes out of a view

To answer questions about the system without some part of it, such as without the web layer,
remove that part from a fork. `remove` takes only nodes without children, so remove a subtree
bottom-up:

```kotlin
val view = m.fork()
val h = view.hierarchy
h.descendantsOf(web).reversed().forEach(h::remove)   // children before their parents
h.remove(web)
```

In the fork, the removed nodes and their dependencies are gone at both ends:

```kotlin
view.withScope { app.outgoingTo(domain)?.aggregatedWeight }   // 8: OrderController → Order left
h.incomingOf(orderService)                                      // []: OrderController → OrderService left
orderService.incomingCoreDependencies                           // still [OrderController → OrderService]
h.lookupNode(controller.identifier)                             // null
graph.lookupNode(controller.identifier)                         // OrderController
```

A removed core node stays in the core graph and in every other hierarchy; a removed local node is
discarded. To bring a removed node back, place it again with `addChild`.

Removing is also how you get rid of a package that a restructuring left empty.

---

## Attach graph-wide data

To keep data that belongs to a whole graph, such as an index or a precomputed result, register it
as an **extension** of the graph rather than in a separate map keyed by graph. Register it under
its class or under a string key:

```kotlin
class TypeIndex(val byName: Map<String, HGNode>)

graph.registerExtension(TypeIndex::class.java,
    TypeIndex(hierarchy.descendantsOf(root, "class").associateBy(NodeMetadata::getName)))
graph.registerExtension("layers", listOf("web", "service", "model"))
```

Read it back the same way:

```kotlin
graph.getExtension(TypeIndex::class.java)?.byName?.get("Money")   // money
graph.hasExtension(TypeIndex::class.java)                         // true
graph.getExtension("layers", List::class.java)                    // [web, service, model]
graph.getExtension("missing", List::class.java)                   // null
graph.getExtension("layers", Map::class.java)                     // throws IllegalStateException
```

Both kinds of key share one registry; a class is registered under its fully qualified name. Every
hierarchy over the graph, forks included, sees the same extensions.

---

## Add your own vocabulary

`HierarchyScope` is an `open` class. Subclass it to add terms your analysis uses, next to the
built-in ones:

```kotlin
class ArchitectureScope(hierarchy: Hierarchy) : HierarchyScope(hierarchy) {
    /** The weight of the dependencies that leave this node's subtree. */
    val HGNode.efferentWeight: Int
        get() = accumulatedOutgoingCoreDependencies.filterNot { isPredecessorOf(it.to) }.sumOf { it.weight }
}

with(ArchitectureScope(hierarchy)) {
    app.efferentWeight      // 9
    domain.efferentWeight   // 1
}
```

The scope also exposes `hierarchy` and `coreGraph`, for the calls that have no property form,
such as `traverse` with a filter.

---

## Share a model between threads

Reads are thread-safe. Changes aren't.

- Any number of threads can query the same hierarchy at the same time, also while its caches are
  still empty.
- `move`, `addChild`, `remove` and `createLocalNode` must not run while another thread reads or
  changes the same hierarchy.
- Build or restructure a hierarchy on one thread, then publish it safely, for example through a
  `volatile` field or an `AtomicReference`, and don't change it afterwards. If you need a changed
  view, fork it, change the fork on one thread, and publish the fork.

---

## Avoid common mistakes

### Change weights or add dependencies after the first query

The hierarchy caches accumulated and aggregated results. Only `move`, `addChild` and `remove` on
the hierarchy clear the caches; changing the core graph doesn't. A later change is invisible to
results already computed:

```kotlin
m.withScope { app.outgoingTo(domain)?.aggregatedWeight }   // 9
d5.weight = 50
m.withScope { app.outgoingTo(domain)?.aggregatedWeight }   // still 9: cached
m.fork().withScope { app.outgoingTo(domain)?.aggregatedWeight }   // 54: a fork starts with empty caches
```

Finish the core graph before the first query. If the underlying code changes, build a new model.

### Edit facts in a scenario

Nodes and core dependencies are shared by every fork. Setting `kind`, `weight` or
`attributesBitmap` in a scenario changes them in all views. A scenario rearranges the tree; it
doesn't edit facts.

### Reuse an identifier

`createNode` doesn't check identifiers. A second node with a taken identifier replaces the first
in the graph's index, and hierarchies then resolve the wrong node. `createLocalNode` does check.

### Use `HierarchyFactory.addChild` after the first query

The factory variant doesn't clear the caches. After the first query, use `Hierarchy.addChild`.

### Read a node's own dependency lists in a view

`node.outgoingCoreDependencies` ignores the view: it still contains dependencies on nodes
removed from it. In code that answers about a hierarchy, use `hierarchy.outgoingOf(node)` and
`hierarchy.incomingOf(node)`.

---

## Class index

The following table lists each public class of the package with the sections that use it:

| Class | What it is | Covered in |
|-------|------------|------------|
| `HGModel` | a core graph plus one hierarchy: `lookupNode`, `fork`, `withScope`, `scoped` | [Wrap the result](#wrap-the-result-in-an-hgmodel), [Navigate](#write-it-as-properties-with-hierarchyscope), [Evaluate a restructuring](#evaluate-a-restructuring) |
| `HGGraph` | the flat set of nodes: `nodes`, `lookupNode`, extensions | [Look a node up](#look-a-node-up-by-its-identifier), [Attach graph-wide data](#attach-graph-wide-data) |
| `HGGraphFactory` | creates graphs, nodes and core dependencies; prunes nodes | [Create the nodes](#create-the-nodes-the-tree-and-the-dependencies), [Prune](#prune-nodes-that-never-made-it-into-the-tree) |
| `HGNode` | a node: `identifier`, `kind`, `labels`, node source, direct dependencies | [Find a node](#find-a-node-and-read-what-it-is) |
| `HGCoreDependency` | a direct, weighted dependency | [Create the nodes](#create-the-nodes-the-tree-and-the-dependencies), [Read a node's direct dependencies](#read-a-nodes-direct-dependencies) |
| `Hierarchy` | a tree over the graph, with navigation, accumulation, aggregation and restructuring | [Navigate](#navigate-the-tree) to [Leave nodes out](#leave-nodes-out-of-a-view) |
| `HierarchyFactory` | creates a hierarchy; places nodes while building | [Create the nodes](#create-the-nodes-the-tree-and-the-dependencies) |
| `HierarchyScope` | node-centric syntax for one hierarchy; open for subclassing | [Write it as properties](#write-it-as-properties-with-hierarchyscope), [Add your own vocabulary](#add-your-own-vocabulary) |
| `AggregatedDependency` | the summary of all core dependencies between two subtrees | [Measure the coupling](#measure-the-coupling-between-two-groups) |
| `INodeSource` | the interface of your object behind a node | [Write a node source](#write-a-node-source) |
| `IDependencySource` | the interface of your object behind a dependency | [Get your own data back](#get-your-own-data-back) |
| `DefaultNodeSource` | a node source with an identifier and string properties | [Write a node source](#write-a-node-source) |
| `DefaultDependencySource` | a dependency source with an identifier and string properties | [Create the nodes](#create-the-nodes-the-tree-and-the-dependencies) |
| `SyntheticNodeSource` | a node source with names, for analysis-only nodes | [Evaluate a restructuring](#evaluate-a-restructuring) |
| `NodeMetadata` | reads name, qualified name and kind from any node | [Read a node's name](#read-a-nodes-name-qualified-name-and-kind) |
| `NodeHandle` | stable, JSON-safe identifiers derived from a key | [Choose the node identifiers](#choose-the-node-identifiers) |
