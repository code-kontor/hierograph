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
package io.hierograph.graphstore.jvm.archive.internal

import dev.hardwood.InputFile
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap

/**
 * The tables of one artifact of a snapshot, as [TableSources.resolve] finds them: each opened as a Hardwood
 * [InputFile], or `null` for a table the artifact does not have. `SnapshotSources` hands these out as its
 * `ArtifactSource`s; this package does not know that type, so it depends on nothing above it.
 */
internal interface TableSource {
    val name: String
    fun table(file: String): InputFile?
}

/**
 * Resolves a snapshot to its [TableSource]s, reading archives **in place**: a table inside an archive is read
 * from its byte range in the archive file, never extracted. See `spec/hierograph-graphstore-format.md` §2.
 *
 * A snapshot directory yields one source per entry whose name ends in the archive extension, in name order: a
 * directory (exploded artifact) is read as it is; a file is an archive, or a `collect` container whose
 * entries are archives — then each inner archive is a source of its own. A directory without such entries
 * holds the tables directly (the unpacked layout) and is one source. A path to a single archive file is read
 * like a snapshot directory holding just that file.
 *
 * Every table is read with positional reads ([RangeInputFile]), never memory-mapped, so a snapshot can be
 * deleted while it is open. The parsed central directory of each archive file is cached by (path, size,
 * last-modified); entries for files that no longer exist are dropped on the next resolution.
 */
internal object TableSources {

    /** The sources of the snapshot at [path]; [extension] is the archive extension (`.hierograph`). */
    fun resolve(path: Path, extension: String): List<TableSource> {
        purge()
        if (!Files.isDirectory(path)) {
            return if (Files.isRegularFile(path) && path.fileName.toString().endsWith(extension)) {
                archiveFile(path, extension)
            } else {
                listOf(DirectorySource(path))
            }
        }
        val artifacts = Files.list(path).use { stream ->
            stream.filter { it.fileName.toString().endsWith(extension) }.sorted().toList()
        }
        if (artifacts.isEmpty()) return listOf(DirectorySource(path))
        return artifacts.flatMap { if (Files.isDirectory(it)) listOf(DirectorySource(it)) else archiveFile(it, extension) }
    }

    private class Cached(val size: Long, val modified: Long, val sources: List<TableSource>)

    private val cache = ConcurrentHashMap<Path, Cached>()

    /** The sources of one archive file: itself, or the archives inside it when it is a container. */
    private fun archiveFile(path: Path, extension: String): List<TableSource> {
        val size = Files.size(path)
        val modified = Files.getLastModifiedTime(path).toMillis()
        cache[path]?.let { if (it.size == size && it.modified == modified) return it.sources }
        val blob = Blob.FileRange(path, 0, size)
        val entries = ZipIndex.read(blob)
        val inner = entries.filter { it.name.endsWith(extension) }
        val sources = if (inner.isEmpty()) {
            listOf(ArchiveSource(path.fileName.toString(), blob, entries))
        } else {
            inner.sortedBy { it.name }.map { e -> nestedSource("${path.fileName}!/${e.name}", blob, e) }
        }
        cache[path] = Cached(size, modified, sources)
        return sources
    }

    /**
     * An archive inside a container. STORED (as `hierograph:collect` writes it), it is a byte range of the
     * container and its index is parsed once; otherwise it is inflated into memory on each table read, and
     * nothing of it is cached.
     */
    private fun nestedSource(label: String, container: Blob, entry: ZipEntryRef): TableSource =
        if (entry.method == ZipIndex.STORED) {
            val blob = container.slice(entry.dataOffset, entry.size)
            ArchiveSource(label, blob, ZipIndex.read(blob))
        } else {
            object : TableSource {
                override val name = label
                override fun table(file: String): InputFile? {
                    val blob = ZipIndex.content(container, entry)
                    return ArchiveSource(label, blob, ZipIndex.read(blob)).table(file)
                }
            }
        }

    private fun purge() {
        cache.keys.removeIf { !Files.exists(it) }
    }
}

/** An exploded artifact, or the unpacked layout: the tables are files in [dir]. */
internal class DirectorySource(private val dir: Path) : TableSource {
    override val name: String = dir.fileName?.toString() ?: dir.toString()
    override fun table(file: String): InputFile? {
        val path = dir.resolve(file)
        if (!Files.isRegularFile(path)) return null
        return RangeInputFile(Blob.FileRange(path, 0, Files.size(path)), "$name/$file")
    }
}

/** An archive: each table is an entry of [blob]; a STORED one is read in place, any other inflated. */
internal class ArchiveSource(
    override val name: String,
    private val blob: Blob,
    entries: List<ZipEntryRef>,
) : TableSource {
    private val byName = entries.associateBy { it.name }
    override fun table(file: String): InputFile? {
        val entry = byName[file] ?: return null
        val content = ZipIndex.content(blob, entry)
        return RangeInputFile(content, "$name!/$file")
    }
}
