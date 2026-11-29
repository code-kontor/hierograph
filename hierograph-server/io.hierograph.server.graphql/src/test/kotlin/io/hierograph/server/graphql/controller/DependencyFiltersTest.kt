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

import io.hierograph.graphstore.jvm.archive.model.DependencyKind
import io.hierograph.graphstore.jvm.archive.model.DependencyKind.CALLS
import io.hierograph.graphstore.jvm.archive.model.DependencyKind.HAS_TYPE
import io.hierograph.graphstore.jvm.archive.model.DependencyKind.INSTANTIATES
import io.hierograph.graphstore.jvm.archive.model.DependencyKind.PARAMETER_TYPE
import io.hierograph.graphstore.jvm.archive.model.DependencyKind.RETURNS
import io.hierograph.graphstore.jvm.archive.model.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.DefaultNodeSource
import io.hierograph.hierarchicalgraph.model.HGCoreDependency
import io.hierograph.hierarchicalgraph.model.HGGraphFactory
import io.hierograph.hierarchicalgraph.model.HGNode
import io.hierograph.hierarchicalgraph.model.Hierarchy
import io.hierograph.hierarchicalgraph.model.HierarchyFactory
import io.hierograph.server.graphql.HierarchicalGraphProvider
import io.hierograph.server.graphql.model.DependencyFilter
import io.hierograph.server.graphql.model.DependencyKindCount
import io.hierograph.server.graphql.model.FilteredDependenciesModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.server.graphql.model.NodeType
import io.hierograph.server.mapping.GraphStoreDependencySource
import io.hierograph.server.mapping.GraphStoreNodeSource
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

/**
 * `filteredDependencies(filter:)`, `kindCounts`, `dependencyKinds`, `orderedAdjacencyMatrix(kinds:)` and
 * `matchingDescendantIds`: the dependency filters, on the worked example of the dependency filters specification.
 */
class DependencyFiltersTest {

    /**
     * ```
     * root ├ module billing-core ├ com.example.billing (Invoice, Invoice$Line, Ledger)
     *      │                     └ com.example.money (Money)
     *      └ External Types ├ java › java.math (BigDecimal)
     *                       └ org › org.slf4j (Logger)
     * ```
     */
    private class Example {
        val graph = HGGraphFactory.createHGGraph()
        private var nextId = 1L
        val root: HGNode = HGGraphFactory.createNode(graph) { DefaultNodeSource(identifier = nextId++) }
        val hierarchy: Hierarchy = HierarchyFactory.createHierarchy(graph, root)
        private fun add(parent: HGNode, kind: Any, name: String, fqn: String): HGNode =
            HGGraphFactory.createNode(graph) { GraphStoreNodeSource(nextId++, name, fqn, fqn) }.also {
                it.kind = kind
                HierarchyFactory.addChild(hierarchy, parent, it)
            }
        private fun depend(from: HGNode, to: HGNode, vararg kinds: Pair<DependencyKind, Int>): HGCoreDependency =
            HGGraphFactory.createCoreDependency(from, to, "DEPENDS_ON") { GraphStoreDependencySource(mapOf(*kinds)) }
                .also { it.weight = kinds.sumOf { (_, count) -> count } }

        val module = add(root, JavaNodeKind.MODULE, "billing-core", "com.example:billing-core:1.4.0")
        val billing = add(module, JavaNodeKind.PACKAGE, "com.example.billing", "com.example.billing")
        val invoice = add(billing, JavaNodeKind.CLASS, "Invoice", "com.example.billing.Invoice")
        val line = add(billing, JavaNodeKind.CLASS, "Invoice\$Line", "com.example.billing.Invoice\$Line")
        val ledger = add(billing, JavaNodeKind.CLASS, "Ledger", "com.example.billing.Ledger")
        val moneyPackage = add(module, JavaNodeKind.PACKAGE, "com.example.money", "com.example.money")
        val money = add(moneyPackage, JavaNodeKind.CLASS, "Money", "com.example.money.Money")
        val external = add(root, "external.group", "External Types", "")
        val java = add(external, JavaNodeKind.PACKAGE, "java", "java")
        val javaMath = add(java, JavaNodeKind.PACKAGE, "math", "java.math")
        val bigDecimal = add(javaMath, JavaNodeKind.EXTERNAL_TYPE, "BigDecimal", "java.math.BigDecimal")
        val org = add(external, JavaNodeKind.PACKAGE, "org", "org")
        val slf4j = add(org, JavaNodeKind.PACKAGE, "slf4j", "org.slf4j")
        val logger = add(slf4j, JavaNodeKind.EXTERNAL_TYPE, "Logger", "org.slf4j.Logger")

