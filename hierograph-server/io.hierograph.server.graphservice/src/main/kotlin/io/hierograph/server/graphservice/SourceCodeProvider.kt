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

import io.hierograph.graphstore.jvm.store.GraphStore
import io.hierograph.graphstore.jvm.archive.ParquetReader
import io.hierograph.graphstore.jvm.store.detail.DetailQuery
import io.hierograph.graphstore.jvm.store.detail.DetailQueryEngine
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy
import io.hierograph.hierarchicalgraph.model.api.NodeHandle
import io.hierograph.server.mapping.GraphStoreNodeSource
import org.springframework.stereotype.Component
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.file.Files
import java.nio.file.Path

/**
 * A type's source code and the references it makes, line by line (#87): the text of the file the type's class
 * file names, and the detail dependencies of every type compiled from that file (the type, its nested types,
 * other types of the file), each with the line it is on.
 *
 * Only a file [SourceFiles] finds in a source root the type's artifact declares is ever read, so the server
 * serves no other file. A file over [MAX_BYTES] is not served.
 */
@Component
class SourceCodeProvider(private val graphService: HierarchicalGraphService) {

    /**
     * The source of [node]: the file at [path] (relative to the workspace, with `/`; relative to its source root
     * when it lies outside the workspace), its [language] (from the file's extension), its [text], and the
     * [references] of the types compiled from it, in line order; `null` references while the detail data is
     * being rebuilt.
     */
    data class SourceCode(
        val node: INode,
        val path: String,
        val language: String,
        val text: String,
        val references: List<SourceReference>?,
    )

    /**
     * One reference in the source: a detail dependency of [kind] from [fromMember] of [fromType] (`null` for
     * the type itself, e.g. `extends`) to [targetType], or its member [targetMember]; [target] is the target
     * type's node, `null` when the graph has none. [line] is where it is, [exact] whether the line is the
     * reference's own: a reference in a method's code has its line; a method's return, parameter and thrown
     * types have the method's first line ([exact] false); a declaration (a supertype, a field's type, an
     * annotation) has none.
     */
    data class SourceReference(
        val line: Int?,
        val exact: Boolean,
        val kind: String,
        val fromType: String,
        val fromMember: String?,
        val target: INode?,
        val targetType: String,
        val targetMember: String?,
    )

    /** The source of the type [node]; `null` when it is not a type of the workspace, or its file is not found. */
    fun sourceOf(node: INode): SourceCode? {
        if (!graphService.isGraphAvailable || node.kind !in JavaNodeKind.TYPES) return null
        val fqn = source(node)?.qualifiedName ?: return null
        val hierarchy = graphService.model.hierarchy
        val artifact = artifactOf(hierarchy, node) ?: return null
        val dir = Path.of(graphService.parquetDirectory)
        val reader = ParquetReader()
        val sourceFile = reader.readTypeRows(dir, setOf(fqn)).firstOrNull { it.artifact == artifact }?.sourceFile ?: return null
        val (root, file) = SourceFiles.find(graphService.sourceRoots(artifact), fqn, sourceFile) ?: return null
        if (Files.size(file) > MAX_BYTES) return null
        val text = decode(Files.readAllBytes(file))
        val path = relative(graphService.buildRootDirectory, file) ?: relative(root, file) ?: return null

        // The types compiled from the file: the package's types of this artifact whose class file names it.
        val candidates = packageOf(hierarchy, node)?.let { pkg -> hierarchy.childrenOf(pkg) }.orEmpty()
            .filter { it.kind in JavaNodeKind.TYPES }
            .mapNotNullTo(hashSetOf(fqn)) { source(it)?.qualifiedName }
        val fileTypes = reader.readTypeRows(dir, candidates)
            .filter { it.artifact == artifact && it.sourceFile == sourceFile }
            .mapTo(linkedSetOf(fqn)) { it.fqn }

        val references = graphService.readyDetailDir()?.let { detailDir ->
            referencesOf(detailDir, artifact, fileTypes, hierarchy, graphService.graphStore)
        }
        return SourceCode(node, path, languageOf(file), text, references)
    }

    private fun referencesOf(
        detailDir: Path,
        artifact: String,
        types: Set<String>,
        hierarchy: IHierarchy,
        store: GraphStore?,
    ): List<SourceReference> =
        DetailQueryEngine(detailDir).query(DetailQuery(fromTypes = types))
            .filter { (it.fromArtifact == null || it.fromArtifact == artifact) && it.toType !in PRIMITIVES }
            .map { d ->
                val targetNode = store?.let { s -> s.resolveType(d.fromArtifact ?: artifact, d.toType) ?: s.typeByFqn(d.toType) }
                SourceReference(
                    line = d.line,
                    exact = d.line != null && d.kind !in SIGNATURE_KINDS,
                    kind = d.kind.value,
                    fromType = d.fromType,
                    fromMember = memberOf(d.fromKey),
                    target = targetNode?.let { hierarchy.lookupNode(NodeHandle.of(it.key)) },
                    targetType = d.toType,
                    targetMember = memberOf(d.toKey),
                )
            }
            .sortedWith(compareBy({ it.line ?: Int.MAX_VALUE }, { it.kind }, { it.targetType }))

    private fun source(node: INode): GraphStoreNodeSource? = node.nodeSource as? GraphStoreNodeSource

    private fun artifactOf(hierarchy: IHierarchy, node: INode): String? {
        var n: INode? = node
        while (n != null && n.kind != JavaNodeKind.MODULE) n = hierarchy.parentOf(n)
        return n?.let { source(it)?.key }?.takeIf { it != GraphStore.EXTERNAL_ARTIFACT_KEY }
    }

    private fun packageOf(hierarchy: IHierarchy, node: INode): INode? {
        var n: INode? = hierarchy.parentOf(node)
        while (n != null && n.kind != JavaNodeKind.PACKAGE && n.kind != JavaNodeKind.MODULE) n = hierarchy.parentOf(n)
        return n
    }

    companion object {
        /** The largest file served: 2 MiB. */
        const val MAX_BYTES = 2L * 1024 * 1024

        /** Primitive types and `void`: a reference to one is no dependency. */
        private val PRIMITIVES = setOf("void", "boolean", "byte", "char", "short", "int", "long", "float", "double")

        /** The kinds whose line is their method's first line, not their own. */
        private val SIGNATURE_KINDS = setOf(DependencyKind.RETURNS, DependencyKind.PARAMETER_TYPE, DependencyKind.THROWS)

        /** The member part of a detail key (`a.B#void run()` → `void run()`); `null` for a type key. */
        fun memberOf(key: String): String? = key.substringAfter('#', missingDelimiterValue = "").ifEmpty { null }

        /** The language of a source file, by its extension: `java`, `kotlin`, `groovy`, `scala`, or `text`. */
        fun languageOf(file: Path): String = when (file.fileName.toString().substringAfterLast('.', "").lowercase()) {
            "java" -> "java"
            "kt", "kts" -> "kotlin"
            "groovy" -> "groovy"
            "scala" -> "scala"
            else -> "text"
        }

        /** UTF-8, with any malformed byte replaced rather than failing the request. */
        private fun decode(bytes: ByteArray): String = Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPLACE)
            .onUnmappableCharacter(CodingErrorAction.REPLACE)
            .decode(ByteBuffer.wrap(bytes))
            .toString()

        private fun relative(base: Path, file: Path): String? {
            val b = base.toAbsolutePath().normalize()
            val f = file.toAbsolutePath().normalize()
            if (!f.startsWith(b)) return null
            return b.relativize(f).joinToString("/")
        }
    }
}
