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
package io.hierograph.mcp.server.tools.ui

import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.api.HGCoreDependency
import io.hierograph.hierarchicalgraph.model.api.HGNode
import io.hierograph.hierarchicalgraph.model.api.Hierarchy
import io.hierograph.mcp.server.instance.ServerInstance
import io.hierograph.server.graphql.controller.DependencyFilters
import io.hierograph.server.graphql.controller.NodeController
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.server.graphservice.views.ViewService
import io.hierograph.mcp.server.web.UiEvents
import org.springframework.ai.tool.annotation.Tool
import org.springframework.ai.tool.annotation.ToolParam
import org.springframework.stereotype.Component
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * MCP tool: `dependency_view_link`
 *
 * A link to the web UI's Dependencies screen showing a dependency, given in the agent's terms (#78): what depends
 * on a target, what a source uses, or how a source uses a target. The tool translates it into the screen's URL
 * parameters (the selection, the direction, the pick), so the agent never learns them; the screen opens its trees
 * down to the selection and the pick by itself. The URL alone carries the state, nothing is stored in the server.
 *
 * With `show`, the link is also pushed to the open UI tabs ([UiEvents]), which load it at once.
 *
 * With both a source and a target, the source is selected and the target picked in `Uses`: "what A uses,
 * narrowed to B", the reading of "why does A depend on B"; `Uses` is filtered to the target as well, so the tree
 * shows only it. With a node alone, the link names no direction, and
 * the screen's automatic view shows both when the node has both.
 */
@Component
class DependencyViewLinkTool(
    private val instance: ServerInstance,
    private val graphService: HierarchicalGraphService,
    private val viewService: ViewService,
    private val uiEvents: UiEvents,
) {

    @Tool(
        name = "dependency_view_link",
        description = "[Web UI] A link to the web UI's Dependencies screen showing a dependency, to hand to the " +
                "user when they want to browse a result, check its evidence or continue on their own — not " +
                "with every answer. Give the dependency as aggregated_dependencies does (the depender is the " +
                "source, the depended-on the target): targetId alone shows what depends on it, sourceId alone " +
                "what it uses, both how the source uses the target (the source selected, the target picked and " +
                "Uses filtered to it, the list narrowed to the dependencies between them). nodeId instead shows a node's dependencies " +
                "in both directions: use it when the user doesn't say which (\"the dependencies of X\"). The screen ends at types: a method or " +
                "field is shown as its type (reported in summary.lifted). Returns url, view, and a summary of " +
                "what the screen lists, in the units of aggregated_dependencies (weight, type_pair_count, after " +
                "the kind filter), so you can check the link against what you told the user; with both ends, " +
                "connected says whether any dependency leads from the source into the target; with nodeId, " +
                "incoming and outgoing count each direction. With show=true " +
                "the link also opens at once in the web UI the user has open (summary.shown_in_tabs: how many " +
                "tabs; 0 means none is open, so hand out the url)."
    )
    fun dependencyViewLink(
        @ToolParam(description = "The depender: its subtree's dependencies are shown.", required = false)
        sourceId: Long?,
        @ToolParam(description = "The depended-on: what depends on its subtree is shown.", required = false)
        targetId: Long?,
        @ToolParam(
            description = "The dependency kinds to show (kind names as in an edge's 'kinds', e.g. 'calls', " +
                    "'extends'). Leave it out for every kind.",
            required = false
        )
        kinds: List<String>?,
        @ToolParam(
            description = "Also open the link at once in the web UI the user has open, instead of only " +
                    "returning it. Use it when the user asked to see it, or is looking at the UI.",
            required = false
        )
        show: Boolean?,
        @ToolParam(
            description = "A node whose dependencies are shown in both directions, what depends on it and what " +
                    "it uses. Instead of sourceId and targetId.",
            required = false
        )
        nodeId: Long? = null,
    ): Map<String, Any?> {
        val uiUrl = instance.uiUrl
            ?: return errorResponse(
                "UI_UNAVAILABLE",
                "The server doesn't know its web UI's URL yet.",
                "Call server_info for ui_url, or retry once the server is ready.",
            )
        if (sourceId == null && targetId == null && nodeId == null) {
            return errorResponse(
                "INVALID_PARAMETER",
                "Neither 'sourceId', 'targetId' nor 'nodeId' is given.",
                "Pass targetId for what depends on a node, sourceId for what it uses, both for how the " +
                        "source uses the target, or nodeId for both directions.",
            )
        }
        if (nodeId != null && (sourceId != null || targetId != null)) {
            return errorResponse(
                "INVALID_PARAMETER",
                "'nodeId' is given together with 'sourceId' or 'targetId'.",
                "Pass nodeId alone for both directions, or sourceId and targetId for one.",
            )
        }

        val model = graphService.model
        val hierarchy = model.hierarchy
        val lifted = mutableListOf<Map<String, Long>>()
        fun resolve(id: Long?): Pair<HGNode?, Map<String, Any?>?> {
            if (id == null) return null to null
            val node = model.lookupNode(id) ?: return null to nodeNotFound(id)
            val type = typeOf(hierarchy, node)
            if (type !== node) lifted += linkedMapOf("memberId" to id, "typeId" to type.identifier as Long)
            return type to null
        }
        val (source, sourceError) = resolve(sourceId)
        sourceError?.let { return it }
        val (target, targetError) = resolve(targetId)
        targetError?.let { return it }
        val (node, nodeError) = resolve(nodeId)
        nodeError?.let { return it }
        if (source != null && target != null &&
            (within(hierarchy, source, target) || within(hierarchy, target, source))
        ) {
            return errorResponse(
                "INVALID_PARAMETER",
                "One end lies inside the other: the screen shows only dependencies that leave the selection.",
                "Pass two nodes of which neither contains the other, e.g. two sibling packages.",
            )
        }

        // The kinds: the names the graph has; the others are reported, and none left is an error.
        val known = DependencyFilters.dependencyKinds(hierarchy)
        val requested = kinds.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        val unknownKinds = requested.filter { it !in known }
        val shownKinds = requested.filter { it in known }
        if (requested.isNotEmpty() && shownKinds.isEmpty()) {
            return linkedMapOf(
                "error" to linkedMapOf<String, Any?>(
                    "code" to "INVALID_KIND",
                    "message" to "No dependency in the graph has the kind${if (unknownKinds.size > 1) "s" else ""} " +
                            "${unknownKinds.joinToString { "'$it'" }}.",
                    "valid_kinds" to known,
                    "recovery" to "Use kinds from valid_kinds, or leave 'kinds' out for every kind.",
                )
            )
        }
        val allowed = shownKinds.takeIf { it.isNotEmpty() }
            ?.mapNotNullTo(java.util.EnumSet.noneOf(DependencyKind::class.java)) { DependencyKind.fromValue(it) }

        // What the screen lists: the selection's dependencies in the directions shown, narrowed to the pick.
        val selected = node ?: source ?: target!!
        fun counted(dependencies: List<HGCoreDependency>) =
            dependencies.distinct().map { it to DependencyFilters.weight(it, allowed) }.filter { it.second > 0 }
        val outgoingListed = if (node != null || source != null) {
            counted(
                hierarchy.accumulatedOutgoing(selected)
                    .filter { !within(hierarchy, it.to, selected) }
                    .filter { target == null || within(hierarchy, it.to, target) }
            )
        } else null
        val incomingListed = if (node != null || source == null) {
            counted(hierarchy.accumulatedIncoming(selected).filter { !within(hierarchy, it.from, selected) })
        } else null
        val counted = outgoingListed.orEmpty() + incomingListed.orEmpty()

        val view = viewService.currentView()?.entry?.name
        val params = mutableListOf<String>()
        if (view != null) params += "view=" + encode(view)
        params += "selected_ids=${selected.identifier}"
        // Without a direction, the screen's automatic view shows both when the node has both.
        if (node == null) params += "dependency_direction=" + if (source != null) "outgoing" else "incoming"
        if (source != null && target != null) {
            params += "uses_pick_ids=${target.identifier}"
            // Uses is filtered to the target as well: every other top-level node ignored, and a target below the
            // top level kept as the exception under its ignored top-level ancestor (the nearest mark decides).
            val top = topLevelOf(hierarchy, target)
            val ignored = hierarchy.childrenOf(hierarchy.rootNode).filter { it !== top }.toMutableList()
            if (top !== target) ignored += top
            if (ignored.isNotEmpty()) params += "uses_ignored_ids=" + ignored.joinToString(",") { "${it.identifier}" }
            if (top !== target) params += "uses_kept_ids=${target.identifier}"
        }
        if (shownKinds.isNotEmpty()) params += "dependency_kinds=" + shownKinds.joinToString(",")
        val url = uiUrl + "?" + params.joinToString("&")
        if (url.length > MAX_URL_LENGTH) {
            return errorResponse(
                "LINK_TOO_LONG",
                "The link would be ${url.length} characters, more than a browser request carries ($MAX_URL_LENGTH).",
                "Pass fewer kinds, or a shorter view name.",
            )
        }

        val summary = linkedMapOf<String, Any?>(
            "weight" to counted.sumOf { it.second },
            "type_pair_count" to counted.size,
        )
        if (source != null && target != null) summary["connected"] = counted.isNotEmpty()
        if (node != null) {
            summary["incoming"] = linkedMapOf(
                "weight" to incomingListed!!.sumOf { it.second },
                "type_pair_count" to incomingListed.size,
            )
            summary["outgoing"] = linkedMapOf(
                "weight" to outgoingListed!!.sumOf { it.second },
                "type_pair_count" to outgoingListed.size,
            )
        }
        summary["lifted"] = lifted
        summary["unknown_kinds"] = unknownKinds
        // Only a link the server built for its own UI: the part after the UI's base.
        if (show == true) summary["shown_in_tabs"] = uiEvents.show(url.removePrefix(uiUrl))
        return linkedMapOf("url" to url, "view" to view, "summary" to summary)
    }

    /** [node], or for a method or field the type that declares it: the screen ends at types (#89). */
    private fun typeOf(hierarchy: Hierarchy, node: HGNode): HGNode {
        var current = node
        while (current.kind == JavaNodeKind.METHOD || current.kind == JavaNodeKind.FIELD) {
            current = hierarchy.parentOf(current) ?: return node
        }
        return current
    }

    /** The ancestor of [node] (or [node] itself) right below the hierarchy's root: a top-level node of the trees. */
    private fun topLevelOf(hierarchy: Hierarchy, node: HGNode): HGNode {
        var current = node
        while (true) {
            val parent = hierarchy.parentOf(current) ?: return current
            if (parent === hierarchy.rootNode) return current
            current = parent
        }
    }

    private fun within(hierarchy: Hierarchy, node: HGNode, anchor: HGNode): Boolean =
        NodeController.isWithin(hierarchy, node, setOf(anchor.identifier))

    private fun encode(value: String): String = URLEncoder.encode(value, StandardCharsets.UTF_8)

    private fun nodeNotFound(id: Long) = errorResponse(
        "NODE_NOT_FOUND",
        "No node with id $id exists in the graph${viewService.currentView()?.let { " (view '${it.entry.name}')" } ?: ""}.",
        "Use find_node to look up the correct node ID.",
    )

    private fun errorResponse(code: String, message: String, recovery: String): Map<String, Any?> =
        mapOf("error" to linkedMapOf<String, Any?>("code" to code, "message" to message, "recovery" to recovery))

    companion object {
        /** Below the server's default limit for the request line and headers (8 KB). */
        const val MAX_URL_LENGTH = 7000
    }
}
