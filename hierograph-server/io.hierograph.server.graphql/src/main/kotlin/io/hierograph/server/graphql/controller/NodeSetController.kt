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
import io.hierograph.server.graphql.model.DependencyDirection
import io.hierograph.server.graphql.model.DependencyEnds
import io.hierograph.server.graphql.model.DependencyFilter
import io.hierograph.server.graphql.model.DependencySetModel
import io.hierograph.server.graphql.model.FeedbackDependencyModel
import io.hierograph.server.graphql.model.LevelModel
import io.hierograph.server.graphql.model.LevelizationModel
import io.hierograph.server.graphql.model.MatchTreeModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.server.graphql.model.NodesToConsider
import io.hierograph.server.graphql.model.OrderedAdjacencyMatrixModel
import io.hierograph.server.graphql.model.SelfReferences
import io.hierograph.server.graphql.model.StronglyConnectedComponentModel
import io.hierograph.server.graphql.model.TangleModel
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.algorithms.DependencyAggregation
import io.hierograph.hierarchicalgraph.algorithms.GraphAlgorithms
import io.hierograph.hierarchicalgraph.model.api.INode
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
     * subtree holds the inner one's. [selfReferences] takes those inside the group too, or nothing else (#110).
     * In member order, each dependency once.
     */
    @SchemaMapping(typeName = "NodeSet")
    fun incomingDependencies(
        nodeSet: NodeSetModel,
        @Argument selfReferences: SelfReferences = SelfReferences.EXCLUDE,
    ): DependencySetModel {
        val hierarchy = provider.hierarchy()
        val group = nodeSet.nodeList.map { it.identifier }.toSet<Any>()
        return DependencySetModel(
            nodeSet.nodeList.distinct()
                .flatMap { hierarchy.accumulatedIncoming(it) }
                .filter { selfReferences.admits(NodeController.isWithin(hierarchy, it.from, group)) }
                .distinct(),
        )
    }

    /** The dependencies from the members' subtrees to outside all of them; the mirror image of [incomingDependencies]. */
    @SchemaMapping(typeName = "NodeSet")
    fun outgoingDependencies(
        nodeSet: NodeSetModel,
        @Argument selfReferences: SelfReferences = SelfReferences.EXCLUDE,
    ): DependencySetModel {
        val hierarchy = provider.hierarchy()
        val group = nodeSet.nodeList.map { it.identifier }.toSet<Any>()
        return DependencySetModel(
            nodeSet.nodeList.distinct()
                .flatMap { hierarchy.accumulatedOutgoing(it) }
                .filter { selfReferences.admits(NodeController.isWithin(hierarchy, it.to, group)) }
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
    fun matchTree(nodeSet: NodeSetModel, @Argument text: String, @Argument limit: Int? = null): MatchTreeModel =
        MatchTrees.search(provider.hierarchy(), text, limit, nodeSet.nodeList)

    /**
     * [matchTree] for a tree built from the members' dependencies: only the rows holding an end, on the side [ends]
     * names, of a dependency in one of the sets of [directions], each set narrowed by its filter. The tree of the
     * other ends starts at the root's children; the tree of the members' own ends at the members, which are rows
     * in the order given, also without a dependency.
     */
    @SchemaMapping(typeName = "NodeSet")
    fun matchDependencyTree(
        nodeSet: NodeSetModel,
        @Argument text: String,
        @Argument ends: DependencyEnds,
        @Argument directions: List<DependencyDirection>,
        @Argument incomingFilter: DependencyFilter? = null,
        @Argument outgoingFilter: DependencyFilter? = null,
        @Argument limit: Int? = null,
        @Argument selfReferences: SelfReferences = SelfReferences.EXCLUDE,
    ): MatchTreeModel {
        val hierarchy = provider.hierarchy()
        val own = ends == DependencyEnds.OWN
        val endpoints = HashSet<INode>()
        if (DependencyDirection.INCOMING in directions) {
            DependencyFilters.apply(hierarchy, incomingDependencies(nodeSet, selfReferences).dependencyList, incomingFilter)
                .mapTo(endpoints) { if (own) it.to else it.from }
        }
        if (DependencyDirection.OUTGOING in directions) {
            DependencyFilters.apply(hierarchy, outgoingDependencies(nodeSet, selfReferences).dependencyList, outgoingFilter)
                .mapTo(endpoints) { if (own) it.from else it.to }
        }
        val holding = NodeController.holding(hierarchy, endpoints)
        if (!own) {
            val tops = NodeController.displayChildren(hierarchy, hierarchy.rootNode, compact = true)
            return MatchTrees.search(hierarchy, text, limit, tops) { it in holding }
        }
        val members = nodeSet.nodeList.toSet()
        return MatchTrees.search(hierarchy, text, limit, nodeSet.nodeList, orderTops = false) {
            it in holding || it in members
        }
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
}