        val d1 = depend(invoice, money, CALLS to 4, HAS_TYPE to 1, PARAMETER_TYPE to 2)
        val d2 = depend(invoice, bigDecimal, CALLS to 3, RETURNS to 1)
        val d3 = depend(line, money, HAS_TYPE to 1, INSTANTIATES to 1)
        val d4 = depend(ledger, logger, CALLS to 5, HAS_TYPE to 1)
        val d5 = depend(ledger, money, PARAMETER_TYPE to 1)
    }

    private val example = Example()
    private val provider = HierarchicalGraphProvider { example.hierarchy }
    private val nodeSets = NodeSetController(provider)
    private val sets = DependencySetController(provider)
    private val filtered = FilteredDependenciesController(provider)

    private val outgoing = nodeSets.outgoingDependencies(NodeSetModel(listOf(example.billing)))

    private fun id(node: HGNode) = node.identifier.toString()

    private fun outgoing(filter: DependencyFilter?): FilteredDependenciesModel =
        sets.filteredDependencies(outgoing, emptyList(), filter)

    private fun sizeAndReferences(filter: DependencyFilter?) = outgoing(filter).let {
        filtered.size(it) to filtered.references(it)
    }

    private val s1 = DependencyFilter(kinds = listOf("calls", "instantiates"))
    private val s2 = s1.copy(ignoredSourceIds = listOf(id(example.ledger)))
    private val s3 = s2.copy(ignoredTargetIds = listOf(id(example.java)))

    private fun targetMarks(ignored: List<HGNode>, kept: List<HGNode> = emptyList()) =
        DependencyFilter(ignoredTargetIds = ignored.map(::id), keptTargetIds = kept.map(::id).ifEmpty { null })

    @Test
    fun `A1 without a filter the set is the whole outgoing set`() {
        assertThat(sizeAndReferences(null)).isEqualTo(5 to 20)
        // Neutral filter: no field, no constraint.
        assertThat(sizeAndReferences(DependencyFilter())).isEqualTo(5 to 20)
    }

    @Test
    fun `A2 a kind filter keeps the dependencies with one of the kinds and counts only their references`() {
        val result = outgoing(s1)
        assertThat(filtered.size(result) to filtered.references(result)).isEqualTo(4 to 13)
        assertThat(result.dependencyList).doesNotContain(example.d5)
        // Dependency.weight stays a fact of the graph.
        assertThat(example.d1.weight).isEqualTo(7)
    }

    @Test
    fun `A3 and A4 ignored nodes narrow further`() {
        assertThat(sizeAndReferences(s2)).isEqualTo(3 to 8)
        assertThat(sizeAndReferences(s3)).isEqualTo(2 to 5)
        assertThat(outgoing(s3).dependencyList).containsExactly(example.d1, example.d3)
    }

    @Test
    fun `A5 the children at the root count the filtered references`() {
        val children = filtered.filteredChildrenWithCounts(outgoing(s3), id(example.root), NodeType.TARGET, compact = true)
        assertThat(children.map { Triple(it.node, it.dependencies, it.references) })
            .containsExactly(Triple(example.module, 2, 5))
    }

