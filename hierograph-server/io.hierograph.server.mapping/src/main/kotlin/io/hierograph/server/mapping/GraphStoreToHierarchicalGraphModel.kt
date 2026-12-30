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
package io.hierograph.server.mapping

import io.hierograph.graphstore.jvm.store.GraphStore
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.hierarchicalgraph.model.HierarchicalGraphModelFactory
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.NodeHandle
import java.util.Collections

/**
 * Builds Hierograph's hierarchical graph ([HierarchicalGraphModel]) from a [GraphStore]: the bridge from the ingest model
 * to the analysis model. See `spec/hierograph-mapping.md`.
 *
 * The model has one node per GraphStore node under a synthetic root (top-level modules hang under the
 * root, every other node under its GraphStore parent) and one `DEPENDS_ON` core dependency per
 * [GraphStore.typeDependencies] entry whose endpoints both exist. Each node's identifier is the
 * content-addressed [NodeHandle] of its GraphStore key, so handles survive rescans and restarts; its
 * [GraphStoreNodeSource] carries the display name, the FQN, the key and the modifier bits. The
 * type-dependency flags are encoded into the [JavaEdgeAttributes] bitmap.
 *
 * Reads the store without modifying it; the caller must not modify the store while [build] runs.
 */
object GraphStoreToHierarchicalGraphModel {

    private const val ROOT_ID = "<root>"
    private const val DEPENDS_ON = "DEPENDS_ON"

    fun build(store: GraphStore): HierarchicalGraphModel {
        // Content-addressed handles: a node's identifier is a pure function of its stable GraphStore key
        // (see NodeHandle), which is already artifact-scoped — so it survives rescans/restarts, is
        // identical across backends, and two same-FQN types in different artifacts get distinct handles.
        // We assign the handles here and check for the (vanishingly rare) hash collision, failing fast.
        val handles = HashMap<Long, String>()
        fun handle(key: String): Long =
            NodeHandle.of(key).also { NodeHandle.assertNoCollision(key, it, handles) }

        val coreGraph = HierarchicalGraphModelFactory.createGraph()
        val rootNode = HierarchicalGraphModelFactory.createNode(coreGraph) { HierarchicalGraphModelFactory.createNodeSource(handle(ROOT_ID)) }
        val hierarchy = HierarchicalGraphModelFactory.createHierarchy(coreGraph, rootNode)

        // One INode per GraphStore node; identifier = the content-addressed handle. The node source carries
        // name, FQN, key and modifiers so the metadata provider and detail lookups can read them.
        val byKey = HashMap<String, INode>()
        for (n in store.nodes()) {
            val hg = HierarchicalGraphModelFactory.createNode(coreGraph) {
                GraphStoreNodeSource(handle(n.key), n.name, n.fqn, n.key, n.modifiers)
            }
            hg.kind = n.kind
            byKey[n.key] = hg
        }

        // Hierarchy: each node under its parent; top-level modules (no parent) under the root.
        for (n in store.nodes()) {
            val child = byKey.getValue(n.key)
            val parent = n.parent?.let { byKey[it] } ?: rootNode
            hierarchy.addChild(parent, child)
        }

        // Type-to-type dependencies, keyed on resolved artifact-scoped node keys (so edges connect the
        // correct distinct nodes when an FQN is defined in more than one artifact).
        // The kind counts repeat across dependencies ({CALLS=1}, {EXTENDS=1, CALLS=1}, ...): share one read-only
        // map per distinct combination instead of keeping a map per dependency.
        val kindsPool = HashMap<Map<DependencyKind, Int>, Map<DependencyKind, Int>>()
        for (dep in store.typeDependencies()) {
            val from = byKey[dep.fromKey] ?: continue
            val to = byKey[dep.toKey] ?: continue
            val kinds = kindsPool.getOrPut(dep.kinds) { Collections.unmodifiableMap(dep.kinds) }
            val coreDep = HierarchicalGraphModelFactory.createCoreDependency(from, to, DEPENDS_ON) {
                GraphStoreDependencySource(kinds)
            }
            coreDep.weight = dep.weight
            coreDep.attributesBitmap = bitmapOf(dep.extends, dep.implements, dep.annotatedBy, dep.other)
        }

        return HierarchicalGraphModel(coreGraph, hierarchy)
    }

    private fun bitmapOf(extends: Boolean, implements: Boolean, annotatedBy: Boolean, other: Boolean): Int {
        var bm = 0
        bm = JavaEdgeAttributes.set(bm, JavaEdgeAttributes.IS_EXTENDS, extends)
        bm = JavaEdgeAttributes.set(bm, JavaEdgeAttributes.IS_IMPLEMENTS, implements)
        bm = JavaEdgeAttributes.set(bm, JavaEdgeAttributes.IS_ANNOTATED_BY, annotatedBy)
        bm = JavaEdgeAttributes.set(bm, JavaEdgeAttributes.IS_DEPENDS_ON_OTHER, other)
        return bm
    }
}
