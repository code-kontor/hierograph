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
package io.hierograph.mcp.server.tools

import io.hierograph.graphstore.jvm.store.GraphStore
import io.hierograph.graphstore.jvm.store.model.ArtifactInfo
import io.hierograph.graphstore.jvm.facts.ClassFacts
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.graphstore.jvm.facts.MemberFacts
import io.hierograph.graphstore.jvm.facts.MemberModifiers
import io.hierograph.graphstore.jvm.facts.TypeModifiers
import io.hierograph.hierarchicalgraph.model.api.NodeHandle
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.server.graphservice.TestArtifacts
import io.hierograph.server.mapping.GraphStoreToHierarchicalGraphModel
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

/**
 * Verifies the enriched NodeRef: counts for containers and types, and the modifiers the GraphStore keeps
 * for types and members.
 */
class NodeRefFactoryTest {

    private val store = GraphStore().apply {
        registerArtifact(ArtifactInfo("billing-core", "billing-core", "billing-core"))
        registerArtifact(ArtifactInfo(TestArtifacts.key("billing-core"), TestArtifacts.name("billing-core"), TestArtifacts.key("billing-core")))
        applyClass(
            "billing-core",
            ClassFacts(
                "com.example.billing.Ledger", JavaNodeKind.CLASS, TypeModifiers.pack("public", abstract = true),
                members = listOf(
                    MemberFacts("com.example.billing.Ledger#void post()", JavaNodeKind.METHOD, "void post()",
                        modifiers = MemberModifiers.pack("public", abstract = true)),
                    MemberFacts("com.example.billing.Ledger#int SIZE", JavaNodeKind.FIELD, "int SIZE",
                        modifiers = MemberModifiers.pack("public", static = true, final = true)),
                ),
                classHash = "h",
            ),
            emptyList(),
        )
    }
    private val graphService = HierarchicalGraphService().also { it.seed(GraphStoreToHierarchicalGraphModel.build(store)) }
    private val factory = NodeRefFactory(graphService)

    private fun ref(key: String) = factory.enrichedNodeRef(graphService.model.lookupNode(NodeHandle.of(key))!!)

    @Test
    fun `a type carries its modifiers, is_abstract and member counts`() {
        val ref = ref(store.typeKey("billing-core", "com.example.billing.Ledger"))
        assertThat(ref["modifiers"]).isEqualTo(listOf("public", "abstract"))
        assertThat(ref["is_abstract"]).isEqualTo(true)
        assertThat(ref["member_count"]).isEqualTo(2)
    }

    @Test
    fun `methods and fields carry their modifiers`() {
        assertThat(ref(store.memberKey("billing-core", "com.example.billing.Ledger#void post()"))["modifiers"])
            .isEqualTo(listOf("public", "abstract"))
        assertThat(ref(store.memberKey("billing-core", "com.example.billing.Ledger#int SIZE"))["modifiers"])
            .isEqualTo(listOf("public", "static", "final"))
    }

    @Test
    fun `a slim node names its qualified name only where it adds something to the name`() {
        val nodes = linkedMapOf<String, Any>()
        factory.putSlimNode(nodes, 1L, "Ledger", "com.example.billing.Ledger", JavaNodeKind.CLASS.value)
        factory.putSlimNode(nodes, 2L, "billing-core", "com.example:billing-core:1.0", JavaNodeKind.MODULE.value)
        factory.putSlimNode(nodes, 3L, "com.example.billing", "com.example.billing", JavaNodeKind.PACKAGE.value)

        assertThat(nodes["1"]).isEqualTo(mapOf("name" to "Ledger", "qualified_name" to "com.example.billing.Ledger", "kind" to "java.class"))
        // A module's qualified name is its build coordinate; a name equal to the qualified name says it already.
        assertThat(nodes["2"]).isEqualTo(mapOf("name" to "billing-core", "kind" to "java.module"))
        assertThat(nodes["3"]).isEqualTo(mapOf("name" to "com.example.billing", "kind" to "java.package"))
    }

    @Test
    fun `packages carry counts, not modifiers`() {
        val pkg = store.nodes().first { it.fqn == "com.example.billing" }
        val ref = ref(pkg.key)
        assertThat(ref).doesNotContainKey("modifiers")
        assertThat(ref["direct_type_count"]).isEqualTo(1)
    }

    @Test
    fun `a module of compiled tests is marked is_test, in a node reference and in a slim node`() {
        val testModule = graphService.model.lookupNode(NodeHandle.of(TestArtifacts.key("billing-core")))!!
        val mainModule = graphService.model.lookupNode(NodeHandle.of("billing-core"))!!
        assertThat(factory.enrichedNodeRef(testModule)["is_test"]).isEqualTo(true)
        assertThat(factory.minimalNodeRef(testModule)["is_test"]).isEqualTo(true)
        assertThat(factory.enrichedNodeRef(mainModule)).doesNotContainKey("is_test")

        val nodes = linkedMapOf<String, Any>()
        factory.putSlimNode(nodes, testModule)
        factory.putSlimNode(nodes, mainModule)
        assertThat(nodes[testModule.identifier.toString()]).isEqualTo(
            mapOf("name" to "billing-core (test)", "kind" to "java.module", "is_test" to true),
        )
        assertThat(nodes[mainModule.identifier.toString()] as Map<String, Any?>).doesNotContainKey("is_test")
        // Only a module: a package whose qualified name happens to end the same way is not a test module.
        factory.putSlimNode(nodes, 9L, "a", "x:test", JavaNodeKind.PACKAGE.value)
        assertThat(nodes["9"] as Map<String, Any?>).doesNotContainKey("is_test")
    }
}
