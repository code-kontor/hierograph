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
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.IDependencySource
import io.hierograph.hierarchicalgraph.model.api.INodeSource
import io.hierograph.hierarchicalgraph.model.internal.DefaultDependencySourceImpl
import io.hierograph.hierarchicalgraph.model.internal.DefaultNodeSourceImpl
import io.hierograph.hierarchicalgraph.model.internal.CoreDependencyImpl
import io.hierograph.hierarchicalgraph.model.internal.GraphImpl
import io.hierograph.hierarchicalgraph.model.internal.NodeImpl
import io.hierograph.hierarchicalgraph.model.internal.HierarchyImpl
import io.hierograph.hierarchicalgraph.model.internal.SyntheticNodeSourceImpl

object HierarchicalGraphModelFactory {

    fun createGraph(): IGraph = GraphImpl()

    /** A plain [INodeSource] that carries nothing but [identifier], for [createNode]. */
    fun createNodeSource(identifier: Any): INodeSource = DefaultNodeSourceImpl(identifier)

    /** A plain [IDependencySource] that carries nothing but [identifier], for [createCoreDependency]. */
    fun createDependencySource(identifier: Any): IDependencySource = DefaultDependencySourceImpl(identifier)

    /**
     * An [INodeSource] for a node that exists only for the analysis, such as a module in a proposed
     * restructuring or a group of a view: it carries [identifier] and its own display names, [name] and
     * [qualifiedName]. Typically the source of a [IHierarchy.createLocalNode].
     */
    fun createSyntheticNodeSource(identifier: Any, name: String, qualifiedName: String = name): INodeSource =
        SyntheticNodeSourceImpl(identifier, name, qualifiedName)

    fun createNode(
        graph: IGraph,
        nodeSourceSupplier: () -> INodeSource,
    ): INode {
        val source = nodeSourceSupplier()
        val node = NodeImpl(nodeSource = source)
        source.node = node
        (graph as GraphImpl).registerNode(node)
        return node
    }

    /**
     * Removes [node] from [graph]'s node index. Used during construction to prune nodes that were
     * created while resolving parent-child rows but never attached to the hierarchy root, so the
     * core graph's node set equals the hierarchy tree's. Callers must ensure the node has no
     * dependencies (a pruned node should never be an edge endpoint).
     */
    fun removeNode(graph: IGraph, node: INode) {
        (graph as GraphImpl).unregisterNode(node.identifier)
    }

    /** Creates an empty hierarchy over [coreGraph] with [rootNode] as its root; place nodes with [IHierarchy.addChild]. */
    fun createHierarchy(coreGraph: IGraph, rootNode: INode): IHierarchy =
        HierarchyImpl(
            coreGraph = coreGraph,
            rootNode = rootNode,
            parentMap = mutableMapOf(),
            childrenMap = mutableMapOf(),
        )

    fun createCoreDependency(
        source: INode,
        target: INode,
        type: String,
        depSourceSupplier: () -> IDependencySource,
    ): ICoreDependency {
        val depSource = depSourceSupplier()
        val dep = CoreDependencyImpl(from = source, to = target, type = type, dependencySource = depSource)
        depSource.dependency = dep
        (source as NodeImpl)._outgoing.add(dep)
        (target as NodeImpl)._incoming.add(dep)
        return dep
    }
}
