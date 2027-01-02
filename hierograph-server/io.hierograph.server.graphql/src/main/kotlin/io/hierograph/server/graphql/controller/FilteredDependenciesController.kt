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
import io.hierograph.server.graphql.model.DependencyFilter
import io.hierograph.server.graphql.model.DependencyKindCount
import io.hierograph.server.graphql.model.DependencyPageModel
import io.hierograph.server.graphql.model.FilteredChildModel
import io.hierograph.server.graphql.model.FilteredDependenciesModel
import io.hierograph.server.graphql.model.NodeSelection
import io.hierograph.server.graphql.model.NodeType
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode
import org.springframework.graphql.data.method.annotation.Argument
import org.springframework.graphql.data.method.annotation.SchemaMapping
import org.springframework.stereotype.Controller

@Controller
class FilteredDependenciesController(private val provider: HierarchicalGraphProvider) {

    /** The dependencies of [model] that pass a second narrowing too, with the kinds both allow. */
    @SchemaMapping(typeName = "FilteredDependencies")
    fun filteredDependencies(
        model: FilteredDependenciesModel,
        @Argument nodeSelection: List<NodeSelection>,
        @Argument filter: DependencyFilter? = null,
    ): FilteredDependenciesModel {
        val narrowed = DependencySetController.narrowed(
            provider.hierarchy(), model.dependencyList, nodeSelection, filter,
        )
        val outer = model.kinds ?: return narrowed
        val kinds = narrowed.kinds?.let { outer intersect it } ?: outer
        // A dependency may have references of each filter's kinds, but none of a kind both allow.
        return FilteredDependenciesModel(
            narrowed.dependencyList.filter { DependencyFilters.weight(it, kinds) > 0 }, kinds,
        )
    }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun size(model: FilteredDependenciesModel): Int = model.dependencyList.size

    @SchemaMapping(typeName = "FilteredDependencies")
    fun references(model: FilteredDependenciesModel): Int =
        model.dependencyList.sumOf { DependencyFilters.weight(it, model.kinds) }

    /** The references per kind the filter allows, over the set; kinds with none left out, ordered by id. */
    @SchemaMapping(typeName = "FilteredDependencies")
    fun kindCounts(model: FilteredDependenciesModel): List<DependencyKindCount> =
        DependencyFilters.kindCounts(model.dependencyList, model.kinds)

    @SchemaMapping(typeName = "FilteredDependencies")
    fun dependencies(model: FilteredDependenciesModel): List<ICoreDependency> = model.dependencyList

    @SchemaMapping(typeName = "FilteredDependencies")
    fun dependencyPage(
        model: FilteredDependenciesModel,
        @Argument pageNumber: Int,
        @Argument pageSize: Int
    ): DependencyPageModel {
        return DependencySetController.createPage(model.dependencyList, pageNumber, pageSize)
    }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun filteredChildren(
        model: FilteredDependenciesModel,
        @Argument parentNode: String,
        @Argument parentNodeType: NodeType,
        @Argument compact: Boolean = false,
    ): List<INode> = DependencySetController.filteredChildrenOf(
        provider.hierarchy(), model.dependencyList, parentNode, parentNodeType, compact,
    )

    @SchemaMapping(typeName = "FilteredDependencies")
    fun filteredChildrenWithCounts(
        model: FilteredDependenciesModel,
        @Argument parentNode: String,
        @Argument parentNodeType: NodeType,
        @Argument compact: Boolean = false,
    ): List<FilteredChildModel> = DependencySetController.countedChildrenOf(
        provider.hierarchy(), model.dependencyList, parentNode, parentNodeType, compact,
    ) { DependencyFilters.weight(it, model.kinds) }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun filteredChildrenIds(
        model: FilteredDependenciesModel,
        @Argument parentNode: String,
        @Argument parentNodeType: NodeType,
        @Argument compact: Boolean = false,
    ): List<String> = filteredChildren(model, parentNode, parentNodeType, compact).map { it.identifier.toString() }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun nodes(
        model: FilteredDependenciesModel,
        @Argument nodeType: NodeType,
        @Argument includePredecessors: Boolean
    ): List<INode> {
        val nodes = extractNodes(model.dependencyList, nodeType)
        return if (includePredecessors) addPredecessors(nodes) else nodes.toList()
    }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun nodeIds(
        model: FilteredDependenciesModel,
        @Argument nodeType: NodeType,
        @Argument includePredecessors: Boolean
    ): List<String> {
        return nodes(model, nodeType, includePredecessors).map { it.identifier.toString() }
    }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun referencedNodes(
        model: FilteredDependenciesModel,
        @Argument nodeType: NodeType,
        @Argument includePredecessors: Boolean
    ): List<INode> {
        val hierarchy = provider.hierarchy()
        val baseNodes = extractNodes(model.dependencyList, nodeType)
        val referenced = mutableSetOf<INode>()
        for (node in baseNodes) {
            for (dep in hierarchy.accumulatedOutgoing(node)) {
                referenced.add(dep.to)
            }
        }
        return if (includePredecessors) addPredecessors(referenced) else referenced.toList()
    }

    @SchemaMapping(typeName = "FilteredDependencies")
    fun referencedNodeIds(
        model: FilteredDependenciesModel,
        @Argument nodeType: NodeType,
        @Argument includePredecessors: Boolean
    ): List<String> {
        return referencedNodes(model, nodeType, includePredecessors).map { it.identifier.toString() }
    }

    private fun extractNodes(deps: List<ICoreDependency>, nodeType: NodeType): Set<INode> {
        return when (nodeType) {
            NodeType.SOURCE -> deps.map { it.from }.toSet()
            NodeType.TARGET -> deps.map { it.to }.toSet()
        }
    }

    private fun addPredecessors(nodes: Set<INode>): List<INode> {
        val hierarchy = provider.hierarchy()
        val result = mutableSetOf<INode>()
        for (node in nodes) {
            result.add(node)
            result.addAll(hierarchy.predecessorsOf(node))
        }
        return result.toList()
    }
}
