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

import io.hierograph.hierarchicalgraph.model.HGModelFactory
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

    val coreGraph: HGGraph
    val hierarchy: Hierarchy
    val nodes: List<HGNode>  // n0..n7

    val root: HGNode
    val n0: HGNode
    val n1: HGNode
    val n2: HGNode
    val n3: HGNode
    val n4: HGNode
    val n5: HGNode
    val n6: HGNode
    val n7: HGNode

    private var nextId = 1L

    init {
        val nodeSource = { HGModelFactory.createNodeSource(nextId++) }
        val depSource = { HGModelFactory.createDependencySource(nextId++) }

        val graph = HGModelFactory.createHGGraph()
        coreGraph = graph

        root = HGModelFactory.createNode(graph, nodeSource)
        n0 = HGModelFactory.createNode(graph, nodeSource)
        n1 = HGModelFactory.createNode(graph, nodeSource)
        n2 = HGModelFactory.createNode(graph, nodeSource)
        n3 = HGModelFactory.createNode(graph, nodeSource)
        n4 = HGModelFactory.createNode(graph, nodeSource)
        n5 = HGModelFactory.createNode(graph, nodeSource)
        n6 = HGModelFactory.createNode(graph, nodeSource)
        n7 = HGModelFactory.createNode(graph, nodeSource)

        val h = HGModelFactory.createHierarchy(graph, root)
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
        HGModelFactory.createCoreDependency(n1, n2, "DEPENDS_ON", depSource)
        HGModelFactory.createCoreDependency(n2, n3, "DEPENDS_ON", depSource)
        HGModelFactory.createCoreDependency(n3, n1, "DEPENDS_ON", depSource)

        // Linear: n4 -> n5
        HGModelFactory.createCoreDependency(n4, n5, "DEPENDS_ON", depSource)

        // Cycle 2: n6 <-> n7
        HGModelFactory.createCoreDependency(n6, n7, "DEPENDS_ON", depSource)
        HGModelFactory.createCoreDependency(n7, n6, "DEPENDS_ON", depSource)
    }
}
