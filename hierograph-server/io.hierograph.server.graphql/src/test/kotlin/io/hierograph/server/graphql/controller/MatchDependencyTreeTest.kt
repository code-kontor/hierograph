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
import io.hierograph.server.graphql.model.DependencyDirection
import io.hierograph.server.graphql.model.DependencyDirection.INCOMING
import io.hierograph.server.graphql.model.DependencyDirection.OUTGOING
import io.hierograph.server.graphql.model.DependencyEnds.OTHER
import io.hierograph.server.graphql.model.DependencyEnds.OWN
import io.hierograph.server.graphql.model.DependencyFilter
import io.hierograph.server.graphql.model.MatchTreeModel
import io.hierograph.server.graphql.model.NodeSetModel
import io.hierograph.server.graphql.model.NodeType
import io.hierograph.server.mapping.GraphStoreNodeSource
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

/** `NodeSet.matchDependencyTree`: the rows a search in a dependency tree finds (#104). */
class MatchDependencyTreeTest {

    /**
     * ```
     * root ├ module core ─ io › io.order { Order, OrderLine, OrderNote }
     *      ├ module web  ─ io › io.web { OrderPage, OrderForm, OrderHelp }
     *      └ module db   ─ io › io.db { OrderTable }
     * ```
     * `OrderPage` and `OrderForm` use `Order`, `OrderPage` also uses `OrderForm`, and `OrderLine` uses `OrderTable`.
     * `OrderHelp` and `OrderNote` take part in nothing.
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
        private fun module(name: String) = add(root, JavaNodeKind.MODULE, name, "com.acme:$name:1.0")
        private fun packageIn(module: INode, name: String) =
            add(add(module, JavaNodeKind.PACKAGE, "io", "io"), JavaNodeKind.PACKAGE, name, "io.$name")

        val core = module("core")
        val orderPackage = packageIn(core, "order")
        val order = add(orderPackage, JavaNodeKind.CLASS, "Order", "io.order.Order")
        val orderLine = add(orderPackage, JavaNodeKind.CLASS, "OrderLine", "io.order.OrderLine")
        val orderNote = add(orderPackage, JavaNodeKind.CLASS, "OrderNote", "io.order.OrderNote")
        val web = module("web")
        val webPackage = packageIn(web, "web")
        // Against the order of the tree, which lists the dependents first.
        val orderForm = add(webPackage, JavaNodeKind.CLASS, "OrderForm", "io.web.OrderForm")
        val orderPage = add(webPackage, JavaNodeKind.CLASS, "OrderPage", "io.web.OrderPage")
        val orderHelp = add(webPackage, JavaNodeKind.CLASS, "OrderHelp", "io.web.OrderHelp")
        val db = module("db")
        val dbPackage = packageIn(db, "db")
        val orderTable = add(dbPackage, JavaNodeKind.CLASS, "OrderTable", "io.db.OrderTable")

        init {
            for ((from, to) in listOf(orderPage to order, orderForm to order, orderPage to orderForm, orderLine to orderTable)) {
                HierarchicalGraphModelFactory.createCoreDependency(from, to, "DEPENDS_ON") {
                    HierarchicalGraphModelFactory.createDependencySource(nextId++)
                }
            }
        }
    }

    private val example = Example()
    private val provider = HierarchicalGraphProvider { example.hierarchy }
    private val nodeSets = NodeSetController(provider)
    private val core = NodeSetModel(listOf(example.core))

    private fun id(node: INode) = node.identifier.toString()

    private fun usedBy(text: String, filter: DependencyFilter? = null, limit: Int? = null): MatchTreeModel =
        nodeSets.matchDependencyTree(core, text, OTHER, listOf(INCOMING), incomingFilter = filter, limit = limit)

    private fun selection(text: String, vararg directions: DependencyDirection): MatchTreeModel =
        nodeSets.matchDependencyTree(core, text, OWN, directions.toList())

    private fun nodes(result: MatchTreeModel) = result.rows.map { it.node }

    @Test
    fun `only nodes with a dependency are found, from the root down, in the order of the tree`() {
        val result = usedBy("order")
        assertThat(nodes(result)).containsExactly(example.web, example.webPackage, example.orderPage, example.orderForm)
        assertThat(result.rows.map { it.parentId })
            .containsExactly(null, id(example.web), id(example.webPackage), id(example.webPackage))
        assertThat(result.rows.map { it.matches }).containsExactly(false, false, true, true)
        assertThat(result.total).isEqualTo(2)

        assertThat(nodes(nodeSets.matchDependencyTree(core, "order", OTHER, listOf(OUTGOING))))
            .containsExactly(example.db, example.dbPackage, example.orderTable)
    }

    @Test
    fun `every row is one the tree shows`() {
        val sets = DependencySetController(provider)
        val incoming = nodeSets.incomingDependencies(core)
        for (row in usedBy("o").rows) {
            val level = sets.filteredChildren(incoming, row.parentId ?: id(example.root), NodeType.SOURCE, compact = true)
            assertThat(level).contains(row.node)
        }
    }

    @Test
    fun `the selection's own ends are the union of the directions`() {
        assertThat(nodes(selection("io.order.", INCOMING))).containsExactly(example.core, example.orderPackage, example.order)
        assertThat(nodes(selection("io.order.", OUTGOING)))
            .containsExactly(example.core, example.orderPackage, example.orderLine)
        val both = selection("io.order.", INCOMING, OUTGOING)
        assertThat(nodes(both).take(2)).containsExactly(example.core, example.orderPackage)
        assertThat(nodes(both).drop(2)).containsExactlyInAnyOrder(example.order, example.orderLine)
        assertThat(both.total).isEqualTo(2)
    }

    @Test
    fun `a selected node is a row without a dependency too, and the selection keeps its order`() {
        assertThat(nodes(selection("core"))).containsExactly(example.core)
        val result = nodeSets.matchDependencyTree(
            NodeSetModel(listOf(example.orderNote, example.orderHelp, example.order)), "order", OWN, listOf(INCOMING),
        )
        assertThat(nodes(result)).containsExactly(example.orderNote, example.orderHelp, example.order)
    }

    @Test
    fun `the filter of a direction narrows what is found`() {
        val withoutForm = DependencyFilter(ignoredSourceIds = listOf(id(example.orderForm)))
        assertThat(usedBy("order", withoutForm).rows.filter { it.matches }.map { it.node })
            .containsExactly(example.orderPage)
        // The other direction's filter has no say.
        val other = nodeSets.matchDependencyTree(core, "order", OTHER, listOf(INCOMING), outgoingFilter = withoutForm)
        assertThat(other.total).isEqualTo(2)
    }

    @Test
    fun `the limit, the best match and a blank text are as in the hierarchy`() {
        val first = usedBy("order", limit = 1)
        assertThat(nodes(first)).containsExactly(example.web, example.webPackage, example.orderPage)
        assertThat(first.total).isEqualTo(2)
        assertThat(usedBy("orderform").bestId).isEqualTo(id(example.orderForm))
        assertThat(usedBy(" ")).isEqualTo(MatchTreeModel(0, emptyList(), null))
        assertThatThrownBy { usedBy("order", limit = 0) }.isInstanceOf(InvalidArgumentException::class.java)
    }
}
