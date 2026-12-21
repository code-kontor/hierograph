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

import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.IGraph
import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy

class SimpleTestGraph {

    val coreGraph: IGraph
    val hierarchy: IHierarchy
    val model: HierarchicalGraphModel

    val root: INode
    val a1: INode
    val a2: INode
    val a3: INode
    val b1: INode
    val b2: INode
    val b3: INode

    val dep_a1_b1_uses: ICoreDependency
    val dep_a1_b1_depends_on: ICoreDependency
    val dep_a2_b2_uses: ICoreDependency
    val dep_a3_b3_depends_on: ICoreDependency

    private var nextId = 1L

    init {
        val graph = HierarchicalGraphModelFactory.createGraph()
        coreGraph = graph

        root = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        a1 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        b1 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        a2 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        b2 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        a3 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }
        b3 = HierarchicalGraphModelFactory.createNode(graph) { HierarchicalGraphModelFactory.createNodeSource(nextId++) }

        val h = HierarchicalGraphModelFactory.createHierarchy(graph, root)
        hierarchy = h

        h.addChild(root, a1)
        h.addChild(root, b1)
        h.addChild(a1, a2)
        h.addChild(b1, b2)
        h.addChild(a2, a3)
        h.addChild(b2, b3)

        dep_a1_b1_uses = HierarchicalGraphModelFactory.createCoreDependency(a1, b1, "USES") { HierarchicalGraphModelFactory.createDependencySource(nextId++) }
        dep_a1_b1_depends_on = HierarchicalGraphModelFactory.createCoreDependency(a1, b1, "DEPENDS_ON") { HierarchicalGraphModelFactory.createDependencySource(nextId++) }
        dep_a2_b2_uses = HierarchicalGraphModelFactory.createCoreDependency(a2, b2, "USES") { HierarchicalGraphModelFactory.createDependencySource(nextId++) }
        dep_a3_b3_depends_on = HierarchicalGraphModelFactory.createCoreDependency(a3, b3, "DEPENDS_ON") { HierarchicalGraphModelFactory.createDependencySource(nextId++) }

        model = HierarchicalGraphModel(coreGraph, hierarchy)
    }
}
