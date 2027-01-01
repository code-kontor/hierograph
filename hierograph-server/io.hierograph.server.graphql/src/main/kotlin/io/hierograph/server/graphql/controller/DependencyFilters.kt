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

import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.IGraph
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.NodeMetadata
import io.hierograph.server.graphql.model.DependencyFilter
import io.hierograph.server.graphql.model.DependencyKindCount
import io.hierograph.server.graphservice.PackageFolding
import io.hierograph.server.mapping.GraphStoreDependencySource
import java.util.Locale
import java.util.WeakHashMap

/**
 * The `DependencyFilter` of `filteredDependencies`: constraints on a dependency set by kind, by the names of its
 * endpoints and by ignored subtrees, with kept subtrees as exceptions below them. A kind filter also narrows the references a dependency counts with
 * ([weight]): a dependency with `calls 1, annotated_by 9` counts 1 reference under a filter for `calls`.
 */
object DependencyFilters {

    /** The longest `sourceText`, `targetText`, `matchingDescendantIds(text:)` or `matchTree(text:)` a request may give. */
    const val MAX_TEXT_LENGTH = 200

    /**
     * The kinds a filter allows: `null` for every kind (no `kinds`), otherwise the known kinds named, unknown ids
     * ignored. An empty set lets no dependency pass.
     */
    fun kindsOf(filter: DependencyFilter?): Set<DependencyKind>? =
        filter?.kinds?.mapNotNullTo(HashSet()) { DependencyKind.fromValue(it) }

    /** [dependency]'s references of the [kinds] allowed: its weight for every kind (`null`). */
    fun weight(dependency: ICoreDependency, kinds: Set<DependencyKind>?): Int {
        if (kinds == null) return dependency.weight
        var sum = 0
        for ((kind, count) in GraphStoreDependencySource.kindsOf(dependency)) if (kind in kinds) sum += count
        return sum
    }

    /**
     * The dependencies of [deps] that pass [filter], in their order: those with at least one of the allowed kinds,
     * whose source and target pass the text constraint of their side, and whose ends are not ignored on their side
     * ([SideMarks]). A blank text and an unknown mark constrain nothing. A text longer than [MAX_TEXT_LENGTH] is a
     * `BAD_REQUEST`.
     */
    fun apply(hierarchy: IHierarchy, deps: List<ICoreDependency>, filter: DependencyFilter?): List<ICoreDependency> {
        if (filter == null) return deps
        val kinds = kindsOf(filter)
        val sourceText = textMatcher(hierarchy, filter.sourceText)
        val targetText = textMatcher(hierarchy, filter.targetText)
        val sourceMarks = SideMarks.of(hierarchy, filter.ignoredSourceIds, filter.keptSourceIds)
        val targetMarks = SideMarks.of(hierarchy, filter.ignoredTargetIds, filter.keptTargetIds)
        if (kinds == null && sourceText == null && targetText == null && sourceMarks == null && targetMarks == null) {
            return deps
        }
        return deps.filter { dep ->
            (kinds == null || weight(dep, kinds) > 0) &&
                (sourceText == null || sourceText.passes(dep.from)) &&
                (targetText == null || targetText.passes(dep.to)) &&
                (sourceMarks == null || !sourceMarks.isIgnored(dep.from)) &&
                (targetMarks == null || !targetMarks.isIgnored(dep.to))
        }
    }

    /**
     * The references of [deps] per kind of [kinds] (every kind for `null`), kinds with none left out, ordered by
     * kind id.
     */
    fun kindCounts(deps: List<ICoreDependency>, kinds: Set<DependencyKind>?): List<DependencyKindCount> =
        GraphStoreDependencySource.kindsOf(deps).entries
            .filter { (kind, count) -> count > 0 && (kinds == null || kind in kinds) }
            .map { (kind, count) -> DependencyKindCount(kind.value, count) }
            .sortedBy { it.kind }

    private val kindsByGraph = WeakHashMap<IGraph, List<String>>()

