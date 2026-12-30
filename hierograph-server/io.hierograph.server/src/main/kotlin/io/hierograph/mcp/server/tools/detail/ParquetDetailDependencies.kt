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
package io.hierograph.mcp.server.tools.detail

import io.hierograph.graphstore.jvm.store.detail.DetailEnricher
import io.hierograph.graphstore.jvm.store.detail.DetailQuery
import io.hierograph.graphstore.jvm.store.detail.DetailQueryEngine
import io.hierograph.graphstore.jvm.store.detail.NodeDisplay
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.Dependency
import io.hierograph.graphstore.jvm.store.GraphStore
import io.hierograph.graphstore.jvm.store.model.Node
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.NodeHandle
import io.hierograph.server.mapping.GraphStoreNodeSource
import io.hierograph.server.mapping.JavaEdgeAttributes
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.api.NodeMetadata
import io.hierograph.server.graphservice.HierarchicalGraphService
import io.hierograph.server.graphservice.pagination.DataHashProvider
import io.hierograph.mcp.server.pagination.PageResult
import io.hierograph.mcp.server.pagination.PaginationSpec
import io.hierograph.mcp.server.pagination.Paginator
import io.hierograph.mcp.server.pagination.QueryHash
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component

/**
 * The detail level of `outgoing_dependencies` and `incoming_dependencies`. It resolves the scope over
 * the in-memory model, reads member-level edges from `dependencies.parquet` via [DetailQueryEngine]
 * plus the load-derived edges, and maps them into the response shape using content-addressed
 * [NodeHandle]s for every endpoint.
 *
 * Scopes are containers (root / module / package / type), or a method or field, which narrows its declaring
 * type's rows to that member. One side may be open (`null`): the open form lists the dependencies of the other
 * side from or to anywhere, and its summaries weigh the open side's drill-down against the whole graph. Endpoint ids line up with `find_node` / `list_children`: members
 * are hierarchy nodes, so a member endpoint is its (artifact-scoped) member node's handle; only
 * members of unscanned owners fall back to a stable but non-navigable `NodeHandle.of(memberKey)`
 * (see [HierarchicalGraphService.memberHandle]).
 */
