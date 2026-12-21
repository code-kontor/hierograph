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
 * Node-centric syntax for one [Hierarchy]: the hierarchy's queries as extension properties and
 * functions of [HGNode], bound to [hierarchy].
 *
 * Inside a scope, `node.parent` stands for `hierarchy.parentOf(node)`, `a.outgoingTo(b)` for
 * `hierarchy.getAggregatedDependency(a, b)`, and so on. Every member delegates to [hierarchy]
 * and answers as that hierarchy sees the tree, so the same expression can give different
 * answers in scopes of different hierarchies, for example of a model and of a restructured
 * [fork][HGModel.fork] of it.
 *
 * Get a scope from [HGModel.withScope], which runs a block in a scope and returns its result,
 * or from [HGModel.scoped], which returns nothing. You can also create one directly for any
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
 * such as [Hierarchy.traverse] with a filter:
 *
 * ```kotlin
 * class ArchitectureScope(hierarchy: Hierarchy) : HierarchyScope(hierarchy) {
 *     // the weight of the dependencies that leave this node's subtree
 *     val HGNode.efferentWeight: Int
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
open class HierarchyScope(val hierarchy: Hierarchy) {

    /** The core graph [hierarchy] is built over; shared with every fork of it. */
    val coreGraph: HGGraph get() = hierarchy.coreGraph

    // structure

    /** This node's parent in [hierarchy], or `null` for the root or a node not placed in it. */
    val HGNode.parent: HGNode?
        get() = hierarchy.parentOf(this)

    /** This node's children in [hierarchy], in insertion order; empty for a leaf. */
    val HGNode.children: List<HGNode>
        get() = hierarchy.childrenOf(this)

    /** This node's ancestors in [hierarchy], from its parent up to the root; empty for the root. */
    val HGNode.predecessors: List<HGNode>
        get() = hierarchy.predecessorsOf(this)

    /** Whether this node has at least one child in [hierarchy]. */
    val HGNode.hasChildren: Boolean
        get() = hierarchy.childrenOf(this).isNotEmpty()

    /** Whether this node is a proper ancestor of [other] in [hierarchy]. */
    fun HGNode.isPredecessorOf(other: HGNode): Boolean =
        hierarchy.isPredecessorOf(this, other)

    /** Whether this node is a proper descendant of [other] in [hierarchy]. */
    fun HGNode.isSuccessorOf(other: HGNode): Boolean =
        hierarchy.isSuccessorOf(this, other)

    // accumulated dependencies

    /**
     * The outgoing core dependencies of this node and of every node in its subtree, including
     * internal ones whose target also lies in the subtree. See [Hierarchy.accumulatedOutgoing].
     */
    val HGNode.accumulatedOutgoingCoreDependencies: List<HGCoreDependency>
        get() = hierarchy.accumulatedOutgoing(this)

    /**
     * The incoming core dependencies of this node and of every node in its subtree, including
     * internal ones whose source also lies in the subtree. See [Hierarchy.accumulatedIncoming].
     */
    val HGNode.accumulatedIncomingCoreDependencies: List<HGCoreDependency>
        get() = hierarchy.accumulatedIncoming(this)

    // aggregated dependencies

    /**
     * The aggregated dependency from this node's subtree to [target]'s subtree, or `null` when no
     * core dependency connects them. The same as `target.incomingFrom(this)`.
     */
    fun HGNode.outgoingTo(target: HGNode): AggregatedDependency? =
        hierarchy.getAggregatedDependency(this, target)

    /** The non-null aggregated dependencies from this node to each of [targets], in the order of [targets]. */
    fun HGNode.outgoingTo(targets: List<HGNode>): List<AggregatedDependency> =
        hierarchy.getAggregatedDependencies(this, targets)

    /**
     * The aggregated dependency from [source]'s subtree to this node's subtree, or `null` when no
     * core dependency connects them. The same as `source.outgoingTo(this)`.
     */
    fun HGNode.incomingFrom(source: HGNode): AggregatedDependency? =
        hierarchy.getAggregatedDependency(source, this)

    /** The non-null aggregated dependencies from each of [sources] to this node, in the order of [sources]. */
    fun HGNode.incomingFrom(sources: List<HGNode>): List<AggregatedDependency> =
        hierarchy.getAggregatedDependenciesFrom(this, sources)

    // traversal

    /**
     * Calls [action] for every node in this node's subtree, in pre-order, without the node itself.
     * To skip parts of the tree, use [Hierarchy.traverse] with a filter.
     */
    fun HGNode.traverse(action: (HGNode) -> Unit) =
        hierarchy.traverse(this, action)

    // descendants

    /**
     * This node's descendants in pre-order, without the node itself. With [kinds], only the nodes
     * whose [HGNode.kind] is one of them; the whole subtree is still searched. See
     * [Hierarchy.descendantsOf].
     */
    fun HGNode.descendants(vararg kinds: Any): List<HGNode> =
        hierarchy.descendantsOf(this, *kinds)

    /**
     * The descendants of every node in this collection, each once, in pre-order per node, without
     * the nodes themselves. [kinds] filters as for a single node. See [Hierarchy.descendantsOf].
     */
    fun Iterable<HGNode>.descendants(vararg kinds: Any): List<HGNode> =
        hierarchy.descendantsOf(this, *kinds)
}
