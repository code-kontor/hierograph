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
package io.hierograph.server.graphservice

import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

class TreeTraverserTest {

    private var nextId = 1L
    private val nodeSource = { HierarchicalGraphModelFactory.createNodeSource(nextId++) }

    // root
    //   a   name="A"  fqn="p.A"
    //     a1 name="A1" fqn="p.A.A1"
    //   b   (no name, no fqn)
    //   c   name="C"  (no fqn)
    //   d   (no name)  fqn="p.D"
    private lateinit var root: INode
    private lateinit var a: INode
    private lateinit var a1: INode
    private lateinit var b: INode
    private lateinit var c: INode
    private lateinit var d: INode
    private lateinit var hierarchy: IHierarchy

    private lateinit var names: Map<INode, Pair<String?, String?>>

    @BeforeEach
    fun setup() {
        val graph = HierarchicalGraphModelFactory.createGraph()
        root = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        a = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        a1 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        b = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        c = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        d = HierarchicalGraphModelFactory.createNode(graph, nodeSource)

        val h = HierarchicalGraphModelFactory.createHierarchy(graph, root)
        h.addChild(root, a)
        h.addChild(a, a1)
        h.addChild(root, b)
        h.addChild(root, c)
        h.addChild(root, d)
        hierarchy = h

        names = mapOf(
            a to ("A" to "p.A"),
            a1 to ("A1" to "p.A.A1"),
            c to ("C" to null),
            d to (null to "p.D")
            // b intentionally absent -> (null, null)
        )
    }

    private fun lookup(node: INode): Pair<String?, String?> = names[node] ?: (null to null)

    @Test
    fun `dumpToString renders an indented preorder tree with name and fqn`() {
        val expected = listOf(
            "[${root.identifier}]",
            "  [${a.identifier}] A (p.A)",
            "    [${a1.identifier}] A1 (p.A.A1)",
            "  [${b.identifier}]",
            "  [${c.identifier}] C",
            "  [${d.identifier}] (p.D)"
        ).joinToString("\n")

        assertThat(TreeTraverser.dumpToString(root, hierarchy, nameAndFqn = ::lookup)).isEqualTo(expected)
    }

    @Test
    fun `dumpTree emits one line per node in preorder via the sink`() {
        val lines = mutableListOf<String>()
        TreeTraverser.dumpTree(root, hierarchy, sink = { lines.add(it) }, nameAndFqn = ::lookup)

        assertThat(lines).containsExactly(
            "[${root.identifier}]",
            "  [${a.identifier}] A (p.A)",
            "    [${a1.identifier}] A1 (p.A.A1)",
            "  [${b.identifier}]",
            "  [${c.identifier}] C",
            "  [${d.identifier}] (p.D)"
        )
    }

    @Test
    fun `name is omitted when null and fqn parens are omitted when null`() {
        val lines = mutableListOf<String>()
        TreeTraverser.dumpTree(root, hierarchy, sink = { lines.add(it) }, nameAndFqn = ::lookup)

        // b: neither -> bare id; c: name only; d: fqn only
        assertThat(lines).contains(
            "  [${b.identifier}]",
            "  [${c.identifier}] C",
            "  [${d.identifier}] (p.D)"
        )
    }

    @Test
    fun `dumping a subtree starts at the given node with depth zero`() {
        val lines = mutableListOf<String>()
        TreeTraverser.dumpTree(a, hierarchy, sink = { lines.add(it) }, nameAndFqn = ::lookup)

        assertThat(lines).containsExactly(
            "[${a.identifier}] A (p.A)",
            "  [${a1.identifier}] A1 (p.A.A1)"
        )
    }

    @Test
    fun `indent string is configurable`() {
        val lines = mutableListOf<String>()
        TreeTraverser.dumpTree(a, hierarchy, sink = { lines.add(it) }, indent = "\t", nameAndFqn = ::lookup)

        assertThat(lines).containsExactly(
            "[${a.identifier}] A (p.A)",
            "\t[${a1.identifier}] A1 (p.A.A1)"
        )
    }

    @Test
    fun `default extractor yields bare id lines for non-graphdb node sources`() {
        // The factory's plain node source is not an ExtendedGraphDbNodeSource, so the default
        // extractor reports (null, null) and only the id is printed.
        val lines = mutableListOf<String>()
        TreeTraverser.dumpTree(a, hierarchy, sink = { lines.add(it) })

        assertThat(lines).containsExactly(
            "[${a.identifier}]",
            "  [${a1.identifier}]"
        )
    }
}
