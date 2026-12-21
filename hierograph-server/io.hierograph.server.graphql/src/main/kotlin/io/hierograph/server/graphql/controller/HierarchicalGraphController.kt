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

import io.hierograph.server.graphservice.NodeSearch
import io.hierograph.server.graphql.UnknownIds
import io.hierograph.server.graphql.model.DependencySetModel
import io.hierograph.server.graphql.model.NodePair
import io.hierograph.server.graphql.model.NodePairDependencyModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import org.springframework.graphql.data.method.annotation.Argument
import org.springframework.graphql.data.method.annotation.SchemaMapping
import org.springframework.stereotype.Controller

/**
 * Resolvers for the GraphQL `HierarchicalGraph` type, which is backed by a [IHierarchy] (the unit that
 * owns root, node lookup, and structural navigation).
 */
@Controller
class HierarchicalGraphController(private val nodeSearch: NodeSearch? = null) {

    /** Name search via the shared [NodeSearch] (same matching and ranking as `find_node`); see the schema. */
    @SchemaMapping(typeName = "HierarchicalGraph")
    fun findNodes(
        hierarchy: IHierarchy,
        @Argument name: String,
        @Argument kinds: List<String>?,
        @Argument limit: Int,
    ): List<INode> {
        if (limit !in 1..MAX_FIND_LIMIT) throw InvalidArgumentException("limit must be between 1 and $MAX_FIND_LIMIT, was $limit")
        if (name.isBlank()) throw InvalidArgumentException("name must not be blank")
        val search = nodeSearch ?: throw InvalidArgumentException("findNodes is not available: no search index is configured")
        val invalid = search.invalidKinds(kinds)
        if (invalid.isNotEmpty()) {
            throw InvalidArgumentException(
                "Unknown kind${if (invalid.size > 1) "s" else ""}: ${invalid.joinToString(", ") { "'$it'" }}. " +
                    "Valid kinds: ${search.validKindValues.joinToString(", ")}. " +
                    "Group aliases: ${search.validAliases.joinToString(", ")}."
            )
        }
        return search.search(name, kinds, limit)
    }

    /** Every dependency kind id of the graph, ordered by id: the vocabulary of the kind filter. */
    @SchemaMapping(typeName = "HierarchicalGraph")
    fun dependencyKinds(hierarchy: IHierarchy): List<String> = DependencyFilters.dependencyKinds(hierarchy)

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun identifier(hierarchy: IHierarchy): String = hierarchy.rootNode.identifier.toString()

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun rootNode(hierarchy: IHierarchy): INode = hierarchy.rootNode

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun node(hierarchy: IHierarchy, @Argument id: String): INode? = NodeController.lookup(hierarchy, id)

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun nodes(hierarchy: IHierarchy, @Argument ids: List<String>): NodeSetModel {
        val resolved = ids.mapNotNull { NodeController.lookup(hierarchy, it) }
        return NodeSetModel(resolved)
    }

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun dependency(hierarchy: IHierarchy, @Argument id: String): ICoreDependency? = lookupDependency(hierarchy, id)

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun dependencies(hierarchy: IHierarchy, @Argument ids: List<String>): DependencySetModel? {
        return DependencySetModel(ids.distinct().mapNotNull { lookupDependency(hierarchy, it) })
    }

    @SchemaMapping(typeName = "HierarchicalGraph")
    fun dependencySetForAggregatedDependency(
        hierarchy: IHierarchy,
        @Argument sourceNodeId: String,
        @Argument targetNodeId: String
    ): DependencySetModel? {
        val sourceNode = NodeController.lookup(hierarchy, sourceNodeId)
        val targetNode = NodeController.lookup(hierarchy, targetNodeId)
        if (sourceNode == null || targetNode == null) return null
        val aggregated = hierarchy.getAggregatedDependency(sourceNode, targetNode) ?: return null
        return DependencySetModel(aggregated.coreDependencies)
    }

    /**
     * Each pair's aggregated weight, source subtree into target subtree. An id that names no node leaves its
     * end `null` and is not reported: the client checks every pair itself (see the schema).
     */
    @SchemaMapping(typeName = "HierarchicalGraph")
    fun aggregatedDependencies(hierarchy: IHierarchy, @Argument pairs: List<NodePair>): List<NodePairDependencyModel> {
        if (pairs.size > MAX_NODE_PAIRS) {
            throw InvalidArgumentException("At most $MAX_NODE_PAIRS pairs, was ${pairs.size}")
        }
        return pairs.map { pair ->
            val source = hierarchy.lookupNode(NodeController.nodeId(pair.sourceId))
            val target = hierarchy.lookupNode(NodeController.nodeId(pair.targetId))
            val weight = if (source == null || target == null) 0
            else hierarchy.getAggregatedDependency(source, target)?.aggregatedWeight ?: 0
            NodePairDependencyModel(pair.sourceId, pair.targetId, source, target, weight)
        }
    }

    /** The dependency named by [id], or `null`; an id that names no dependency is reported to [UnknownIds]. */
    private fun lookupDependency(hierarchy: IHierarchy, id: String): ICoreDependency? =
        findCoreDependencyById(hierarchy, id) ?: null.also { UnknownIds.dependency(id) }

    companion object {
        /** Upper bound for `findNodes(limit:)`; the result is a top-N, not a page. */
        const val MAX_FIND_LIMIT = 200

        /** Upper bound for `aggregatedDependencies(pairs:)`. */
        const val MAX_NODE_PAIRS = 1000

        fun coreDependencyId(dep: ICoreDependency): String =
            "${dep.from.identifier}_${dep.to.identifier}_${dep.type}"

        /**
         * The core dependency named by [id] (see [coreDependencyId]), or `null` when there is none. The id
         * names both endpoints, so this looks only at the source's outgoing dependencies. Handles contain no
         * `_`, so the first two separate the endpoints and the rest is the type. A malformed id is a
         * `BAD_REQUEST`.
         */
        fun findCoreDependencyById(hierarchy: IHierarchy, id: String): ICoreDependency? {
            val parts = id.split('_', limit = 3)
            val from = parts.getOrNull(0)?.toLongOrNull()
            val to = parts.getOrNull(1)?.toLongOrNull()
            if (parts.size != 3 || from == null || to == null) {
                throw InvalidArgumentException("Invalid dependency id '$id': expected <source id>_<target id>_<type>")
            }
            val type = parts[2]
            return hierarchy.lookupNode(from)?.let { hierarchy.outgoingOf(it) }
                ?.firstOrNull { it.to.identifier == to && it.type == type }
        }
    }
}
