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
import io.hierograph.hierarchicalgraph.model.api.HGNode
import io.hierograph.hierarchicalgraph.model.api.Hierarchy
import io.hierograph.hierarchicalgraph.model.api.IDependencySource
import io.hierograph.hierarchicalgraph.model.api.INodeSource
import io.hierograph.hierarchicalgraph.model.internal.DefaultDependencySourceImpl
import io.hierograph.hierarchicalgraph.model.internal.DefaultNodeSourceImpl
import io.hierograph.hierarchicalgraph.model.internal.HGCoreDependencyImpl
import io.hierograph.hierarchicalgraph.model.internal.HGGraphImpl
import io.hierograph.hierarchicalgraph.model.internal.HGNodeImpl
import io.hierograph.hierarchicalgraph.model.internal.HierarchyImpl
import io.hierograph.hierarchicalgraph.model.internal.SyntheticNodeSourceImpl

object HGModelFactory {

    fun createHGGraph(): HGGraph = HGGraphImpl()

    /** A plain [INodeSource] that carries nothing but [identifier], for [createNode]. */
    fun createNodeSource(identifier: Any): INodeSource = DefaultNodeSourceImpl(identifier)

    /** A plain [IDependencySource] that carries nothing but [identifier], for [createCoreDependency]. */
    fun createDependencySource(identifier: Any): IDependencySource = DefaultDependencySourceImpl(identifier)

    /**
     * An [INodeSource] for a node that exists only for the analysis, such as a module in a proposed
     * restructuring or a group of a view: it carries [identifier] and its own display names, [name] and
     * [qualifiedName]. Typically the source of a [Hierarchy.createLocalNode].
     */
    fun createSyntheticNodeSource(identifier: Any, name: String, qualifiedName: String = name): INodeSource =
        SyntheticNodeSourceImpl(identifier, name, qualifiedName)

    fun createNode(
        graph: HGGraph,
        nodeSourceSupplier: () -> INodeSource,
    ): HGNode {
        val source = nodeSourceSupplier()
        val node = HGNodeImpl(nodeSource = source)
        source.node = node
        (graph as HGGraphImpl).registerNode(node)
        return node
    }

    /**
     * Removes [node] from [graph]'s node index. Used during construction to prune nodes that were
     * created while resolving parent-child rows but never attached to the hierarchy root, so the
     * core graph's node set equals the hierarchy tree's. Callers must ensure the node has no
     * dependencies (a pruned node should never be an edge endpoint).
     */
    fun removeNode(graph: HGGraph, node: HGNode) {
        (graph as HGGraphImpl).unregisterNode(node.identifier)
    }

    /** Creates an empty hierarchy over [coreGraph] with [rootNode] as its root; place nodes with [Hierarchy.addChild]. */
    fun createHierarchy(coreGraph: HGGraph, rootNode: HGNode): Hierarchy =
        HierarchyImpl(
            coreGraph = coreGraph,
            rootNode = rootNode,
            parentMap = mutableMapOf(),
            childrenMap = mutableMapOf(),
        )

    fun createCoreDependency(
        source: HGNode,
        target: HGNode,
        type: String,
        depSourceSupplier: () -> IDependencySource,
    ): HGCoreDependency {
        val depSource = depSourceSupplier()
        val dep = HGCoreDependencyImpl(from = source, to = target, type = type, dependencySource = depSource)
        depSource.dependency = dep
        (source as HGNodeImpl)._outgoing.add(dep)
        (target as HGNodeImpl)._incoming.add(dep)
        return dep
    }
}
