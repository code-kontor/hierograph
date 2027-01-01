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

import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.algorithms.GraphAlgorithms
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.server.graphql.model.MatchRowModel
import io.hierograph.server.graphql.model.MatchTreeModel
import io.hierograph.server.graphservice.PackageFolding

/** The text search in a tree a client draws: `NodeSet.matchTree` and `NodeSet.matchDependencyTree`. */
object MatchTrees {

    private const val DEFAULT_LIMIT = 100

    /** Upper bound for `limit`; the result is the head of the tree, not a page. */
    private const val MAX_LIMIT = 200

    /**
     * The rows that match [text] in the tree below [tops] (display children, down to types), the first [limit] of
     * them in tree order with the rows above them. [isRow] says which nodes the tree shows; a node it leaves out is
     * left out with everything below it. Siblings are in the dependency order of their whole level, and so are the
     * tops, unless [orderTops] is false: then they keep their order. A top inside another one is a row there.
     */
    fun search(
        hierarchy: IHierarchy,
        text: String,
        limit: Int?,
        tops: List<INode>,
        orderTops: Boolean = true,
        isRow: (INode) -> Boolean = { true },
    ): MatchTreeModel {
        val max = limit ?: DEFAULT_LIMIT
        if (max !in 1..MAX_LIMIT) {
            throw InvalidArgumentException("limit must be between 1 and $MAX_LIMIT, was $max")
        }
        val matcher = DependencyFilters.textMatcher(hierarchy, text) ?: return MatchTreeModel(0, emptyList(), null)
        val folding = PackageFolding.of(hierarchy)
        fun childrenOf(node: INode): List<INode> = folding.displayChildrenOf(node).map { it.node }

        // First the matches and the children that hold any, over the whole tree: the total needs every node.
        val matching = HashMap<INode, List<INode>>()
        var total = 0
        fun holdsMatch(node: INode): Boolean {
            val matches = matcher.matches(node)
            if (matches) total++
            if (JavaNodeKind.isTypeKind(node.kind)) return matches
            val children = childrenOf(node).filter { isRow(it) && holdsMatch(it) }
            if (children.isNotEmpty()) matching[node] = children
            return matches || children.isNotEmpty()
        }
        val all = tops.toSet()
        val outermost = all.filter { top -> hierarchy.predecessorsOf(top).none { it in all } }
        val topsMatching = outermost.filter { isRow(it) && holdsMatch(it) }

        // Then the rows, until the limit; only the levels that are drawn are put in order.
        fun ordered(level: List<INode>, whole: List<INode>): List<INode> {
            if (level.size < 2) return level
            val drawn = level.toSet()
            return GraphAlgorithms.createDependencyStructureMatrix(whole, hierarchy).orderedNodes.filter { it in drawn }
        }
        val rows = ArrayList<MatchRowModel>()
        var matched = 0
        fun add(level: List<INode>, parentId: String?) {
            for (node in level) {
                if (matched == max) return
                val matches = matcher.matches(node)
                if (matches) matched++
                rows += MatchRowModel(node, parentId, matches)
                if (matched == max) return
                matching[node]?.let { add(ordered(it, childrenOf(node)), node.identifier.toString()) }
            }
        }
        add(if (orderTops) ordered(topsMatching, outermost) else topsMatching, null)

        val term = text.trim()
        val hits = rows.filter { it.matches }.map { it.node }
        val best = hits.firstOrNull { PackageFolding.label(it, folding).equals(term, ignoreCase = true) }
            ?: hits.firstOrNull { PackageFolding.label(it, folding).startsWith(term, ignoreCase = true) }
            ?: hits.firstOrNull()
        return MatchTreeModel(total, rows, best?.identifier?.toString())
    }
}