@Component
class ParquetDetailDependencies(
    graphService: HierarchicalGraphService,
    private val dataHashProvider: DataHashProvider,
) : AbstractDetailTool(graphService), IDetailDependencies {

    private val log = LoggerFactory.getLogger(ParquetDetailDependencies::class.java)

    override fun detailDependencies(
        fromId: Long?,
        toId: Long?,
        relationship: String?,
        limit: Int?,
        cursor: String?,
        spec: PaginationSpec,
        parameterPosition: Int?,
    ): Map<String, Any?> {

        val effectiveRel = relationship?.takeIf { it.isNotBlank() }
        if (effectiveRel != null && effectiveRel !in RELATIONSHIP_KINDS) {
            return errorResponse(
                "INVALID_RELATIONSHIP",
                "Invalid relationship: '$effectiveRel'. Allowed values: ${RELATIONSHIP_KINDS.joinToString()}.",
                "Use one of the allowed relationship values, or omit relationship.",
            )
        }
        // A position selects parameter rows: it implies the two parameter relationships when relationship is
        // omitted, and contradicts any other relationship, whose rows never carry a position.
        if (parameterPosition != null && parameterPosition < 0) {
            return errorResponse(
                "INVALID_PARAMETER",
                "Invalid parameterPosition: $parameterPosition. Parameter positions are 0-based and never negative.",
                "Pass 0 for the first parameter, 1 for the second, and so on.",
            )
        }
        if (parameterPosition != null && effectiveRel != null && effectiveRel !in PARAMETER_RELATIONSHIPS) {
            return errorResponse(
                "INVALID_PARAMETER",
                "parameterPosition applies only to the relationships ${PARAMETER_RELATIONSHIPS.joinToString()}; " +
                    "'$effectiveRel' rows have no parameter position.",
                "Set relationship to one of ${PARAMETER_RELATIONSHIPS.joinToString()} or omit it, or remove parameterPosition.",
            )
        }

        val store = graphService.graphStore
            ?: return errorResponse(
                "DETAIL_UNAVAILABLE",
                "No detail-level data is available for the loaded graph.",
                "Use detailLevel='type' for the type-level edges.",
            )
        val parquetDir = readyDetailDir() ?: return detailRebuilding()

        require(fromId != null || toId != null) { "at most one scope may be open" }
        // A null id is the open side: unconstrained, so it has no node.
        val fromNode = fromId?.let {
            resolveNodeOrRoot(it)
                ?: return errorResponse("NODE_NOT_FOUND", "No node with id $it exists in the graph.", "Use find_node to look up the correct node ID.")
        }
        val toNode = toId?.let {
            resolveNodeOrRoot(it)
                ?: return errorResponse("NODE_NOT_FOUND", "No node with id $it exists in the graph.", "Use find_node to look up the correct node ID.")
        }

        val queryHash = QueryHash.of(
            mapOf(
                "fromId" to fromId, "toId" to toId, "relationship" to effectiveRel, "detailLevel" to "detail",
                "parameterPosition" to parameterPosition,
            ),
        )

        // A member scope (method or field) is its declaring type's scope, narrowed below to the rows whose
        // endpoint on that side is the member itself.
        val fromMember = fromNode?.let { memberKeyOf(it) }
        val toMember = toNode?.let { memberKeyOf(it) }
        // Only the depending side is extended by its supertypes: what a type inherits is code it runs. The
        // target side stays the scope's own types; dispatch into it comes from the load-derived virtual calls.
        // An open side has no scope (null): it constrains nothing.
        val ownFromScope = fromNode?.let { typeNodesIn(scopeOf(it)) }
        val toScope = toNode?.let { typeNodesIn(scopeOf(it)) }
        // A supertype that lies in the target scope contributes nothing: its code only references the target,
        // so its rows describe the target's internals, never a use of the target by the source. It is dropped
        // after the closure is taken, so supertypes reached through it (outside the target) still count. With
        // an open target, no supertype is dropped.
        val toIds = toScope?.mapTo(HashSet()) { it.identifier }
        val fromScope = ownFromScope?.let { own ->
            val ownFromIds = own.mapTo(HashSet()) { it.identifier }
            withSupertypes(own).filter { it.identifier in ownFromIds || toIds == null || it.identifier !in toIds }
        }
        val fromTypes = fromScope?.mapTo(linkedSetOf()) { NodeMetadata.getQualifiedName(it) }
        val toTypes = toScope?.mapTo(linkedSetOf()) { NodeMetadata.getQualifiedName(it) }
        // The depending scope's own types, without the supertypes the closure adds: a row outside them is
        // inherited. An open depending side has no closure, so none of its rows is inherited.
        val ownFromTypes = ownFromScope?.mapTo(HashSet()) { NodeMetadata.getQualifiedName(it) }
        if (fromTypes?.isEmpty() == true || toTypes?.isEmpty() == true) {
            // Even an empty result honours the cursor contract: a malformed or stale cursor is an error.
            if (cursor != null) {
                val check = Paginator.paginate(emptyList<Any>(), spec, queryHash, dataHashProvider.dataHash, cursor, limit)
                if (check is PageResult.Failed) return check.error.toResponse()
            }
            return emptyResult(fromNode, toNode, effectiveRel)
        }

        // Pull the whole scoped edge set (own pagination below), then keep only edges whose endpoint
        // types are known to the GraphStore, so the detail layer never surfaces a type without a handle.
        // A row's types resolve in the context of the artifact that holds the row: its depending type is that
        // artifact's own definition, its target the definer that artifact's classpath picks. Without a known
        // artifact (unpacked snapshots, load-derived rows), an FQN resolves to its first definer.
        fun fromTypeNode(r: Dependency): Node? = r.fromArtifact?.let { store.typeIn(it, r.fromType) } ?: store.typeByFqn(r.fromType)
        fun toTypeNode(r: Dependency): Node? = r.fromArtifact?.let { store.resolveType(it, r.toType) } ?: store.typeByFqn(r.toType)
        fun handle(n: Node): Long = NodeHandle.of(n.key)
        fun memberHandle(owner: Node, key: String): Long =
            store.memberOf(owner, key)?.let { handle(it) } ?: graphService.memberHandle(key)
        // The scopes' type nodes (the depending side with its closure): a row of a same-FQN type in another artifact is not in scope.
        // An open side accepts any type the GraphStore knows that the hierarchy has: a view's excluded types are not.
        val fromScopeHandles = fromScope?.mapTo(HashSet()) { it.identifier as Long }
        val toScopeHandles = toScope?.mapTo(HashSet()) { it.identifier as Long }
        val model = graphService.model
        fun inScope(n: Node, handles: Set<Long>?): Boolean =
            if (handles != null) handle(n) in handles else model.lookupNode(handle(n)) != null
        // Parquet direct edges + the load-derived hierarchy edges (overrides / virtual + resolved calls),
        // both scoped the same way; derived edges are the cross-artifact ones no single scan could see.
        val effectiveKind = effectiveRel?.let { DependencyKind.fromValue(it) }
        // Derived rows carry no parameter position, so a position filter leaves none of them.
        val derived = if (parameterPosition == null) graphService.derivedDependencies(fromTypes, toTypes, effectiveKind) else emptyList()
        val derivedRows = derived.toHashSet()
        val raw = DetailQueryEngine(parquetDir)
            .query(DetailQuery(fromTypes = fromTypes, toTypes = toTypes, kind = effectiveKind, parameterIndex = parameterPosition)) + derived
        val scoped = raw.filter {
            fromTypeNode(it)?.let { n -> inScope(n, fromScopeHandles) } == true &&
                toTypeNode(it)?.let { n -> inScope(n, toScopeHandles) } == true &&
                (fromMember == null || it.fromKey == fromMember) && (toMember == null || it.toKey == toMember)
        }

        // A member reference names the member as compiled, on the receiver's static type, which may only inherit
        // it. Such a row points at the declaration in the nearest supertype that declares it, and names the
        // receiver separately. Resolved once per (receiver, key).
        val declarations = HashMap<Pair<String, String>, Node?>()
        fun inheritedDeclaration(r: Dependency): Node? {
            if ('#' !in r.toKey) return null
            val receiver = toTypeNode(r) ?: return null
            if (store.memberOf(receiver, r.toKey) != null) return null
            return declarations.getOrPut(receiver.key to r.toKey) { declaringMember(store, receiver, r.toKey) }
        }
        // The load-derived resolved call of a call site whose stored row now names the same declaration says
        // the same thing twice; the stored row, which keeps the receiver, stays.
        // Compared as whole rows (kind and line included) without the artifact, which derived rows do not carry.
        val resolvedSites = scoped.filter { it !in derivedRows }.mapNotNullTo(HashSet()) { r ->
            inheritedDeclaration(r)?.let { r.copy(toKey = it.fqn, toType = store.node(it.parent!!)!!.fqn, fromArtifact = null) }
        }
        // Sorted as a whole, in the engine's order, so the derived rows take their place among the stored
        // ones rather than trailing them.
        val edges = scoped.filter { it !in derivedRows || it.copy(fromArtifact = null) !in resolvedSites }
            .sortedWith(Dependency.ORDER)

        // Endpoint id = content-addressed handle: a type by its model node key, a member by its member node.
        fun fromHandle(r: Dependency): Long = fromTypeNode(r)!!.let { if ('#' in r.fromKey) memberHandle(it, r.fromKey) else handle(it) }
        fun toHandle(r: Dependency): Long =
            inheritedDeclaration(r)?.let { handle(it) }
                ?: toTypeNode(r)!!.let { if ('#' in r.toKey) memberHandle(it, r.toKey) else handle(it) }

        // --- summaries over the full (filtered) set ---------------------------------------
        val byRelationship = sortedMapOf<String, Int>()
        val sourceTypeCounts = LinkedHashMap<Long, Int>()
        fun inherited(e: Dependency) = ownFromTypes != null && e.fromType !in ownFromTypes
        val inheritedCount = edges.count(::inherited)
        for (e in edges) {
            byRelationship.merge(e.kind.value, 1, Int::plus)
            sourceTypeCounts.merge(handle(fromTypeNode(e)!!), 1, Int::plus)
        }
        if (effectiveRel != null) byRelationship.putIfAbsent(effectiveRel, 0)
        val bySourceType = sourceTypeCounts.entries.sortedByDescending { it.value }.take(10)
            .map { (handle, count) -> linkedMapOf<String, Any>("type" to handle, "edge_count" to count) }

        // --- map to edge rows (engine order is already stable), keeping each ref with its row ----
        val mapped = edges.map { ref ->
            val row = linkedMapOf<String, Any?>(
                "from" to fromHandle(ref),
                "from_parent" to handle(fromTypeNode(ref)!!),
                "to" to toHandle(ref),
            )
            val declaration = inheritedDeclaration(ref)
            if (declaration != null) {
                row["to_parent"] = handle(store.node(declaration.parent!!)!!)
                row["receiver"] = handle(toTypeNode(ref)!!)
            } else if ('#' in ref.toKey) {
                row["to_parent"] = handle(toTypeNode(ref)!!)
            }
            row["relationship"] = ref.kind.value
            // Parameter rows name their parameter, with the field names `method_details` uses.
            ref.parameterIndex?.let { position ->
                row["parameter"] = linkedMapOf<String, Any?>("position" to position.toLong(), "name" to ref.parameterName)
            }
            row["location"] = ref.line?.let { mapOf("line_number" to it.toLong()) }
            if (inherited(ref)) row["inherited"] = true
            Row(row, ref)
        }

        // --- summaries over the hierarchy (model-only) ------------------------------------
        val hierarchy = graphService.model.hierarchy
        // An open side drills down from the root and weighs against the whole graph: a child's weight to (or
        // from) anywhere is the sum of its accumulated outgoing (incoming) dependencies, its own subtree included,
        // as in the type-level open form.
        fun weightTo(child: INode): Int = toNode?.let { hierarchy.getAggregatedDependency(child, it)?.aggregatedWeight ?: 0 }
            ?: hierarchy.accumulatedOutgoing(child).sumOf { it.weight }
        fun weightFrom(child: INode): Int = fromNode?.let { hierarchy.getAggregatedDependency(it, child)?.aggregatedWeight ?: 0 }
            ?: hierarchy.accumulatedIncoming(child).sumOf { it.weight }
        val bySourceNodes = drillDown(hierarchy, fromNode ?: hierarchy.rootNode, ::weightTo)
        val byTargetNodes = drillDown(hierarchy, toNode ?: hierarchy.rootNode, ::weightFrom)

        // --- paginate, within the response budget -----------------------------------------
        // The node display reads Parquet. The first page rendered is the largest; every smaller one the budget
        // leads to is a prefix of it, so one lookup serves them all.
        val enricher = DetailEnricher(store, parquetDir)
        var display: Map<String, NodeDisplay>? = null
        return Paginator.respond(
            mapped, spec, queryHash, dataHashProvider.dataHash, cursor, limit,
            tooLarge = "Narrow the scope: pass a toId, a smaller fromId (a type or a member instead of a module), " +
                "or a relationship filter.",
        ) { page ->
            val shown = display ?: enricher.nodesFor(page.items.map { it.ref }).also { display = it }
            val returnedEdges = page.items.map { it.row }

            val nodes = linkedMapOf<String, Any>()
            fromNode?.let { putSlimNode(nodes, it) }
            toNode?.let { putSlimNode(nodes, it) }
            for (entry in bySourceNodes + byTargetNodes) {
                graphService.model.lookupNode(entry["node"] as Long)?.let { putSlimNode(nodes, it) }
            }
            for (entry in bySourceType) {
                graphService.model.lookupNode(entry["type"] as Long)?.let { putSlimNode(nodes, it) }
            }
            for (item in page.items) {
                val ref = item.ref
                registerEndpoint(nodes, item.row["from"] as Long, ref.fromKey, shown)
                registerEndpoint(nodes, item.row["from_parent"] as Long, ref.fromType, shown)
                registerEndpoint(nodes, item.row["to"] as Long, ref.toKey, shown)
                (item.row["to_parent"] as? Long)?.let { registerEndpoint(nodes, it, ref.toType, shown) }
                (item.row["receiver"] as? Long)?.let { registerEndpoint(nodes, it, ref.toType, shown) }
            }

            val summary = linkedMapOf<String, Any?>(
                "total" to page.total,
                "returned" to returnedEdges.size,
                "truncated" to page.truncated,
                "inherited" to inheritedCount,
                "by_relationship" to byRelationship,
                "by_source_type" to bySourceType,
            )
            if (sourceTypeCounts.size > bySourceType.size) summary["others_count"] = sourceTypeCounts.size - bySourceType.size
            summary["by_source_nodes"] = bySourceNodes
            summary["by_target_nodes"] = byTargetNodes

            val result = linkedMapOf<String, Any?>(
                "nodes" to nodes,
                "from_scope" to fromNode?.identifier,
                "to_scope" to toNode?.identifier,
                "edges" to returnedEdges,
                "summary" to summary,
            )
            page.nextCursor?.let { result["next_cursor"] = it }
            result
        }
    }

    /** Pairs an edge row with the [Dependency] it came from, so pagination keeps them aligned. */
    private class Row(val row: LinkedHashMap<String, Any?>, val ref: Dependency)

    /** Puts a slim node for [handle]: a model node when it is a type, else the member display for [key]. */
    private fun registerEndpoint(nodes: MutableMap<String, Any>, handle: Long, key: String, display: Map<String, NodeDisplay>) {
        if (nodes.containsKey(handle.toString())) return
        val modelNode = graphService.model.lookupNode(handle)
        if (modelNode != null) {
            putSlimNode(nodes, modelNode)
            return
        }
        val d = display[key]
        putSlimNode(nodes, handle, d?.name ?: key.substringAfterLast('#'), d?.qualifiedName ?: key, d?.kind ?: DetailEnricher.EXTERNAL_MEMBER)
    }

    /** The member key (`<owner fqn>#<signature>`) of a method or field node; `null` for any other node. */
    private fun memberKeyOf(node: INode): String? =
        if (node.kind in JavaNodeKind.MEMBERS) NodeMetadata.getQualifiedName(node) else null

    /** The node whose subtree defines the scope: a member's declaring type, otherwise the node itself. */
    private fun scopeOf(node: INode): INode =
        if (node.kind in JavaNodeKind.MEMBERS) graphService.model.hierarchy.parentOf(node) ?: node else node

    /** The type nodes in [node]'s subtree, [node] included when it is a type. */
    private fun typeNodesIn(node: INode): List<INode> {
        val types = ArrayList<INode>()
        // `traverse` visits descendants only, so a scope that *is* a single type (a class whose children are
        // members, or a childless annotation/interface) would otherwise collect nothing.
        if (JavaNodeKind.isTypeKind(node.kind)) types.add(node)
        graphService.model.hierarchy.traverse(node) { if (JavaNodeKind.isTypeKind(it.kind)) types.add(it) }
        return types
    }

    /**
     * Extends the depending side's types by their transitive supertypes, scanned or external (the inheritance
     * closure). A type's behaviour includes what it inherits, so a call made by an inherited method belongs
     * to the dependency; rows that only the supertypes contribute are marked `inherited`. The caller drops
     * the supertypes that lie in the target scope.
     *
     * The target side is not extended. A call compiled against a supertype of a target type is not a use of
     * that type: static members, constructors and type references never reach it, and a virtual call that
     * may dispatch into it is already a load-derived `calls` row to the implementing method. Extending it
     * would attach every caller of an external interface (`Comparator`, an SDK client) to any module that
     * happens to implement it.
     */
    private fun withSupertypes(seed: List<INode>): List<INode> {
        val scope = ArrayList<INode>()
        val visited = HashSet<Any?>()
        val queue = ArrayDeque(seed)
        while (queue.isNotEmpty()) {
            val t = queue.removeFirst()
            if (!visited.add(t.identifier)) continue
            scope += t
            for (dep in graphService.model.hierarchy.outgoingOf(t)) {
                val bm = dep.attributesBitmap
                if (JavaEdgeAttributes.isSet(bm, JavaEdgeAttributes.IS_EXTENDS) || JavaEdgeAttributes.isSet(bm, JavaEdgeAttributes.IS_IMPLEMENTS)) {
                    queue.add(dep.to)
                }
            }
        }
        return scope
    }

    /**
     * The member [key] names, declared not by [receiver] but by its nearest supertype that declares it, the
     * way the JVM resolves a reference: the superclass chain first, then every supertype, nearest first.
     * `null` when no scanned supertype declares it (it is declared outside the scanned code).
     */
    private fun declaringMember(store: GraphStore, receiver: Node, key: String): Node? {
        val signature = key.substringAfter('#')
        fun declared(t: Node): Node? = store.memberOf(t, "${t.fqn}#$signature")
        fun supertypes(t: Node, superclassOnly: Boolean): List<Node> {
            val hg = graphService.model.lookupNode(NodeHandle.of(t.key)) ?: return emptyList()
            return graphService.model.hierarchy.outgoingOf(hg).filter { dep ->
                JavaEdgeAttributes.isSet(dep.attributesBitmap, JavaEdgeAttributes.IS_EXTENDS) ||
                    (!superclassOnly && JavaEdgeAttributes.isSet(dep.attributesBitmap, JavaEdgeAttributes.IS_IMPLEMENTS))
            }.mapNotNull { (it.to.nodeSource as? GraphStoreNodeSource)?.key?.let(store::node) }
        }
        val seen = hashSetOf(receiver.key)
        var t = supertypes(receiver, superclassOnly = true).singleOrNull()
        while (t != null && seen.add(t.key)) {
            declared(t)?.let { return it }
            t = supertypes(t, superclassOnly = true).singleOrNull()
        }
        val queue = ArrayDeque(supertypes(receiver, superclassOnly = false))
        val visited = hashSetOf(receiver.key)
        while (queue.isNotEmpty()) {
            val s = queue.removeFirst()
            if (!visited.add(s.key)) continue
            declared(s)?.let { return it }
            queue.addAll(supertypes(s, superclassOnly = false))
        }
        return null
    }

    /** Drill down from [node] to the first multi-child level and weight each child by [dep] to the other scope. */

    private fun resolveNodeOrRoot(nodeId: Long): INode? {
        graphService.model.lookupNode(nodeId)?.let { return it }
        val root = graphService.model.hierarchy.rootNode
        return if (root.identifier.let { it is Long && it == nodeId }) root else null
    }

    private fun emptyResult(fromNode: INode?, toNode: INode?, effectiveRel: String?): Map<String, Any?> {
        val nodes = linkedMapOf<String, Any>()
        fromNode?.let { putSlimNode(nodes, it) }
        toNode?.let { putSlimNode(nodes, it) }
        return linkedMapOf(
            "nodes" to nodes,
            "from_scope" to fromNode?.identifier,
            "to_scope" to toNode?.identifier,
            "edges" to emptyList<Any>(),
            "summary" to linkedMapOf<String, Any?>(
                "total" to 0, "returned" to 0, "truncated" to false, "inherited" to 0,
                "by_relationship" to if (effectiveRel != null) mapOf(effectiveRel to 0) else emptyMap<String, Int>(),
                "by_source_type" to emptyList<Any>(),
                "by_source_nodes" to emptyList<Any>(),
                "by_target_nodes" to emptyList<Any>(),
            ),
        )
    }


    internal companion object {

        /**
         * The drill-down of a scope ([node]) behind `by_source_nodes` / `by_target_nodes`: the next,
         * narrower scopes a caller can query at type level. From [node] it descends while a container
         * (root, module, package) has exactly one child that is itself a container, then weighs each
         * package or type below that point with [weight] (its type-level aggregated weight to the other
         * scope), drops zero weights and sorts by weight, highest first.
         *
         * The descent never enters a type: a type's children are members, which carry no type-level
         * weight. A package holding a single type therefore lists that type, and a type scope has no
         * narrower type-level scope, so its drill-down is empty.
         */
        fun drillDown(hierarchy: IHierarchy, node: INode, weight: (INode) -> Int): List<Map<String, Any?>> {
            fun isType(n: INode) = JavaNodeKind.isTypeKind(n.kind)
            var current = node
            while (!isType(current)) {
                val only = hierarchy.childrenOf(current).singleOrNull() ?: break
                if (isType(only)) break
                current = only
            }
            if (isType(current)) return emptyList()
            return hierarchy.childrenOf(current)
                .filter { it.kind !in JavaNodeKind.MEMBERS }
                .map { it to weight(it) }
                .filter { it.second > 0 }
                .sortedByDescending { it.second }
                .map { (child, w) -> linkedMapOf<String, Any?>("node" to (child.identifier as Long), "aggregated_weight" to w) }
        }

        /** The relationship values accepted by the `relationship` filter: every detail kind, derived ones included. */
        private val RELATIONSHIP_KINDS: Set<String> = DependencyKind.entries.mapTo(linkedSetOf()) { it.value }

        /** The relationships whose rows carry a parameter position, the only ones `parameterPosition` can filter. */
        private val PARAMETER_RELATIONSHIPS = listOf(DependencyKind.PARAMETER_TYPE.value, DependencyKind.PARAMETER_ANNOTATED_BY.value)
    }
}
