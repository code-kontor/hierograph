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
package io.hierograph.hierarchicalgraph.algorithms

import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.*

/**
 * Test graph for algorithm tests.
 *
 * ```
 * root
 *  +-- n0   (no deps - isolated)
 *  +-- n1   deps: n1 -> n2
 *  +-- n2   deps: n2 -> n3
 *  +-- n3   deps: n3 -> n1  (cycle: n1 -> n2 -> n3 -> n1)
 *  +-- n4   deps: n4 -> n5
 *  +-- n5   (no outgoing)
 *  +-- n6   deps: n6 -> n7
 *  +-- n7   deps: n7 -> n6  (cycle: n6 <-> n7)
 * ```
 *
 * Cycles: {n1, n2, n3} and {n6, n7}
 * Acyclic: n0 (isolated), n4 -> n5 (linear)
 */
class AlgorithmTestGraph {

    val coreGraph: IGraph
    val hierarchy: IHierarchy
    val nodes: List<INode>  // n0..n7

    val root: INode
    val n0: INode
    val n1: INode
    val n2: INode
    val n3: INode
    val n4: INode
    val n5: INode
    val n6: INode
    val n7: INode

    private var nextId = 1L

    init {
        val nodeSource = { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        val depSource = { HierarchicalGraphModelFactory.createDependencySource(nextId++) }

        val graph = HierarchicalGraphModelFactory.createGraph()
        coreGraph = graph

        root = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n0 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n1 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n2 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n3 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n4 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n5 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n6 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)
        n7 = HierarchicalGraphModelFactory.createNode(graph, nodeSource)

        val h = HierarchicalGraphModelFactory.createHierarchy(graph, root)
        hierarchy = h

        h.addChild(root, n0)
        h.addChild(root, n1)
        h.addChild(root, n2)
        h.addChild(root, n3)
        h.addChild(root, n4)
        h.addChild(root, n5)
        h.addChild(root, n6)
        h.addChild(root, n7)

        nodes = listOf(n0, n1, n2, n3, n4, n5, n6, n7)

        // Cycle 1: n1 -> n2 -> n3 -> n1
        HierarchicalGraphModelFactory.createCoreDependency(n1, n2, "DEPENDS_ON", depSource)
        HierarchicalGraphModelFactory.createCoreDependency(n2, n3, "DEPENDS_ON", depSource)
        HierarchicalGraphModelFactory.createCoreDependency(n3, n1, "DEPENDS_ON", depSource)

        // Linear: n4 -> n5
        HierarchicalGraphModelFactory.createCoreDependency(n4, n5, "DEPENDS_ON", depSource)

        // Cycle 2: n6 <-> n7
        HierarchicalGraphModelFactory.createCoreDependency(n6, n7, "DEPENDS_ON", depSource)
        HierarchicalGraphModelFactory.createCoreDependency(n7, n6, "DEPENDS_ON", depSource)
    }
}
