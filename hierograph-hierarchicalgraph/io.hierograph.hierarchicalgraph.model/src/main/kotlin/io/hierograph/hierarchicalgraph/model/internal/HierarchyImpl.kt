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
package io.hierograph.hierarchicalgraph.model.internal

import io.hierograph.hierarchicalgraph.model.api.*
import java.util.Optional
import java.util.concurrent.ConcurrentHashMap

class HierarchyImpl(
    override val coreGraph: IGraph,
    override val rootNode: INode,
    internal val parentMap: MutableMap<Any, Any>,
    internal val childrenMap: MutableMap<Any, MutableList<Any>>,
) : IHierarchy {

    override var name: String? = null

    // local nodes (scenario-only, not in shared IGraph)
    private val localNodeMap: MutableMap<Any, INode> = mutableMapOf()

    override val localNodes: Collection<INode> get() = localNodeMap.values

    // core nodes taken out of this hierarchy by remove; lookupNode no longer finds them here
    private val removedIds: MutableSet<Any> = HashSet()

    override fun createLocalNode(kind: Any?, nodeSourceSupplier: () -> INodeSource): INode {
        val source = nodeSourceSupplier()
        // lookupNode searches the local nodes first: a colliding identifier would hide the other node.
        require(lookupNode(source.identifier) == null) {
            "A node with identifier ${source.identifier} already exists in this hierarchy or its core graph"
        }
        val node = HGNodeImpl(nodeSource = source)
        node.kind = kind
        source.node = node
        localNodeMap[node.identifier] = node
        return node
    }

    override fun lookupNode(identifier: Any): INode? =
        localNodeMap[identifier] ?: if (identifier in removedIds) null else coreGraph.lookupNode(identifier)

    // Caches, filled lazily by reads and cleared on structural mutation. Concurrent reads are safe: an entry
    // is computed outside the map and published with putIfAbsent, so two threads racing on one key may both
    // compute it, but every reader sees one complete value. (computeIfAbsent is not an option: the
    // computations recurse into the same map.) An absent aggregated dependency is cached as Optional.empty().
    private val predecessorCache = ConcurrentHashMap<Any, List<INode>>()
    private val accOutCache = ConcurrentHashMap<Any, List<ICoreDependency>>()
    private val accInCache = ConcurrentHashMap<Any, List<ICoreDependency>>()
    private val aggDepCache = ConcurrentHashMap<Pair<Any, Any>, Optional<IAggregatedDependency>>()

    private inline fun <K : Any, V : Any> ConcurrentHashMap<K, V>.memo(key: K, compute: () -> V): V =
        get(key) ?: compute().let { putIfAbsent(key, it) ?: it }

    // structure

    override fun parentOf(node: INode): INode? {
        val parentId = parentMap[node.identifier] ?: return null
        return lookupNode(parentId)
    }

    override fun childrenOf(node: INode): List<INode> {
        val childIds = childrenMap[node.identifier] ?: return emptyList()
        return childIds.mapNotNull { lookupNode(it) }
    }

    override fun predecessorsOf(node: INode): List<INode> {
        return predecessorCache.memo(node.identifier) {
            val parent = parentOf(node) ?: return@memo emptyList()
            buildList {
                add(parent)
                addAll(predecessorsOf(parent))
            }
        }
    }

    override fun isPredecessorOf(ancestor: INode, descendant: INode): Boolean =
        predecessorsOf(descendant).contains(ancestor)

    override fun isSuccessorOf(descendant: INode, ancestor: INode): Boolean =
        isPredecessorOf(ancestor, descendant)

    // a node's own core dependencies

    // A removed core node's dependencies leave this hierarchy at both ends. Its own dependencies are out
    // already, since it is in no subtree; the ones of the nodes it is connected to are filtered here.
    // Without removed nodes, the node's lists are returned as they are.
    override fun outgoingOf(node: INode): List<ICoreDependency> =
        if (removedIds.isEmpty()) node.outgoingCoreDependencies
        else node.outgoingCoreDependencies.filter { it.to.identifier !in removedIds }

    override fun incomingOf(node: INode): List<ICoreDependency> =
        if (removedIds.isEmpty()) node.incomingCoreDependencies
        else node.incomingCoreDependencies.filter { it.from.identifier !in removedIds }

    // accumulated dependencies

    override fun accumulatedOutgoing(node: INode): List<ICoreDependency> {
        return accOutCache.memo(node.identifier) {
            buildList {
                addAll(outgoingOf(node))
                for (child in childrenOf(node)) {
                    addAll(accumulatedOutgoing(child))
                }
            }
        }
    }

    override fun accumulatedIncoming(node: INode): List<ICoreDependency> {
        return accInCache.memo(node.identifier) {
            buildList {
                addAll(incomingOf(node))
                for (child in childrenOf(node)) {
                    addAll(accumulatedIncoming(child))
                }
            }
        }
    }

    // aggregated dependencies

    override fun getAggregatedDependency(from: INode, to: INode): IAggregatedDependency? {
        return aggDepCache.memo(from.identifier to to.identifier) {
            val coreDeps = accumulatedIncoming(to).filter { dep ->
                dep.from === from || isPredecessorOf(from, dep.from)
            }
            if (coreDeps.isEmpty()) Optional.empty()
            else Optional.of(AggregatedDependencyImpl(from, to, coreDeps))
        }.orElse(null)
    }

    override fun getAggregatedDependencies(
        from: INode,
        targets: List<INode>,
    ): List<IAggregatedDependency> = targets.mapNotNull { getAggregatedDependency(from, it) }

    override fun getAggregatedDependenciesFrom(
        to: INode,
        sources: List<INode>,
    ): List<IAggregatedDependency> = sources.mapNotNull { getAggregatedDependency(it, to) }

    // traversal

    override fun traverse(node: INode, action: (INode) -> Unit) {
        for (child in childrenOf(node)) {
            action(child)
            traverse(child, action)
        }
    }

    override fun traverse(node: INode, action: (INode) -> Unit, filter: (INode) -> Boolean) {
        for (child in childrenOf(node)) {
            if (filter(child)) {
                action(child)
                traverse(child, action, filter)
            }
        }
    }

    // descendants

    override fun descendantsOf(node: INode, vararg kinds: Any): List<INode> {
        val out = mutableListOf<INode>()
        val filter = if (kinds.isEmpty()) null else kinds.toSet()
        for (child in childrenOf(node)) {
            collectDescendants(child, filter, out)
        }
        return out
    }

    override fun descendantsOf(nodes: Iterable<INode>, vararg kinds: Any): List<INode> {
        val seen = LinkedHashSet<INode>()
        val filter = if (kinds.isEmpty()) null else kinds.toSet()
        for (seed in nodes) {
            for (child in childrenOf(seed)) {
                collectDescendants(child, filter, seen)
            }
        }
        return seen.toList()
    }

    private fun collectDescendants(node: INode, filter: Set<Any>?, out: MutableCollection<INode>) {
        if (filter == null || node.kind in filter) {
            out.add(node)
        }
        for (child in childrenOf(node)) {
            collectDescendants(child, filter, out)
        }
    }

    // mutation

    /**
     * Appends [child] to [parent]'s children after checking that this keeps the hierarchy a tree: the child
     * is not placed yet, is not the root, and does not contain the parent. Clearing the caches is free while
     * the hierarchy is being built, since they stay empty until its first query.
     */
    override fun addChild(parent: INode, child: INode) {
        val parentId = parent.identifier
        val childId = child.identifier
        require(childId != rootNode.identifier) { "The root node $childId cannot be added as a child" }
        parentMap[childId]?.let { placed ->
            throw IllegalArgumentException("Node $childId is already a child of $placed; use move to re-parent it")
        }
        requireNotInSubtree(parentId, childId) { "Adding $childId below $parentId would make it its own ancestor" }
        parentMap[childId] = parentId
        childrenMap.getOrPut(parentId) { mutableListOf() }.add(childId)
        removedIds.remove(childId)
        clearCaches()
    }

    /**
     * Fails when [targetId] is [subtreeRootId] or lies below it. Walks the target's parent chain in
     * [parentMap], not the cached predecessors, so it costs the target's depth and works before and between
     * cache refills.
     */
    private inline fun requireNotInSubtree(targetId: Any, subtreeRootId: Any, message: () -> String) {
        var current: Any? = targetId
        while (current != null) {
            require(current != subtreeRootId, message)
            current = parentMap[current]
        }
    }

    override fun move(node: INode, newParent: INode) {
        val id = node.identifier
        require(id != rootNode.identifier) { "The root node $id cannot be moved" }
        requireNotInSubtree(newParent.identifier, id) { "Moving $id below ${newParent.identifier} would make it its own ancestor" }
        val oldParentId = parentMap[id]
        if (oldParentId != null) {
            childrenMap[oldParentId]?.remove(id)
        }
        parentMap[id] = newParent.identifier
        childrenMap.getOrPut(newParent.identifier) { mutableListOf() }.add(id)
        clearCaches()
    }

    override fun remove(node: INode) {
        val id = node.identifier
        require(id != rootNode.identifier) { "The root node $id cannot be removed" }
        require(childrenMap[id].isNullOrEmpty()) { "Node $id has children; move them before removing it" }
        parentMap.remove(id)?.let { childrenMap[it]?.remove(id) }
        childrenMap.remove(id)
        if (localNodeMap.remove(id) == null) removedIds.add(id)
        clearCaches()
    }

    override fun fork(): IHierarchy {
        val forked = HierarchyImpl(
            coreGraph = coreGraph,
            rootNode = rootNode,
            parentMap = HashMap(parentMap),
            childrenMap = HashMap(childrenMap.mapValues { ArrayList(it.value) }),
        )
        forked.name = name
        forked.localNodeMap.putAll(localNodeMap)
        forked.removedIds.addAll(removedIds)
        return forked
    }

    private fun clearCaches() {
        predecessorCache.clear()
        accOutCache.clear()
        accInCache.clear()
        aggDepCache.clear()
    }
}
