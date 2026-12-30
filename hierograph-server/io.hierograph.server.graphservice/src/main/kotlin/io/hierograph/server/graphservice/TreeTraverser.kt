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

import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.NodeMetadata

/**
 * Dumps a node and its descendants as an indented tree, one line per node.
 *
 * Each line is `{indent*depth}[id] name (fqn)`, with the `name` and `(fqn)`
 * segments omitted when their value is unknown. This mirrors the output of
 * `io.hierograph.graphstore.jvm.store.model.printTree`, but resolves name/fqn through the
 * server's [NodeMetadata] (i.e. from the
 * `ExtendedGraphDbNodeSource` attached to each node).
 *
 * Output goes through [sink], defaulting to [println]. Override [nameAndFqn]
 * to source display fields from elsewhere, or [sink] to route to a logger or
 * collect into a buffer (see [dumpToString]).
 */
object TreeTraverser {

    fun dumpTree(
        node: INode,
        hierarchy: IHierarchy,
        sink: (String) -> Unit = ::println,
        indent: String = "  ",
        nameAndFqn: (INode) -> Pair<String?, String?> = ::defaultNameAndFqn
    ) {
        dump(node, hierarchy, depth = 0, indent = indent, sink = sink, nameAndFqn = nameAndFqn)
    }

    /**
     * Renders the tree rooted at [node] into a single newline-separated string.
     */
    fun dumpToString(
        node: INode,
        hierarchy: IHierarchy,
        indent: String = "  ",
        nameAndFqn: (INode) -> Pair<String?, String?> = ::defaultNameAndFqn
    ): String = buildString {
        dumpTree(node, hierarchy, sink = { appendLine(it) }, indent = indent, nameAndFqn = nameAndFqn)
    }.trimEnd('\n')

    private fun dump(
        node: INode,
        hierarchy: IHierarchy,
        depth: Int,
        indent: String,
        sink: (String) -> Unit,
        nameAndFqn: (INode) -> Pair<String?, String?>
    ) {
        sink(formatLine(node, depth, indent, nameAndFqn(node)))
        for (child in hierarchy.childrenOf(node)) {
            dump(child, hierarchy, depth + 1, indent, sink, nameAndFqn)
        }
    }

    private fun formatLine(
        node: INode,
        depth: Int,
        indent: String,
        nameFqn: Pair<String?, String?>
    ): String {
        val (name, fqn) = nameFqn
        return buildString {
            repeat(depth) { append(indent) }
            append('[').append(node.identifier).append(']')
            if (name != null) {
                append(' ').append(name)
            }
            if (fqn != null) {
                append(" (").append(fqn).append(')')
            }
        }
    }

    private fun defaultNameAndFqn(node: INode): Pair<String?, String?> {
        val name = NodeMetadata.getName(node).ifEmpty { null }
        val fqn = NodeMetadata.getQualifiedName(node).ifEmpty { null }
        return name to fqn
    }
}
