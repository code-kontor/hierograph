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

interface IHierarchy {
    val coreGraph: IGraph
    val rootNode: INode
    var name: String?

    // structure
    fun parentOf(node: INode): INode?
    fun childrenOf(node: INode): List<INode>
    fun predecessorsOf(node: INode): List<INode>
    fun isPredecessorOf(ancestor: INode, descendant: INode): Boolean
    fun isSuccessorOf(descendant: INode, ancestor: INode): Boolean

    // a node's own core dependencies, as this hierarchy sees them

    /**
     * [node]'s own outgoing core dependencies in this hierarchy: [INode.outgoingCoreDependencies] without
     * those to a node [remove]d from it. Code that reads a node's dependencies for an answer in a hierarchy
     * reads them here, so a dependency on a removed node never shows.
     */
    fun outgoingOf(node: INode): List<ICoreDependency>

    /** [node]'s own incoming core dependencies in this hierarchy, without those from a node [remove]d from it. */
    fun incomingOf(node: INode): List<ICoreDependency>

    // accumulated dependencies (hierarchy-dependent)
    fun accumulatedOutgoing(node: INode): List<ICoreDependency>
    fun accumulatedIncoming(node: INode): List<ICoreDependency>

    // aggregated dependencies (hierarchy-dependent)
    fun getAggregatedDependency(from: INode, to: INode): IAggregatedDependency?
    fun getAggregatedDependencies(from: INode, targets: List<INode>): List<IAggregatedDependency>
    fun getAggregatedDependenciesFrom(to: INode, sources: List<INode>): List<IAggregatedDependency>

    // traversal
    fun traverse(node: INode, action: (INode) -> Unit)
    fun traverse(node: INode, action: (INode) -> Unit, filter: (INode) -> Boolean)

    // descendants
    /**
     * Returns [node]'s descendants in pre-order (parent before children, left-to-right over
     * `children`). [node] itself is NOT included. When [kinds] is non-empty the result only
     * contains nodes whose [INode.kind] equals one of the supplied values; the traversal still
     * visits the whole subtree so a filtered ancestor never prunes its filtered descendants. When
     * [kinds] is empty no filter is applied.
     */
    fun descendantsOf(node: INode, vararg kinds: Any): List<INode>

    /**
     * Returns the union of the descendants of every node in [nodes] (pre-order per seed, in
     * iteration order). The seeds themselves are NOT included. Duplicates are removed; a descendant
     * reachable from multiple seeds appears once, at its first occurrence. See [descendantsOf] for
     * the meaning of [kinds].
     */
    fun descendantsOf(nodes: Iterable<INode>, vararg kinds: Any): List<INode>

    // local nodes (scenario-only)
    val localNodes: Collection<INode>

    /**
     * Creates a node known only to this hierarchy and its later forks. Fails with
     * [IllegalArgumentException] when the source's identifier is already taken by a core node or a local
     * node of this hierarchy, because [lookupNode] would otherwise resolve only one of them.
     */
    fun createLocalNode(kind: Any?, nodeSourceSupplier: () -> INodeSource): INode
    fun lookupNode(identifier: Any): INode?

    // mutation (for scenarios)

    /**
     * Appends [child], a node not yet placed in this hierarchy, to [parent]'s children. Fails with
     * [IllegalArgumentException] when [child] already has a parent (use [move]), is the root, or contains
     * [parent] in its subtree.
     */
    fun addChild(parent: INode, child: INode)

    /**
     * Detaches [node] from its parent and appends it, with its subtree, to [newParent]'s children. Fails
     * with [IllegalArgumentException] when [node] is the root, or [newParent] is [node] or lies in its
     * subtree: the parent chain would become a cycle.
     */
    fun move(node: INode, newParent: INode)

    /**
     * Takes [node], which must have no children, out of this hierarchy: it is detached from its parent, and
     * [lookupNode] no longer finds it here (a local node is dropped, a core node stays in the core graph and
     * in other hierarchies). Its dependencies, to and from it, drop out of this hierarchy: of every
     * accumulation and aggregation, and of [outgoingOf] and [incomingOf] of the nodes at their other ends.
     * Fails with [IllegalArgumentException] when [node] is the root or has children: move them first.
     */
    fun remove(node: INode)
    fun fork(): IHierarchy
}
