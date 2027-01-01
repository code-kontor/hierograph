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
package io.hierograph.server.graphql.controller

import io.hierograph.server.graphql.HierarchicalGraphProvider
import io.hierograph.server.graphql.model.CellModel
import io.hierograph.server.graphql.model.DependencySetModel
import io.hierograph.server.graphql.model.FeedbackDependencyModel
import io.hierograph.server.graphql.model.LevelModel
import io.hierograph.server.graphql.model.LevelizationModel
import io.hierograph.server.graphql.model.MatchRowModel
import io.hierograph.server.graphql.model.MatchTreeModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.server.graphql.model.NodesToConsider
import io.hierograph.server.graphql.model.OrderedAdjacencyMatrixModel
import io.hierograph.server.graphql.model.StronglyConnectedComponentModel
import io.hierograph.server.graphql.model.TangleModel
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.algorithms.DependencyAggregation
import io.hierograph.hierarchicalgraph.algorithms.GraphAlgorithms
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.server.graphservice.PackageFolding
import org.springframework.graphql.data.method.annotation.Argument
import org.springframework.graphql.data.method.annotation.SchemaMapping
import org.springframework.stereotype.Controller

@Controller
class NodeSetController(private val provider: HierarchicalGraphProvider) {

    @SchemaMapping(typeName = "NodeSet")
    fun nodes(nodeSet: NodeSetModel): List<INode> = nodeSet.nodeList

    @SchemaMapping(typeName = "NodeSet")
    fun nodeIds(nodeSet: NodeSetModel): List<String> =
        nodeSet.nodeList.map { it.identifier.toString() }

    /**
     * The dependencies into the members' subtrees from outside all of them: the set as one group (#85). A
     * dependency between two members is inside the group and left out; with nested members, the outer one's
     * subtree holds the inner one's. In member order, each dependency once.
     */
    @SchemaMapping(typeName = "NodeSet")
    fun incomingDependencies(nodeSet: NodeSetModel): DependencySetModel {
        val hierarchy = provider.hierarchy()
        val group = nodeSet.nodeList.map { it.identifier }.toSet<Any>()
        return DependencySetModel(
            nodeSet.nodeList.distinct()
                .flatMap { hierarchy.accumulatedIncoming(it) }
                .filter { !NodeController.isWithin(hierarchy, it.from, group) }
                .distinct(),
        )
    }

    /** The dependencies from the members' subtrees to outside all of them; the mirror image of [incomingDependencies]. */
    @SchemaMapping(typeName = "NodeSet")
    fun outgoingDependencies(nodeSet: NodeSetModel): DependencySetModel {
        val hierarchy = provider.hierarchy()
        val group = nodeSet.nodeList.map { it.identifier }.toSet<Any>()
        return DependencySetModel(
            nodeSet.nodeList.distinct()
                .flatMap { hierarchy.accumulatedOutgoing(it) }
                .filter { !NodeController.isWithin(hierarchy, it.to, group) }
                .distinct(),
        )
    }

    @SchemaMapping(typeName = "NodeSet")
    fun orderedAdjacencyMatrix(nodeSet: NodeSetModel, @Argument kinds: List<String>? = null): OrderedAdjacencyMatrixModel {
        val hierarchy = provider.hierarchy()
        val dsm = GraphAlgorithms.createDependencyStructureMatrix(nodeSet.nodeList, hierarchy)
        val orderedNodes = dsm.orderedNodes
        // With `kinds`, the order and the cycles stay those of all references; only the cell values narrow.
        val allowed = kinds?.mapNotNullTo(HashSet()) { DependencyKind.fromValue(it) }
        val matrix = if (allowed == null) dsm.getMatrix()
        else DependencyAggregation.computeAdjacencyMatrix(orderedNodes, hierarchy) { DependencyFilters.weight(it, allowed) }

        val cells = mutableListOf<CellModel>()
        for (row in matrix.indices) {
            for (col in matrix[row].indices) {
                if (matrix[row][col] != 0) {
                    cells.add(CellModel(row, col, matrix[row][col]))
                }
            }
        }

        val nodeIndexMap = orderedNodes.withIndex().associate { (i, n) -> n to i }
        // Members in DSM order, so nodes[k] sits at nodePositions[k].
        val sccs = dsm.cycles.map { cycle ->
            val members = cycle.filter { it in nodeIndexMap }.sortedBy { nodeIndexMap.getValue(it) }
            StronglyConnectedComponentModel(members, members.map { nodeIndexMap.getValue(it) })
        }

        return OrderedAdjacencyMatrixModel(orderedNodes, cells, sccs)
    }

