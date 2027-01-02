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
package io.hierograph.server.graphql.model

import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode

data class NodeSetModel(val nodeList: List<INode>)

/**
 * The rows a text search in a tree found: [total] matching rows, and the first of them with their display ancestors
 * in [rows], in tree order. [bestId] is the best match among [rows], `null` without matches.
 */
data class MatchTreeModel(val total: Int, val rows: List<MatchRowModel>, val bestId: String?)

/** A row of a [MatchTreeModel]: [parentId] is the row above it there, [matches] is false for a mere ancestor. */
data class MatchRowModel(val node: INode, val parentId: String?, val matches: Boolean)

data class DependencySetModel(val dependencyList: List<ICoreDependency>)

/**
 * A dependency set narrowed by `filteredDependencies`. [kinds] are the kinds its filter allows (`null` for every
 * kind): the aggregates count only the references of those kinds.
 */
data class FilteredDependenciesModel(
    val dependencyList: List<ICoreDependency>,
    val kinds: Set<DependencyKind>? = null,
)

/** `FilteredChild`: a child of a filtered set's drill-down and the dependencies with an end in its subtree. */
data class FilteredChildModel(val node: INode, val dependencies: Int, val references: Int)

data class CellModel(val row: Int, val column: Int, val value: Int)

class StronglyConnectedComponentModel(
    private val hgNodes: List<INode>,
    val nodePositions: List<Int>
) {
    val nodes: List<INode> get() = hgNodes
    val nodeIds: List<String> get() = hgNodes.map { it.identifier.toString() }
}

data class OrderedAdjacencyMatrixModel(
    val orderedNodes: List<INode>,
    val cells: List<CellModel>,
    val stronglyConnectedComponents: List<StronglyConnectedComponentModel>
)

/** `Levelization`: the rows bottom first, the tangles, the feedback dependencies heaviest first. */
data class LevelizationModel(
    val levels: List<LevelModel>,
    val tangles: List<TangleModel>,
    val feedbackDependencies: List<FeedbackDependencyModel>
)

data class LevelModel(val index: Int, val nodes: List<INode>)

data class TangleModel(val level: Int, val nodes: List<INode>, val rows: List<LevelModel>)

data class FeedbackDependencyModel(
    val sourceNode: INode,
    val targetNode: INode,
    val weight: Int,
    val dependencies: DependencySetModel
)

data class MapEntryModel(val key: String, val value: String?)

data class PageInfoModel(
    val pageNumber: Int,
    val maxPages: Int,
    val pageSize: Int,
    val totalCount: Int
)

data class DependencyPageModel(
    val pageInfo: PageInfoModel,
    val dependencies: List<ICoreDependency>
)

data class NodeSelection(
    val selectedNodeIds: List<String>,
    val selectedNodesType: NodeType
)

/** `DependencyFilter`: constraints on a dependency set in addition to a node selection; absent fields don't constrain. */
data class DependencyFilter(
    val kinds: List<String>? = null,
    val sourceText: String? = null,
    val targetText: String? = null,
    val ignoredSourceIds: List<String>? = null,
    val keptSourceIds: List<String>? = null,
    val ignoredTargetIds: List<String>? = null,
    val keptTargetIds: List<String>? = null,
)

/** `NodePair`: a dependency's ends by id, each standing for its subtree. */
data class NodePair(
    val sourceId: String,
    val targetId: String
)

/** `NodePairDependency`: a pair's ends (`null` when an id names no node) and its aggregated weight. */
data class NodePairDependencyModel(
    val sourceId: String,
    val targetId: String,
    val sourceNode: INode?,
    val targetNode: INode?,
    val weight: Int
)

enum class NodeType {
    SOURCE, TARGET
}

/** The side of a selection's dependencies a tree shows: the selection's `OWN` ends, or the `OTHER` ones. */
enum class DependencyEnds {
    OWN, OTHER
}

/** Into a selection's subtree from outside it, or out of it. */
enum class DependencyDirection {
    INCOMING, OUTGOING
}

/**
 * What a selection's dependency sets do with its self-references, the dependencies with both ends in it: leave
 * them out, take them too, or hold nothing else.
 */
enum class SelfReferences {
    EXCLUDE, INCLUDE, ONLY;

    /** Whether a dependency of the selection belongs to the set; [inside]: its far end lies in the selection too. */
    fun admits(inside: Boolean): Boolean = when (this) {
        EXCLUDE -> !inside
        INCLUDE -> true
        ONLY -> inside
    }
}

enum class NodesToConsider {
    SELF, SELF_AND_CHILDREN, SELF_AND_SUCCESSORS
}

/** How many of a dependency's references are of one kind (`calls`, `extends`, `has_type`, …). */
data class DependencyKindCount(val kind: String, val count: Int)
