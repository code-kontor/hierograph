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
package io.hierograph.hierarchicalgraph.model

import io.hierograph.hierarchicalgraph.model.api.HGCoreDependency
import io.hierograph.hierarchicalgraph.model.api.HGGraph
import io.hierograph.hierarchicalgraph.model.api.HGModel
import io.hierograph.hierarchicalgraph.model.api.HGNode
import io.hierograph.hierarchicalgraph.model.api.Hierarchy

class SimpleTestGraph {

    val coreGraph: HGGraph
    val hierarchy: Hierarchy
    val model: HGModel

    val root: HGNode
    val a1: HGNode
    val a2: HGNode
    val a3: HGNode
    val b1: HGNode
    val b2: HGNode
    val b3: HGNode

    val dep_a1_b1_uses: HGCoreDependency
    val dep_a1_b1_depends_on: HGCoreDependency
    val dep_a2_b2_uses: HGCoreDependency
    val dep_a3_b3_depends_on: HGCoreDependency

    private var nextId = 1L

    init {
        val graph = HGModelFactory.createHGGraph()
        coreGraph = graph

        root = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        a1 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        b1 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        a2 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        b2 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        a3 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }
        b3 = HGModelFactory.createNode(graph) { HGModelFactory.createNodeSource(nextId++) }

        val h = HGModelFactory.createHierarchy(graph, root)
        hierarchy = h

        h.addChild(root, a1)
        h.addChild(root, b1)
        h.addChild(a1, a2)
        h.addChild(b1, b2)
        h.addChild(a2, a3)
        h.addChild(b2, b3)

        dep_a1_b1_uses = HGModelFactory.createCoreDependency(a1, b1, "USES") { HGModelFactory.createDependencySource(nextId++) }
        dep_a1_b1_depends_on = HGModelFactory.createCoreDependency(a1, b1, "DEPENDS_ON") { HGModelFactory.createDependencySource(nextId++) }
        dep_a2_b2_uses = HGModelFactory.createCoreDependency(a2, b2, "USES") { HGModelFactory.createDependencySource(nextId++) }
        dep_a3_b3_depends_on = HGModelFactory.createCoreDependency(a3, b3, "DEPENDS_ON") { HGModelFactory.createDependencySource(nextId++) }

        model = HGModel(coreGraph, hierarchy)
    }
}
