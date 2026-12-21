/*
 * Copyright 2026 Gerd Wuetherich
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.hierograph.hierarchicalgraph.model.api

/**
 * Node-centric syntax for one [IHierarchy]: the hierarchy's queries as extension properties and
 * functions of [INode], bound to [hierarchy].
 *
 * Inside a scope, `node.parent` stands for `hierarchy.parentOf(node)`, `a.outgoingTo(b)` for
 * `hierarchy.getAggregatedDependency(a, b)`, and so on. Every member delegates to [hierarchy]
 * and answers as that hierarchy sees the tree, so the same expression can give different
 * answers in scopes of different hierarchies, for example of a model and of a restructured
 * [fork][HierarchicalGraphModel.fork] of it.
 *
 * Get a scope from [HierarchicalGraphModel.withScope], which runs a block in a scope and returns its result,
 * or from [HierarchicalGraphModel.scoped], which returns nothing. You can also create one directly for any
 * hierarchy.
 *
 * ```kotlin
 * // Both modules sit under the root, <root>:
 * // shop-app ─┬─ shop.web ───── OrderController
 * //           └─ shop.service ─┬─ OrderService
 * //                            └─ PriceCalculator
 * // shop-domain ── shop.model ─┬─ Order
 * //                            └─ Money
 * model.scoped {
 *     app.children                    // [shop.web, shop.service]
 *     money.parent                    // shop.model
 *     money.predecessors              // [shop.model, shop-domain, <root>]
 *     domain.isPredecessorOf(money)   // true
 *     app.descendants("class")        // [OrderController, OrderService, PriceCalculator]
 * }
 *
 * // How strongly does shop-app depend on shop-domain, and through which core dependencies?
 * val appToDomain = model.withScope { app.outgoingTo(domain) }
 * appToDomain?.aggregatedWeight       // 9
 * appToDomain?.coreDependencies       // [OrderController → Order, OrderService → Order, PriceCalculator → Money]
 * ```
 *
 * The class is `open`: subclass it to add your own vocabulary next to the built-in members.
 * A subclass can use [hierarchy] and [coreGraph] for the queries that have no node form here,
 * such as [IHierarchy.traverse] with a filter:
 *
 * ```kotlin
 * class ArchitectureScope(hierarchy: IHierarchy) : HierarchyScope(hierarchy) {
 *     // the weight of the dependencies that leave this node's subtree
 *     val INode.efferentWeight: Int
 *         get() = accumulatedOutgoingCoreDependencies.filterNot { isPredecessorOf(it.to) }.sumOf { it.weight }
 * }
 *
 * with(ArchitectureScope(model.hierarchy)) {
 *     app.efferentWeight                   // 9
 * }
 * ```
 *
 * A scope holds no state of its own beyond [hierarchy]. It is as thread-safe as the hierarchy:
 * reads may run concurrently, changes to the hierarchy may not.
 *
 * @property hierarchy the hierarchy every member of this scope queries.
 */
open class HierarchyScope(val hierarchy: IHierarchy) {

    /** The core graph [hierarchy] is built over; shared with every fork of it. */
    val coreGraph: IGraph get() = hierarchy.coreGraph

    // structure

    /** This node's parent in [hierarchy], or `null` for the root or a node not placed in it. */
    val INode.parent: INode?
        get() = hierarchy.parentOf(this)

    /** This node's children in [hierarchy], in insertion order; empty for a leaf. */
    val INode.children: List<INode>
        get() = hierarchy.childrenOf(this)

    /** This node's ancestors in [hierarchy], from its parent up to the root; empty for the root. */
    val INode.predecessors: List<INode>
        get() = hierarchy.predecessorsOf(this)

    /** Whether this node has at least one child in [hierarchy]. */
    val INode.hasChildren: Boolean
        get() = hierarchy.childrenOf(this).isNotEmpty()

    /** Whether this node is a proper ancestor of [other] in [hierarchy]. */
    fun INode.isPredecessorOf(other: INode): Boolean =
        hierarchy.isPredecessorOf(this, other)

    /** Whether this node is a proper descendant of [other] in [hierarchy]. */
    fun INode.isSuccessorOf(other: INode): Boolean =
        hierarchy.isSuccessorOf(this, other)

    // accumulated dependencies

    /**
     * The outgoing core dependencies of this node and of every node in its subtree, including
     * internal ones whose target also lies in the subtree. See [IHierarchy.accumulatedOutgoing].
     */
    val INode.accumulatedOutgoingCoreDependencies: List<ICoreDependency>
        get() = hierarchy.accumulatedOutgoing(this)

    /**
     * The incoming core dependencies of this node and of every node in its subtree, including
     * internal ones whose source also lies in the subtree. See [IHierarchy.accumulatedIncoming].
     */
    val INode.accumulatedIncomingCoreDependencies: List<ICoreDependency>
        get() = hierarchy.accumulatedIncoming(this)

    // aggregated dependencies

    /**
     * The aggregated dependency from this node's subtree to [target]'s subtree, or `null` when no
     * core dependency connects them. The same as `target.incomingFrom(this)`.
     */
    fun INode.outgoingTo(target: INode): IAggregatedDependency? =
        hierarchy.getAggregatedDependency(this, target)

    /** The non-null aggregated dependencies from this node to each of [targets], in the order of [targets]. */
    fun INode.outgoingTo(targets: List<INode>): List<IAggregatedDependency> =
        hierarchy.getAggregatedDependencies(this, targets)

    /**
     * The aggregated dependency from [source]'s subtree to this node's subtree, or `null` when no
     * core dependency connects them. The same as `source.outgoingTo(this)`.
     */
    fun INode.incomingFrom(source: INode): IAggregatedDependency? =
        hierarchy.getAggregatedDependency(source, this)

    /** The non-null aggregated dependencies from each of [sources] to this node, in the order of [sources]. */
    fun INode.incomingFrom(sources: List<INode>): List<IAggregatedDependency> =
        hierarchy.getAggregatedDependenciesFrom(this, sources)

    // traversal

    /**
     * Calls [action] for every node in this node's subtree, in pre-order, without the node itself.
     * To skip parts of the tree, use [IHierarchy.traverse] with a filter.
     */
    fun INode.traverse(action: (INode) -> Unit) =
        hierarchy.traverse(this, action)

    // descendants

    /**
     * This node's descendants in pre-order, without the node itself. With [kinds], only the nodes
     * whose [INode.kind] is one of them; the whole subtree is still searched. See
     * [IHierarchy.descendantsOf].
     */
    fun INode.descendants(vararg kinds: Any): List<INode> =
        hierarchy.descendantsOf(this, *kinds)

    /**
     * The descendants of every node in this collection, each once, in pre-order per node, without
     * the nodes themselves. [kinds] filters as for a single node. See [IHierarchy.descendantsOf].
     */
    fun Iterable<INode>.descendants(vararg kinds: Any): List<INode> =
        hierarchy.descendantsOf(this, *kinds)
}