    /**
     * The ids of the display descendants of the members (down to types, not their members) that match [text]
     * themselves, in tree order; with [includePredecessors] also their display ancestors up to the member.
     */
    @SchemaMapping(typeName = "NodeSet")
    fun matchingDescendantIds(
        nodeSet: NodeSetModel,
        @Argument text: String,
        @Argument includePredecessors: Boolean = false,
    ): List<String> {
        val hierarchy = provider.hierarchy()
        val matcher = DependencyFilters.textMatcher(hierarchy, text) ?: return emptyList()
        val result = LinkedHashSet<String>()
        fun walk(node: INode, path: List<INode>) {
            if (JavaNodeKind.isTypeKind(node.kind)) return
            for (child in NodeController.displayChildren(hierarchy, node, compact = true)) {
                if (matcher.matches(child)) {
                    if (includePredecessors) path.forEach { result += it.identifier.toString() }
                    result += child.identifier.toString()
                }
                walk(child, path + child)
            }
        }
        for (member in nodeSet.nodeList.distinct()) walk(member, listOf(member))
        return result.toList()
    }

    /**
     * The members and their display descendants (down to types) that match [text], the first [limit] of them in tree
     * order with their display ancestors, as a tree whose top rows are the members. Siblings are in dependency
     * order, as [orderedAdjacencyMatrix] has them. A member inside another one is a row there, not a top row.
     */
    @SchemaMapping(typeName = "NodeSet")
    fun matchTree(nodeSet: NodeSetModel, @Argument text: String, @Argument limit: Int? = null): MatchTreeModel {
        val max = limit ?: DEFAULT_MATCH_LIMIT
        if (max !in 1..MAX_MATCH_LIMIT) {
            throw InvalidArgumentException("limit must be between 1 and $MAX_MATCH_LIMIT, was $max")
        }
        val hierarchy = provider.hierarchy()
        val matcher = DependencyFilters.textMatcher(hierarchy, text) ?: return MatchTreeModel(0, emptyList(), null)
        val folding = PackageFolding.of(hierarchy)

        // First the matches and the children that hold any, over the whole tree: the total needs every node.
        val holding = HashMap<INode, List<INode>>()
        var total = 0
        fun holds(node: INode): Boolean {
            val matches = matcher.matches(node)
            if (matches) total++
            if (JavaNodeKind.isTypeKind(node.kind)) return matches
            val children = folding.displayChildrenOf(node).map { it.node }.filter { holds(it) }
            if (children.isNotEmpty()) holding[node] = children
            return matches || children.isNotEmpty()
        }
        val members = nodeSet.nodeList.toSet()
        val tops = members.filter { member -> hierarchy.predecessorsOf(member).none { it in members } }
        val topsHolding = tops.filter { holds(it) }

        // Then the rows, until the limit; only the levels that are drawn are put in order.
        val rows = ArrayList<MatchRowModel>()
        var matched = 0
        fun add(level: List<INode>, all: () -> List<INode>, parentId: String?) {
            val ordered = if (level.size < 2) level else {
                val drawn = level.toSet()
                GraphAlgorithms.createDependencyStructureMatrix(all(), hierarchy).orderedNodes.filter { it in drawn }
            }
            for (node in ordered) {
                if (matched == max) return
                val matches = matcher.matches(node)
                if (matches) matched++
                rows += MatchRowModel(node, parentId, matches)
                holding[node]?.let { children ->
                    add(children, { folding.displayChildrenOf(node).map { it.node } }, node.identifier.toString())
                }
            }
        }
        add(topsHolding, { tops }, null)

        val term = text.trim()
        val hits = rows.filter { it.matches }.map { it.node }
        val best = hits.firstOrNull { PackageFolding.label(it, folding).equals(term, ignoreCase = true) }
            ?: hits.firstOrNull { PackageFolding.label(it, folding).startsWith(term, ignoreCase = true) }
            ?: hits.firstOrNull()
        return MatchTreeModel(total, rows, best?.identifier?.toString())
    }