    @Test
    fun `A6 kind counts without a kind filter are the facets of the other constraints`() {
        val result = outgoing(s3.copy(kinds = null))
        assertThat(filtered.kindCounts(result)).containsExactly(
            DependencyKindCount("calls", 4),
            DependencyKindCount("has_type", 2),
            DependencyKindCount("instantiates", 1),
            DependencyKindCount("parameter_type", 2),
        )
        // Under a kind filter, only the allowed kinds; their sum is `references`.
        val narrowed = outgoing(s3)
        assertThat(filtered.kindCounts(narrowed))
            .containsExactly(DependencyKindCount("calls", 4), DependencyKindCount("instantiates", 1))
        assertThat(filtered.kindCounts(narrowed).sumOf { it.count }).isEqualTo(filtered.references(narrowed))
    }

    @Test
    fun `A7 to A10 the nearest mark decides`() {
        // M1: everything below External Types is ignored.
        assertThat(sizeAndReferences(targetMarks(listOf(example.external)))).isEqualTo(3 to 10)
        // M2: java.math is kept below the ignored External Types.
        assertThat(sizeAndReferences(targetMarks(listOf(example.external), listOf(example.javaMath))))
            .isEqualTo(4 to 14)
        // M3: BigDecimal's own mark is nearer than the kept java.
        assertThat(sizeAndReferences(targetMarks(listOf(example.external, example.bigDecimal), listOf(example.java))))
            .isEqualTo(3 to 10)
        // M4: a kept mark without an ignored one above it changes nothing.
        assertThat(sizeAndReferences(DependencyFilter(keptTargetIds = listOf(id(example.java))))).isEqualTo(5 to 20)
    }

    @Test
    fun `A11 an id in both lists counts as ignored`() {
        assertThat(sizeAndReferences(targetMarks(listOf(example.java), listOf(example.java)))).isEqualTo(4 to 16)
    }

    @Test
    fun `A12 a type can be ignored`() {
        assertThat(sizeAndReferences(targetMarks(listOf(example.money)))).isEqualTo(2 to 10)
    }

    @Test
    fun `A13 marks that name no node, or lie outside the set, have no effect`() {
        assertThat(sizeAndReferences(DependencyFilter(ignoredTargetIds = listOf("999999", "x")))).isEqualTo(5 to 20)
        assertThat(sizeAndReferences(DependencyFilter(ignoredSourceIds = listOf(id(example.money))))).isEqualTo(5 to 20)
        assertThat(sizeAndReferences(DependencyFilter(ignoredTargetIds = emptyList(), keptTargetIds = emptyList())))
            .isEqualTo(5 to 20)
    }

    @Test
    fun `A14 text matching is case-insensitive and passes everything below a matching node`() {
        assertThat(sizeAndReferences(DependencyFilter(sourceText = "INVOICE"))).isEqualTo(3 to 13)
        assertThat(outgoing(DependencyFilter(sourceText = "INVOICE")).dependencyList)
            .isEqualTo(outgoing(DependencyFilter(sourceText = "invoice")).dependencyList)
        // The module's display text matches; its coordinate is not matched.
        assertThat(sizeAndReferences(DependencyFilter(sourceText = "billing-core")).first).isEqualTo(5)
        assertThat(sizeAndReferences(DependencyFilter(sourceText = "1.4.0")).first).isEqualTo(0)
        assertThat(outgoing(DependencyFilter(targetText = "money")).dependencyList)
            .containsExactly(example.d1, example.d3, example.d5)
        // A blank text constrains nothing; a long one is rejected.
        assertThat(sizeAndReferences(DependencyFilter(sourceText = "  ")).first).isEqualTo(5)
        assertThatThrownBy { outgoing(DependencyFilter(targetText = "x".repeat(201))) }
            .isInstanceOf(InvalidArgumentException::class.java)
    }

    @Test
    fun `A15 an empty kind list lets nothing pass, unknown kind ids are ignored`() {
        assertThat(sizeAndReferences(DependencyFilter(kinds = emptyList()))).isEqualTo(0 to 0)
        assertThat(outgoing(DependencyFilter(kinds = listOf("calls", "no_such_kind"))).dependencyList)
            .isEqualTo(outgoing(DependencyFilter(kinds = listOf("calls"))).dependencyList)
    }

