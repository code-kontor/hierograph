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
package io.hierograph.mcp.server.tools.dependencyanalysis

import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.mcp.server.core.INodeRefFactory
import io.hierograph.server.graphservice.pagination.DataHashProvider
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

/**
 * Verifies the pagination + cost-class split of [PairwiseDependenciesTool]:
 *  - the global summary (cycles, SCCs, topological order, density) is computed over the whole node set
 *    and returned on the FIRST page only;
 *  - the edge list paginates, with `edge_sort` and `min_weight` shaping it without touching the summary
 *    analytics;
 *  - the standard structured cursor errors surface through the tool.
 *
 * Acyclic fixture (3 single-class packages, weighted package-level edges):
 *     pA → pB (weight 3),  pB → pC (weight 2),  pA → pC (weight 1)   // 3 edges, no cycle
 */
class PairwiseDependenciesPaginationTest {

    private lateinit var tool: PairwiseDependenciesTool
    private var pA = 0L
    private var pB = 0L
    private var pC = 0L
    private var rootId = 0L

    @BeforeEach
    fun setup() {
        var nextId = 1L
        val nodeSource = { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        val depSource = { HierarchicalGraphModelFactory.createDependencySource(nextId++) }

        val graph = HierarchicalGraphModelFactory.createGraph()
        val root = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        val hierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)
        rootId = root.identifier as Long

        fun pkgWithClass(): Pair<INode, INode> {
            val pkg = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.PACKAGE }
            hierarchy.addChild(root, pkg)
            val cls = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.CLASS }
            hierarchy.addChild(pkg, cls)
            return pkg to cls
        }

        val (packageA, a) = pkgWithClass()
        val (packageB, b) = pkgWithClass()
        val (packageC, c) = pkgWithClass()
        pA = packageA.identifier as Long
        pB = packageB.identifier as Long
        pC = packageC.identifier as Long

        // weighted class-level core deps → package-level aggregated weights
        HierarchicalGraphModelFactory.createCoreDependency(a, b, "USES", depSource).also { it.weight = 3 }
        HierarchicalGraphModelFactory.createCoreDependency(b, c, "USES", depSource).also { it.weight = 2 }
        HierarchicalGraphModelFactory.createCoreDependency(a, c, "USES", depSource).also { it.weight = 1 }

        tool = build(HierarchicalGraphModel(graph, hierarchy))
    }

    private fun build(model: HierarchicalGraphModel): PairwiseDependenciesTool {
        val graphService = HierarchicalGraphService().also { it.seed(model) }
        val dataHashProvider = DataHashProvider(graphService)
        return PairwiseDependenciesTool(graphService, FakeNodeRefFactory(), dataHashProvider)
    }

    // ── accessors ─────────────────────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun edges(resp: Map<String, Any?>): List<Map<String, Any?>> =
        resp["edges"] as List<Map<String, Any?>>

    private fun weights(resp: Map<String, Any?>): List<Int> = edges(resp).map { it["weight"] as Int }

    @Suppress("UNCHECKED_CAST")
    private fun summary(resp: Map<String, Any?>): Map<String, Any?> = resp["summary"] as Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    private fun errorCode(resp: Map<String, Any?>): Any? = (resp["error"] as Map<String, Any?>)["code"]

    // ── first-page cost-class split ─────────────────────────────────────────

    @Test
    fun `first page carries the global summary, nodes map, and topological order`() {
        val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, null, null)

        assertThat(resp).containsKeys("nodes", "summary", "edges")
        val s = summary(resp)
        assertThat(s["node_count"]).isEqualTo(3)
        assertThat(s["edge_count"]).isEqualTo(3)
        assertThat(s["total"]).isEqualTo(3)
        assertThat(s["has_cycles"]).isEqualTo(false)
        assertThat(s["density"]).isEqualTo(0.5) // 3 / (3*2)
        assertThat(s).containsKey("topological_order")
        @Suppress("UNCHECKED_CAST")
        assertThat(s["topological_order"] as List<Any?>).containsExactlyInAnyOrder(pA, pB, pC)
    }

    @Test
    fun `includeNodes=false leaves the nodes map out of the first page, and nothing else`() {
        val with = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, null, null)
        val without = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, null, null, includeNodes = false)
        assertThat(with).containsKey("nodes")
        assertThat(without).doesNotContainKey("nodes")
        assertThat(without["summary"]).isEqualTo(with["summary"])
        assertThat(without["edges"]).isEqualTo(with["edges"])
    }

    @Test
    fun `continuation page omits the summary and nodes map`() {
        val first = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, 2, null)
        assertThat(edges(first)).hasSize(2)
        assertThat(first["next_cursor"]).isNotNull()

        val second = tool.pairwiseDependencies(
            listOf(pA, pB, pC), null, null, 2, first["next_cursor"] as String?
        )
        assertThat(edges(second)).hasSize(1)
        // later pages carry the page counts, not the matrix analysis
        assertThat(summary(second)).containsOnlyKeys("total", "returned", "truncated")
        assertThat(summary(second)["total"]).isEqualTo(3)
        assertThat(summary(second)["returned"]).isEqualTo(1)
        assertThat(second).doesNotContainKey("nodes")
        assertThat(second).doesNotContainKey("next_cursor") // last page
    }

    @Test
    fun `following the cursor enumerates every edge exactly once`() {
        val seen = mutableListOf<Pair<Long, Long>>()
        var cursor: String? = null
        var pages = 0
        do {
            val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, 2, cursor)
            edges(resp).forEach { seen.add((it["from"] as Long) to (it["to"] as Long)) }
            cursor = resp["next_cursor"] as String?
            pages++
        } while (cursor != null)

        assertThat(seen).doesNotHaveDuplicates()
        assertThat(seen).containsExactlyInAnyOrder(pA to pB, pB to pC, pA to pC)
        assertThat(pages).isEqualTo(2) // 2 + 1
    }

    // ── edge_sort / min_weight shape the edge list, not the analytics ───────

    @Test
    fun `weight_desc orders edges heaviest first`() {
        val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), "weight_desc", null, null, null)
        assertThat(weights(resp)).containsExactly(3, 2, 1)
    }

    @Test
    fun `min_weight filters the edge list but leaves the summary analytics intact`() {
        val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), "weight_desc", 2, null, null)

        // edge list is filtered to weight >= 2
        assertThat(weights(resp)).containsExactly(3, 2)

        val s = summary(resp)
        assertThat(s["edge_count"]).isEqualTo(3)            // unfiltered count, drives density
        assertThat(s["total"]).isEqualTo(2) // post-filter total that paginates
        assertThat(s["density"]).isEqualTo(0.5)           // unchanged by min_weight
        assertThat(resp).doesNotContainKey("next_cursor") // both fit on one page
    }

    // ── cycle / SCC analysis over the whole set ─────────────────────────────

    @Test
    fun `a cycle is reported with has_cycles, an SCC, and no topological order`() {
        var nextId = 1L
        val nodeSource = { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        val depSource = { HierarchicalGraphModelFactory.createDependencySource(nextId++) }
        val graph = HierarchicalGraphModelFactory.createGraph()
        val root = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        val hierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)

        fun pkgWithClass(): Pair<INode, INode> {
            val pkg = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.PACKAGE }
            hierarchy.addChild(root, pkg)
            val cls = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.CLASS }
            hierarchy.addChild(pkg, cls)
            return pkg to cls
        }
        val (packageX, x) = pkgWithClass()
        val (packageY, y) = pkgWithClass()
        HierarchicalGraphModelFactory.createCoreDependency(x, y, "USES", depSource)
        HierarchicalGraphModelFactory.createCoreDependency(y, x, "USES", depSource) // back-edge → cycle
        val cyclicTool = build(HierarchicalGraphModel(graph, hierarchy))

        val resp = cyclicTool.pairwiseDependencies(
            listOf(packageX.identifier as Long, packageY.identifier as Long), null, null, null, null
        )

        val s = summary(resp)
        assertThat(s["has_cycles"]).isEqualTo(true)
        assertThat(s).doesNotContainKey("topological_order")
        @Suppress("UNCHECKED_CAST")
        val sccs = s["strongly_connected_components"] as List<List<Any?>>
        assertThat(sccs).hasSize(1)
        assertThat(sccs[0]).containsExactlyInAnyOrder(packageX.identifier, packageY.identifier)
    }

    // ── cursor errors + input validation ────────────────────────────────────

    @Test
    fun `changing min_weight mid-pagination surfaces STALE_CURSOR_QUERY`() {
        val first = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, 2, null)
        val cursor = first["next_cursor"] as String?
        // same node set, different min_weight → different query identity
        val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), null, 2, 2, cursor)
        assertThat(errorCode(resp)).isEqualTo("STALE_CURSOR_QUERY")
    }

    @Test
    fun `a malformed cursor surfaces INVALID_CURSOR_FORMAT`() {
        val resp = tool.pairwiseDependencies(listOf(pA, pB, pC), null, null, 2, "!!nope!!")
        assertThat(errorCode(resp)).isEqualTo("INVALID_CURSOR_FORMAT")
    }

    @Test
    fun `fewer than two nodes is rejected before any node lookup`() {
        val resp = tool.pairwiseDependencies(listOf(pA), null, null, null, null)
        assertThat(errorCode(resp)).isEqualTo("INPUT_TOO_SMALL")
    }

    @Test
    fun `duplicate and nested ids are rejected as overlapping subtrees`() {
        @Suppress("UNCHECKED_CAST")
        val duplicate = tool.pairwiseDependencies(listOf(pA, pB, pA), null, null, null, null)["error"] as Map<String, Any?>
        assertThat(duplicate["code"]).isEqualTo("INVALID_PARAMETER")
        assertThat(duplicate["duplicates"]).isEqualTo(listOf(pA))

        @Suppress("UNCHECKED_CAST")
        val nested = tool.pairwiseDependencies(listOf(rootId, pA), null, null, null, null)["error"] as Map<String, Any?>
        assertThat(nested["code"]).isEqualTo("INVALID_PARAMETER")
        assertThat(nested["nested"]).isEqualTo(listOf(mapOf("node" to pA, "inside" to rootId)))
    }

    @Test
    fun `exceeding the soft node cap is rejected before any node lookup`() {
        // size check precedes resolution, so non-existent ids are fine here
        val resp = tool.pairwiseDependencies((1L..1001L).toList(), null, null, null, null)
        assertThat(errorCode(resp)).isEqualTo("INPUT_TOO_LARGE")
        @Suppress("UNCHECKED_CAST")
        assertThat((resp["error"] as Map<String, Any?>)["max_nodes"]).isEqualTo(1000)
    }

    // ── test double ─────────────────────────────────────────────────────────

    private class FakeNodeRefFactory : INodeRefFactory {
        override fun minimalNodeRef(node: INode) = linkedMapOf<String, Any?>("id" to node.identifier)
        override fun enrichedNodeRef(node: INode) = linkedMapOf<String, Any?>("id" to node.identifier)
        override fun primitiveRef(name: String) = linkedMapOf<String, Any?>("name" to name)
        override fun putSlimNode(
            nodes: MutableMap<String, Any>, id: Long, name: String?, fqn: String?, kind: String?
        ) {
            nodes[id.toString()] = mapOf("id" to id)
        }

        override fun putSlimNode(nodes: MutableMap<String, Any>, node: INode) {
            nodes[node.identifier.toString()] = mapOf("id" to (node.identifier as Any))
        }

        override fun countDescendantsByKind(node: INode, kinds: Set<*>) = 0
        override fun countDescendants(node: INode) = 0L
    }
}