    @SchemaMapping(typeName = "NodeSet")
    fun levelization(nodeSet: NodeSetModel): LevelizationModel {
        val levelization = GraphAlgorithms.levelize(nodeSet.nodeList, provider.hierarchy())
        fun rows(rows: List<List<INode>>) = rows.mapIndexed { index, nodes -> LevelModel(index, nodes) }
        return LevelizationModel(
            levels = rows(levelization.levels),
            tangles = levelization.tangles.map { TangleModel(it.level, it.members, rows(it.rows)) },
            feedbackDependencies = levelization.feedbackDependencies.map {
                FeedbackDependencyModel(it.from, it.to, it.aggregatedWeight, DependencySetModel(it.coreDependencies))
            },
        )
    }

    @SchemaMapping(typeName = "NodeSet")
    fun referencedNodes(nodeSet: NodeSetModel, @Argument includePredecessors: Boolean): NodeSetModel {
        return NodeSetModel(
            NodeController.collectReferencedNodes(provider.hierarchy(), nodeSet.nodeList, includePredecessors)
        )
    }

    @SchemaMapping(typeName = "NodeSet")
    fun referencingNodes(nodeSet: NodeSetModel, @Argument includePredecessors: Boolean): NodeSetModel {
        return NodeSetModel(
            NodeController.collectReferencingNodes(provider.hierarchy(), nodeSet.nodeList, includePredecessors)
        )
    }

    @SchemaMapping(typeName = "NodeSet")
    fun filterReferencedNodes(
        nodeSet: NodeSetModel,
        @Argument nodeIds: List<String>,
        @Argument nodesToConsider: NodesToConsider,
        @Argument includePredecessors: Boolean
    ): NodeSetModel {
        val hierarchy = provider.hierarchy()
        val targetSet = NodeController.expandNodes(hierarchy, nodeIds, nodesToConsider)
        val referenced = NodeController.collectReferencedNodes(hierarchy, nodeSet.nodeList, false)
            .filterTo(LinkedHashSet()) { it in targetSet }
        return NodeSetModel(NodeController.withOptionalPredecessors(hierarchy, referenced, includePredecessors))
    }

    @SchemaMapping(typeName = "NodeSet")
    fun filterReferencingNodes(
        nodeSet: NodeSetModel,
        @Argument nodeIds: List<String>,
        @Argument nodesToConsider: NodesToConsider,
        @Argument includePredecessors: Boolean
    ): NodeSetModel {
        val hierarchy = provider.hierarchy()
        val sourceSet = NodeController.expandNodes(hierarchy, nodeIds, nodesToConsider)
        val referencing = NodeController.collectReferencingNodes(hierarchy, nodeSet.nodeList, false)
            .filterTo(LinkedHashSet()) { it in sourceSet }
        return NodeSetModel(NodeController.withOptionalPredecessors(hierarchy, referencing, includePredecessors))
    }

    private companion object {
        const val DEFAULT_MATCH_LIMIT = 100

        /** Upper bound for `matchTree(limit:)`; the result is the head of the tree, not a page. */
        const val MAX_MATCH_LIMIT = 200
    }
}
