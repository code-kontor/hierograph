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
package io.hierograph.graphstore.jvm.archive

import dev.hardwood.InputFile
import io.hierograph.graphstore.jvm.archive.internal.TableSource
import io.hierograph.graphstore.jvm.archive.internal.TableSources
import java.nio.file.Path

/**
 * One artifact of a snapshot: opens its tables (`types.parquet`, …) as Hardwood [InputFile]s, or `null`
 * for a table the artifact does not have.
 */
interface ArtifactSource {
    val name: String
    fun table(file: String): InputFile?
}

/**
 * Resolves a snapshot to its [ArtifactSource]s, reading archives **in place**: a table inside a
 * `.hierograph` archive is read from its byte range in the archive file, never extracted. See
 * `spec/hierograph-graphstore-format.md` §2.
 *
 * A snapshot directory yields one source per `*.hierograph` entry, in name order: a directory (exploded
 * artifact) is read as it is; a file is an archive, or a `collect` container whose entries are archives —
 * then each inner archive is a source of its own. A directory without such entries holds the tables
 * directly (the unpacked layout) and is one source. A path to a single `.hierograph` file is read like a
 * snapshot directory holding just that file.
 *
 * Tables are read with positional reads, never memory-mapped, so a snapshot can be deleted while it is
 * open; the parsed index of each archive file is cached. The resolution lives in [TableSources].
 */
object SnapshotSources {

    fun of(parquetDir: Path): List<ArtifactSource> =
        TableSources.resolve(parquetDir, HierographArchive.EXTENSION).map(::Source)

    /** A [TableSource] as an [ArtifactSource]. */
    private class Source(private val tables: TableSource) : ArtifactSource {
        override val name: String get() = tables.name
        override fun table(file: String): InputFile? = tables.table(file)
    }
}
