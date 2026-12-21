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
package io.hierograph.mcp.server.tools.ui

import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.mcp.server.instance.ServerInstance
import io.hierograph.mcp.server.web.UiEvents
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.server.graphservice.views.ViewRegistry
import io.hierograph.server.graphservice.views.ViewService
import io.hierograph.server.mapping.GraphStoreDependencySource
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.springframework.boot.info.BuildProperties
import org.springframework.boot.info.GitProperties
import org.springframework.context.support.StaticApplicationContext
import org.springframework.mock.env.MockEnvironment
import java.nio.file.Path

/** `dependency_view_link`: the Dependencies screen's URL for a dependency in the agent's terms (#78). */
@Suppress("UNCHECKED_CAST")
class DependencyViewLinkToolTest {

    @TempDir
    lateinit var tmp: Path

    /**
     * A module with packages p (classes a, b) and q (class c, with a method m):
     * a → c (calls 2, instantiates 1), b → c (extends 1), c → a (calls 1).
     */
    private val graph = HierarchicalGraphModelFactory.createGraph()
    private var nextId = 1L
    private fun node(kind: Any): INode =
        HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }.also { it.kind = kind }
    private val root = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
    private val hierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)
    private val module = node(JavaNodeKind.MODULE).also { hierarchy.addChild(root, it) }
    private val p = node(JavaNodeKind.PACKAGE).also { hierarchy.addChild(module, it) }
    private val q = node(JavaNodeKind.PACKAGE).also { hierarchy.addChild(module, it) }
    private val a = node(JavaNodeKind.CLASS).also { hierarchy.addChild(p, it) }
    private val b = node(JavaNodeKind.CLASS).also { hierarchy.addChild(p, it) }
    private val c = node(JavaNodeKind.CLASS).also { hierarchy.addChild(q, it) }
    private val m = node(JavaNodeKind.METHOD).also { hierarchy.addChild(c, it) }

    private fun depend(from: INode, to: INode, kinds: Map<DependencyKind, Int>) {
        val dep = HierarchicalGraphModelFactory.createCoreDependency(from, to, "USES") { GraphStoreDependencySource(kinds) }
        dep.weight = kinds.values.sum()
    }

    init {
        depend(a, c, mapOf(DependencyKind.CALLS to 2, DependencyKind.INSTANTIATES to 1))
        depend(b, c, mapOf(DependencyKind.EXTENDS to 1))
        depend(c, a, mapOf(DependencyKind.CALLS to 1))
    }

    private fun id(node: INode) = node.identifier as Long

    private val events = UiEvents()

    private fun tool(): DependencyViewLinkTool {
        val graphService = HierarchicalGraphService().also { it.seed(HierarchicalGraphModel(graph, hierarchy)) }
        val environment = MockEnvironment().apply { setProperty("hierograph.server.url", "http://localhost:9000/mcp") }
        val beans = StaticApplicationContext()
        val instance = ServerInstance(
            environment,
            graphService,
            beans.getBeanProvider(BuildProperties::class.java),
            beans.getBeanProvider(GitProperties::class.java),
        )
        val viewService = ViewService(graphService, ViewRegistry(tmp.resolve("project"), tmp.resolve("state")))
        return DependencyViewLinkTool(instance, graphService, viewService, events)
    }

    private fun summaryOf(response: Map<String, Any?>) = response["summary"] as Map<String, Any?>
    private fun errorCode(response: Map<String, Any?>) = (response["error"] as Map<String, Any?>)["code"]

    @Test
    fun `a target alone, what depends on it, the target selected, incoming`() {
        val response = tool().dependencyViewLink(null, id(c), null, null)

        assertThat(response["url"])
            .isEqualTo("http://localhost:9000/ui/?selected_ids=${id(c)}&dependency_direction=incoming")
        assertThat(response["view"]).isNull()
        val summary = summaryOf(response)
        assertThat(summary["weight"]).isEqualTo(4)
        assertThat(summary["type_pair_count"]).isEqualTo(2)
        assertThat(summary).doesNotContainKey("connected")
    }

    @Test
    fun `a source alone, what it uses, the source selected, outgoing, without the dependencies inside it`() {
        val response = tool().dependencyViewLink(id(module), null, null, null)

        assertThat(response["url"] as String).endsWith("?selected_ids=${id(module)}&dependency_direction=outgoing")
        assertThat(summaryOf(response)["weight"]).isEqualTo(0)

        val fromP = tool().dependencyViewLink(id(p), null, null, null)
        assertThat(summaryOf(fromP)["weight"]).isEqualTo(4)
        assertThat(summaryOf(fromP)["type_pair_count"]).isEqualTo(2)
    }

    @Test
    fun `both, the source selected, the target picked in Uses, the dependencies between them counted`() {
        val response = tool().dependencyViewLink(id(p), id(q), null, null)

        assertThat(response["url"] as String)
            .endsWith(
                "?selected_ids=${id(p)}&dependency_direction=outgoing&uses_pick_ids=${id(q)}" +
                    "&uses_ignored_ids=${id(module)}&uses_kept_ids=${id(q)}"
            )
        val summary = summaryOf(response)
        assertThat(summary["weight"]).isEqualTo(4)
        assertThat(summary["connected"]).isEqualTo(true)

        val back = summaryOf(tool().dependencyViewLink(id(b), id(a), null, null))
        assertThat(back["connected"]).isEqualTo(false)
        assertThat(back["weight"]).isEqualTo(0)
    }

    @Test
    fun `both, Uses filtered to the target, its top-level siblings ignored`() {
        val other = node(JavaNodeKind.MODULE).also { hierarchy.addChild(root, it) }

        val toModule = tool().dependencyViewLink(id(other), id(module), null, null)
        assertThat(toModule["url"] as String).endsWith("&uses_pick_ids=${id(module)}&uses_ignored_ids=${id(other)}")

        val toPackage = tool().dependencyViewLink(id(other), id(q), null, null)
        assertThat(toPackage["url"] as String).endsWith(
            "&uses_pick_ids=${id(q)}&uses_ignored_ids=${id(other)},${id(module)}&uses_kept_ids=${id(q)}"
        )
    }

    @Test
    fun `a node alone, both directions, the link names none, each direction counted`() {
        val response = tool().dependencyViewLink(null, null, null, null, id(p))

        assertThat(response["url"]).isEqualTo("http://localhost:9000/ui/?selected_ids=${id(p)}")
        val summary = summaryOf(response)
        assertThat(summary["incoming"]).isEqualTo(mapOf("weight" to 1, "type_pair_count" to 1))
        assertThat(summary["outgoing"]).isEqualTo(mapOf("weight" to 4, "type_pair_count" to 2))
        assertThat(summary["weight"]).isEqualTo(5)
        assertThat(summary["type_pair_count"]).isEqualTo(3)
        assertThat(summary).doesNotContainKey("connected")

        val calls = summaryOf(tool().dependencyViewLink(null, null, listOf("calls"), null, id(p)))
        assertThat(calls["incoming"]).isEqualTo(mapOf("weight" to 1, "type_pair_count" to 1))
        assertThat(calls["outgoing"]).isEqualTo(mapOf("weight" to 2, "type_pair_count" to 1))

        val member = tool().dependencyViewLink(null, null, null, null, id(m))
        assertThat(member["url"] as String).endsWith("?selected_ids=${id(c)}")
    }

    @Test
    fun `kinds narrow the link and the counts, unknown ones are reported`() {
        val response = tool().dependencyViewLink(null, id(c), listOf("calls", "teleports"), null)

        assertThat(response["url"] as String).endsWith("&dependency_kinds=calls")
        val summary = summaryOf(response)
        assertThat(summary["weight"]).isEqualTo(2)
        assertThat(summary["type_pair_count"]).isEqualTo(1)
        assertThat(summary["unknown_kinds"] as List<*>).containsExactly("teleports")
    }

    @Test
    fun `only unknown kinds are an error that lists the graph's kinds`() {
        val response = tool().dependencyViewLink(null, id(c), listOf("teleports"), null)

        assertThat(errorCode(response)).isEqualTo("INVALID_KIND")
        assertThat((response["error"] as Map<String, Any?>)["valid_kinds"] as List<*>)
            .containsExactly("calls", "extends", "instantiates")
    }

    @Test
    fun `a member is lifted to its type and reported`() {
        val response = tool().dependencyViewLink(null, id(m), null, null)

        assertThat(response["url"] as String).contains("selected_ids=${id(c)}&")
        assertThat(summaryOf(response)["lifted"] as List<*>)
            .containsExactly(mapOf("memberId" to id(m), "typeId" to id(c)))
    }

    @Test
    fun `no end, an unknown id, or one end inside the other are errors`() {
        assertThat(errorCode(tool().dependencyViewLink(null, null, null, null))).isEqualTo("INVALID_PARAMETER")
        assertThat(errorCode(tool().dependencyViewLink(424242L, null, null, null))).isEqualTo("NODE_NOT_FOUND")
        assertThat(errorCode(tool().dependencyViewLink(id(p), id(a), null, null))).isEqualTo("INVALID_PARAMETER")
        assertThat(errorCode(tool().dependencyViewLink(id(p), null, null, null, id(q)))).isEqualTo("INVALID_PARAMETER")
        assertThat(errorCode(tool().dependencyViewLink(null, null, null, null, 424242L))).isEqualTo("NODE_NOT_FOUND")
    }

    @Test
    fun `show sends the link after the UI's base to the open tabs, and says how many it reached`() {
        val response = tool().dependencyViewLink(null, id(c), null, true)

        assertThat(summaryOf(response)["shown_in_tabs"]).isEqualTo(0)
        assertThat(summaryOf(tool().dependencyViewLink(null, id(c), null, null))).doesNotContainKey("shown_in_tabs")
    }
}
