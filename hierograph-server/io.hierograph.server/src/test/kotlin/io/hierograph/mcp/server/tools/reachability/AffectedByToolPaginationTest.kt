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
package io.hierograph.mcp.server.tools.reachability

import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.mcp.server.core.INodeRefFactory
import io.hierograph.server.graphservice.pagination.DataHashProvider
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

/**
 * Verifies that [AffectedByTool] is wired to pagination: paging through a blast radius, the
 * next-cursor lifecycle, and the structured cursor errors surfacing through the tool.
 *
 * Fixture: a target class with five distinct classes depending on it — an incoming blast radius
 * of five types at distance 1.
 */
class AffectedByToolPaginationTest {

    private lateinit var tool: AffectedByTool
    private var targetId = 0L
    private val dependerIds = mutableSetOf<Long>()

    @BeforeEach
    fun setup() {
        var nextId = 1L
        val nodeSource = { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        val depSource = { HierarchicalGraphModelFactory.createDependencySource(nextId++) }

        val graph = HierarchicalGraphModelFactory.createGraph()
        val root = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        val hierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)

        val pkg = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.PACKAGE }
        hierarchy.addChild(root, pkg)
        val target = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.CLASS }
        hierarchy.addChild(pkg, target)
        targetId = target.identifier as Long

        repeat(5) {
            val depender = HierarchicalGraphModelFactory.createNode(graph, nodeSource).also { it.kind = JavaNodeKind.CLASS }
            hierarchy.addChild(pkg, depender)
            HierarchicalGraphModelFactory.createCoreDependency(depender, target, "USES", depSource)
            dependerIds.add(depender.identifier as Long)
        }

        val model = HierarchicalGraphModel(graph, hierarchy)
        val graphService = HierarchicalGraphService().also { it.seed(model) }
        val dataHashProvider = DataHashProvider(graphService)
        tool = AffectedByTool(graphService, FakeNodeRefFactory(), dataHashProvider)
    }

    @Suppress("UNCHECKED_CAST")
    private fun resultIds(resp: Map<String, Any?>): List<Long> =
        (resp["results"] as List<Map<String, Any?>>).map { (it["node"] as Map<String, Any?>)["id"] as Long }

    @Suppress("UNCHECKED_CAST")
    private fun summary(resp: Map<String, Any?>): Map<String, Any?> = resp["summary"] as Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    private fun errorCode(resp: Map<String, Any?>): Any? = (resp["error"] as Map<String, Any?>)["code"]

    @Test
    fun `first page reports the true total and offers a next cursor`() {
        val resp = tool.affectedBy(targetId, "incoming", null, null, 2, null)
        assertThat(resultIds(resp)).hasSize(2)
        assertThat(summary(resp)["total"]).isEqualTo(5)
        assertThat(summary(resp)["returned"]).isEqualTo(2)
        assertThat(resp["next_cursor"]).isNotNull()
    }

    @Test
    fun `following the cursor enumerates every affected type exactly once`() {
        val seen = mutableListOf<Long>()
        var cursor: String? = null
        var pages = 0
        do {
            val resp = tool.affectedBy(targetId, "incoming", null, null, 2, cursor)
            seen.addAll(resultIds(resp))
            cursor = resp["next_cursor"] as String?
            pages++
        } while (cursor != null)

        assertThat(seen).containsExactlyInAnyOrderElementsOf(dependerIds)
        assertThat(seen).doesNotHaveDuplicates()
        assertThat(pages).isEqualTo(3) // 2 + 2 + 1
    }

    @Test
    fun `the last page omits next_cursor`() {
        var resp = tool.affectedBy(targetId, "incoming", null, null, 2, null)
        resp = tool.affectedBy(targetId, "incoming", null, null, 2, resp["next_cursor"] as String?)
        resp = tool.affectedBy(targetId, "incoming", null, null, 2, resp["next_cursor"] as String?)
        assertThat(resultIds(resp)).hasSize(1)
        assertThat(resp).doesNotContainKey("next_cursor")
    }

    @Test
    fun `a malformed cursor surfaces INVALID_CURSOR_FORMAT`() {
        val resp = tool.affectedBy(targetId, "incoming", null, null, 2, "!!nope!!")
        assertThat(errorCode(resp)).isEqualTo("INVALID_CURSOR_FORMAT")
    }

    @Test
    fun `changing direction mid-pagination surfaces STALE_CURSOR_QUERY`() {
        val first = tool.affectedBy(targetId, "incoming", null, null, 2, null)
        val cursor = first["next_cursor"] as String?
        val resp = tool.affectedBy(targetId, "outgoing", null, null, 2, cursor)
        assertThat(errorCode(resp)).isEqualTo("STALE_CURSOR_QUERY")
    }

    private class FakeNodeRefFactory : INodeRefFactory {
        override fun minimalNodeRef(node: INode) = linkedMapOf<String, Any?>("id" to node.identifier)
        override fun enrichedNodeRef(node: INode) = linkedMapOf<String, Any?>("id" to node.identifier)
        override fun primitiveRef(name: String) = linkedMapOf<String, Any?>("name" to name)
        override fun putSlimNode(
            nodes: MutableMap<String, Any>, id: Long, name: String?, fqn: String?, kind: String?
        ) {
        }

        override fun putSlimNode(nodes: MutableMap<String, Any>, node: INode) {}
        override fun countDescendantsByKind(node: INode, kinds: Set<*>) = 0
        override fun countDescendants(node: INode) = 0L
    }
}