    /** Every dependency kind id that occurs in [hierarchy]'s graph, ordered by id; computed once per graph. */
    fun dependencyKinds(hierarchy: IHierarchy): List<String> = synchronized(kindsByGraph) {
        kindsByGraph.getOrPut(hierarchy.coreGraph) {
            val found = java.util.EnumSet.noneOf(DependencyKind::class.java)
            for (node in hierarchy.coreGraph.nodes) {
                for (dep in node.outgoingCoreDependencies) {
                    for ((kind, count) in GraphStoreDependencySource.kindsOf(dep)) if (count > 0) found += kind
                }
            }
            found.map { it.value }.sorted()
        }
    }

    /** A matcher for [text], or `null` when it is absent or blank; a text longer than [MAX_TEXT_LENGTH] is rejected. */
    fun textMatcher(hierarchy: IHierarchy, text: String?): NodeTextMatcher? {
        if (text == null) return null
        if (text.length > MAX_TEXT_LENGTH) {
            throw InvalidArgumentException("A filter text has at most $MAX_TEXT_LENGTH characters, was ${text.length}")
        }
        return if (text.isBlank()) null else NodeTextMatcher(hierarchy, text)
    }
}

/**
 * The ignored and kept marks of one side of a dependency set. The nearest mark decides: an endpoint is ignored when
 * the nearest of it and its ancestors that carries a mark carries an ignored one; with a kept one, or with none, it
 * passes. A node in both lists counts as ignored. The lists need not be in any normal form; an id that names no node
 * (or is malformed) is no mark. Results are memoised per node, so one instance serves one request.
 */
class SideMarks private constructor(
    private val hierarchy: IHierarchy,
    private val ignored: Set<Any>,
    private val kept: Set<Any>,
) {

    private val decided = HashMap<INode, Boolean>()

    /** Whether [node] is ignored: the nearest mark at or above it is an ignored one. */
    fun isIgnored(node: INode): Boolean {
        decided[node]?.let { return it }
        val result = when (node.identifier) {
            in ignored -> true
            in kept -> false
            else -> hierarchy.parentOf(node)?.let { isIgnored(it) } ?: false
        }
        decided[node] = result
        return result
    }

    companion object {
        /** The marks of [ignoredIds] and [keptIds], or `null` when no ignored id names a node (nothing is ignored). */
        fun of(hierarchy: IHierarchy, ignoredIds: List<String>?, keptIds: List<String>?): SideMarks? {
            val ignored = identifiers(hierarchy, ignoredIds)
            if (ignored.isEmpty()) return null
            return SideMarks(hierarchy, ignored, identifiers(hierarchy, keptIds) - ignored)
        }

        private fun identifiers(hierarchy: IHierarchy, ids: List<String>?): Set<Any> =
            ids.orEmpty().mapNotNullTo(HashSet()) { id ->
                id.toLongOrNull()?.let { hierarchy.lookupNode(it)?.identifier }
            }
    }
}

/**
 * The node match of a text filter: a case-insensitive (root locale) substring test of the trimmed term against a
 * node's display text, and for a package or a type also against its qualified name. A module's qualified name is
 * its artifact coordinate, version included, so it is not matched: `0.4` would match every module. Results are
 * memoised per node, so one matcher serves one request.
 */
class NodeTextMatcher(private val hierarchy: IHierarchy, text: String) {

    private val term = text.trim().lowercase(Locale.ROOT)
    private val folding = PackageFolding.of(hierarchy)
    private val selfMatches = HashMap<INode, Boolean>()
    private val passing = HashMap<INode, Boolean>()

    /** Whether [node] matches the term itself. */
    fun matches(node: INode): Boolean = selfMatches.getOrPut(node) {
        contains(PackageFolding.label(node, folding)) ||
            ((node.kind == JavaNodeKind.PACKAGE || JavaNodeKind.isTypeKind(node.kind)) &&
                contains(NodeMetadata.getQualifiedName(node)))
    }

    /** Whether [node] passes: it or one of its ancestors below the root matches. */
    fun passes(node: INode): Boolean {
        passing[node]?.let { return it }
        val parent = hierarchy.parentOf(node)
        val result = parent != null && (matches(node) || passes(parent))
        passing[node] = result
        return result
    }

    private fun contains(value: String) = value.lowercase(Locale.ROOT).contains(term)
}
