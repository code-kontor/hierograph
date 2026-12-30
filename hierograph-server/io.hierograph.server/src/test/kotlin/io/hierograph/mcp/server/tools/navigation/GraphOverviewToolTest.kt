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
package io.hierograph.mcp.server.tools.navigation

import io.hierograph.graphstore.jvm.store.GraphStore
import io.hierograph.graphstore.jvm.store.model.ArtifactInfo
import io.hierograph.graphstore.jvm.facts.ClassFacts
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.graphstore.jvm.store.model.Ref
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.mcp.server.tools.NodeRefFactory
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.server.mapping.GraphStoreToHierarchicalGraphModel
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

/** Verifies the stats, vocabularies and hierarchy of [GraphOverviewTool]. */
@Suppress("UNCHECKED_CAST")
class GraphOverviewToolTest {

    private val store = GraphStore().apply {
        registerArtifact(ArtifactInfo("billing-core", "billing-core", "billing-core"))
        applyClass(
            "billing-core",
            ClassFacts(
                "com.example.billing.Invoice", JavaNodeKind.CLASS, 0, emptyList(),
                classHash = "h",
            ),
            listOf(
                Ref("org.slf4j.Logger", DependencyKind.CALLS, count = 1),
                Ref("com.example.money.Money", DependencyKind.CALLS, count = 2),
            ),
        )
        applyClass("billing-core", ClassFacts("com.example.money.Money", JavaNodeKind.RECORD, 0, emptyList(), "m"), emptyList())
    }
    private val graphService = HierarchicalGraphService().also { it.seed(GraphStoreToHierarchicalGraphModel.build(store)) }
    private val overview = GraphOverviewTool(graphService, NodeRefFactory(graphService)).graphOverview()

    @Test
    fun `node counts include the modules and every node below the root`() {
        val stats = overview["stats"] as Map<String, Any?>
        val byKind = stats["nodes_by_kind"] as Map<String, Int>
        assertThat(byKind["java.module"]).isEqualTo(2) // billing-core and External Types
        assertThat(byKind["external.type"]).isEqualTo(1)
        assertThat(byKind["java.record"]).isEqualTo(1)
        assertThat(stats["total_nodes"]).isEqualTo(store.nodes().size)
        assertThat(byKind.values.sum()).isEqualTo(stats["total_nodes"])
    }

    @Test
    fun `the kinds vocabulary names external types`() {
        val structural = (overview["kinds"] as Map<String, Any?>)["structural"] as List<Map<String, Any?>>
        assertThat(structural.map { it["kind"] }).contains("java.module", "external.type")
    }

    @Test
    fun `the detail vocabulary lists the relationships the snapshot holds`() {
        val detail = (overview["relationships"] as Map<String, Any?>)["detail_level"] as List<Map<String, Any?>>
        assertThat(detail.map { it["kind"] }).contains("raises", "throws", "parameter_annotated_by")
    }

    @Test
    fun `module coupling counts only dependencies that cross the module boundary`() {
        val modules = (overview["hierarchy"] as List<Map<String, Any?>>).associateBy { it["name"] }
        // Invoice -> Money stays inside billing-core; Invoice -> Logger leaves it.
        assertThat(modules["billing-core"]!!["outgoing_dep_count"]).isEqualTo(1)
        assertThat(modules["billing-core"]!!["incoming_dep_count"]).isEqualTo(0)
        assertThat(modules["External Types"]!!["incoming_dep_count"]).isEqualTo(1)
    }

    @Test
    fun `a hierarchy entry carries id, name, kind and counts, not what every top-level entry shares`() {
        val module = (overview["hierarchy"] as List<Map<String, Any?>>).single { it["name"] == "billing-core" }
        assertThat(module.keys).containsExactly(
            "id", "name", "kind", "child_count", "descendant_type_count", "outgoing_dep_count", "incoming_dep_count",
        )
        assertThat(module["descendant_type_count"]).isEqualTo(2)
    }

    @Test
    fun `a paged hierarchy carries everything on the first page and only the rest of the hierarchy on the next`() {
        val tool = GraphOverviewTool(graphService, NodeRefFactory(graphService))
        val first = tool.graphOverview(limit = 1)
        assertThat(first.keys).contains("stats", "kinds", "relationships", "hierarchy", "summary", "model", "next_cursor")
        assertThat(first["summary"]).isEqualTo(mapOf("total" to 2, "returned" to 1, "truncated" to true))

        val second = tool.graphOverview(limit = 1, cursor = first["next_cursor"] as String)
        assertThat(second.keys).containsExactly("hierarchy", "summary")
        val names = listOf(first, second).flatMap { page -> (page["hierarchy"] as List<Map<String, Any?>>).map { it["name"] } }
        assertThat(names).containsExactlyInAnyOrder("billing-core", "External Types")
    }

    @Test
    fun `the model text names the camelCase parameters`() {
        val text = overview["model"].toString()
        assertThat(text).contains("sourceIds", "detailLevel").doesNotContain("source_ids", "detail_level")
    }
}