    @Test
    fun `matching descendants of the selection`() {
        val selection = NodeSetModel(listOf(example.billing))
        assertThat(nodeSets.matchingDescendantIds(selection, "line", false)).containsExactly(id(example.line))
        assertThat(nodeSets.matchingDescendantIds(selection, "line", true))
            .containsExactly(id(example.billing), id(example.line))
        assertThat(nodeSets.matchingDescendantIds(selection, " ", true)).isEmpty()
        // Down from a module: the matching package, whose types are found by their qualified names too.
        assertThat(nodeSets.matchingDescendantIds(NodeSetModel(listOf(example.module)), "money", false))
            .containsExactly(id(example.moneyPackage), id(example.money))
    }

    @Test
    fun `the matrix under a kind filter keeps its order and narrows its cells`() {
        val set = NodeSetModel(listOf(example.billing, example.moneyPackage, example.external))
        val all = nodeSets.orderedAdjacencyMatrix(set)
        val returns = nodeSets.orderedAdjacencyMatrix(set, listOf("returns"))
        assertThat(returns.orderedNodes).isEqualTo(all.orderedNodes)
        val index = returns.orderedNodes.withIndex().associate { (i, n) -> n to i }
        assertThat(returns.cells.map { Triple(it.row, it.column, it.value) })
            .containsExactly(Triple(index.getValue(example.billing), index.getValue(example.external), 1))
    }

    @Test
    fun `the kinds of the graph, ordered by id`() {
        assertThat(HierarchicalGraphController().dependencyKinds(example.hierarchy))
            .containsExactly("calls", "has_type", "instantiates", "parameter_type", "returns")
    }

    @Test
    fun `invariants - kinds partition references, kind counts add up, children add up, monotony`() {
        val all = outgoing(null)
        val total = filtered.references(all)
        val kinds = HierarchicalGraphController().dependencyKinds(example.hierarchy)
        assertThat(kinds.sumOf { filtered.references(outgoing(DependencyFilter(kinds = listOf(it)))) }).isEqualTo(total)
        assertThat(filtered.kindCounts(all).sumOf { it.count }).isEqualTo(total)

        val steps = listOf(null, s1, s2, s3).map { sizeAndReferences(it) }
        steps.zipWithNext().forEach { (before, after) ->
            assertThat(after.first).isLessThanOrEqualTo(before.first)
            assertThat(after.second).isLessThanOrEqualTo(before.second)
        }

        // Adding a kept id never decreases the set.
        val ignoredExternal = targetMarks(listOf(example.external))
        val keptJava = targetMarks(listOf(example.external), listOf(example.java))
        assertThat(sizeAndReferences(keptJava).first).isGreaterThanOrEqualTo(sizeAndReferences(ignoredExternal).first)
        assertThat(sizeAndReferences(keptJava).second).isGreaterThanOrEqualTo(sizeAndReferences(ignoredExternal).second)
        // Kept alone is neutral; ignoring a node and keeping each of its children cancel.
        assertThat(sizeAndReferences(DependencyFilter(keptTargetIds = listOf(id(example.module))))).isEqualTo(5 to 20)
        assertThat(sizeAndReferences(targetMarks(listOf(example.external), listOf(example.java, example.org))))
            .isEqualTo(5 to 20)
        assertThat(sizeAndReferences(targetMarks(listOf(example.module), listOf(example.billing, example.moneyPackage))))
            .isEqualTo(5 to 20)

        for (filter in listOf(null, s1, s2, s3, ignoredExternal, keptJava)) {
            val result = outgoing(filter)
            for (parent in listOf(example.root, example.module, example.external)) {
                val children = filtered.filteredChildrenWithCounts(result, id(parent), NodeType.TARGET, compact = true)
                val below = result.dependencyList.filter { NodeController.isWithin(example.hierarchy, it.to, setOf(parent.identifier)) }
                assertThat(children.sumOf { it.dependencies }).isEqualTo(below.size)
                assertThat(children.sumOf { it.references }).isEqualTo(below.sumOf { DependencyFilters.weight(it, result.kinds) })
            }
        }
    }
}
