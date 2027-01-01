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
import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.server.graphql.HierarchicalGraphProvider
import io.hierograph.server.graphql.model.MatchTreeModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.server.mapping.GraphStoreNodeSource
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

/** `NodeSet.matchTree`: the rows a search in the hierarchy tree finds, as a tree (#104). */
class MatchTreeTest {

    /**
     * ```
     * root ├ module lib ─ io › io.order { Order, OrderLine, Money }
     *      └ module order-app ─ io › io.web { WebOrder, Page }
     * ```
     * The app uses the lib, and `OrderLine` uses `Order`: the trees list the dependents first, against the order
     * the nodes were added in.
     */
    private class Example {
        val graph = HierarchicalGraphModelFactory.createGraph()
        private var nextId = 1L
        val root: INode = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        val hierarchy: IHierarchy = HierarchicalGraphModelFactory.createHierarchy(graph, root)
        private fun add(parent: INode, kind: Any, name: String, fqn: String): INode =
            HierarchicalGraphModelFactory.createNode(graph) { GraphStoreNodeSource(nextId++, name, fqn, fqn) }.also {
                it.kind = kind
                hierarchy.addChild(parent, it)
            }

        val lib = add(root, JavaNodeKind.MODULE, "lib", "com.acme:lib:1.0")
        val libIo = add(lib, JavaNodeKind.PACKAGE, "io", "io")
        val orderPackage = add(libIo, JavaNodeKind.PACKAGE, "order", "io.order")
        val order = add(orderPackage, JavaNodeKind.CLASS, "Order", "io.order.Order")
        val orderLine = add(orderPackage, JavaNodeKind.CLASS, "OrderLine", "io.order.OrderLine")
        val money = add(orderPackage, JavaNodeKind.CLASS, "Money", "io.order.Money")
        val app = add(root, JavaNodeKind.MODULE, "order-app", "com.acme:order-app:1.0")
        val appIo = add(app, JavaNodeKind.PACKAGE, "io", "io")
        val web = add(appIo, JavaNodeKind.PACKAGE, "web", "io.web")
        val webOrder = add(web, JavaNodeKind.CLASS, "WebOrder", "io.web.WebOrder")
        val page = add(web, JavaNodeKind.CLASS, "Page", "io.web.Page")

        init {
            for ((from, to) in listOf(webOrder to orderLine, orderLine to order, order to money, page to webOrder)) {
                HierarchicalGraphModelFactory.createCoreDependency(from, to, "DEPENDS_ON") {
                    HierarchicalGraphModelFactory.createDependencySource(nextId++)
                }
            }
        }
    }

    private val example = Example()
    private val provider = HierarchicalGraphProvider { example.hierarchy }
    private val nodes = NodeController(provider)
    private val nodeSets = NodeSetController(provider)

    private fun id(node: INode) = node.identifier.toString()

    private fun search(text: String, limit: Int? = null): MatchTreeModel =
        nodeSets.matchTree(nodes.children(example.root, compact = true), text, limit)

    @Test
    fun `the matches and their ancestors, each once, in the order of the tree`() {
        val result = search("order")

        assertThat(result.rows.map { it.node }).containsExactly(
            example.app, example.web, example.webOrder,
            example.lib, example.orderPackage, example.orderLine, example.order, example.money,
        )
        // Money matches by its qualified name; lib and io.web only hold matches.
        assertThat(result.rows.filterNot { it.matches }.map { it.node }).containsExactly(example.web, example.lib)
        assertThat(result.total).isEqualTo(6)
    }

    @Test
    fun `every level has the order of the tree's level`() {
        val rows = search("io.").rows
        for ((parentId, level) in rows.groupBy { it.parentId }) {
            val parent = rows.firstOrNull { id(it.node) == parentId }?.node ?: example.root
            val tree = nodeSets.orderedAdjacencyMatrix(nodes.children(parent, compact = true)).orderedNodes
            val drawn = level.map { it.node }
            assertThat(drawn).isEqualTo(tree.filter { it in drawn })
        }
    }

    @Test
    fun `a row names the row above it, past folded packages`() {
        val parents = search("order").rows.associate { it.node to it.parentId }
        assertThat(parents[example.app]).isNull()
        assertThat(parents[example.orderPackage]).isEqualTo(id(example.lib))
        assertThat(parents[example.order]).isEqualTo(id(example.orderPackage))
    }

    @Test
    fun `the limit counts matches, the total all of them`() {
        val result = search("order", limit = 3)
        assertThat(result.rows.map { it.node })
            .containsExactly(example.app, example.web, example.webOrder, example.lib, example.orderPackage)
        assertThat(result.total).isEqualTo(6)
        for (limit in listOf(0, 201)) {
            assertThatThrownBy { search("order", limit) }.isInstanceOf(InvalidArgumentException::class.java)
        }
    }

    @Test
    fun `the best match equals the text, else starts with it, else comes first`() {
        assertThat(search("ORDER").bestId).isEqualTo(id(example.order))
        assertThat(search("orderl").bestId).isEqualTo(id(example.orderLine))
        assertThat(search("rder").bestId).isEqualTo(id(example.app))
    }

    @Test
    fun `a module matches by its name, not by its coordinate`() {
        assertThat(search("lib").rows.map { it.node }).containsExactly(example.lib)
        assertThat(search("acme").total).isZero()
    }

    @Test
    fun `nothing for a blank text or one without a match, and a long one is rejected`() {
        for (text in listOf(" ", "zzz")) assertThat(search(text)).isEqualTo(MatchTreeModel(0, emptyList(), null))
        assertThatThrownBy { search("x".repeat(201)) }.isInstanceOf(InvalidArgumentException::class.java)
    }

    @Test
    fun `a member inside another one is a row there, not a top row`() {
        val result = nodeSets.matchTree(NodeSetModel(listOf(example.orderPackage, example.lib)), "money")
        assertThat(result.rows.map { it.node }).containsExactly(example.lib, example.orderPackage, example.money)
        assertThat(result.total).isEqualTo(1)
    }
}
