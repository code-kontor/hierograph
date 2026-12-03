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
package io.hierograph.graphstore.jvm.scanner

import dev.hardwood.metadata.CompressionCodec
import io.hierograph.graphstore.jvm.archive.model.ArtifactClasspath
import io.hierograph.graphstore.jvm.archive.model.Dependency
import io.hierograph.graphstore.jvm.archive.ParquetWriter
import io.hierograph.graphstore.jvm.archive.ParquetWriter.ArtifactClass
import io.hierograph.graphstore.jvm.scanner.internal.ClassScanner
import io.hierograph.graphstore.jvm.scanner.internal.ScannedClass
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import kotlin.io.path.extension
import kotlin.io.path.isDirectory

/** One scan input: a JAR file or a class directory. [key] becomes the module's artifact key. */
data class ScanArtifact(val key: String, val path: Path) {
    companion object {
        /** An artifact keyed by its file or directory name (`spring-web-7.0.8.jar`). */
        fun of(path: Path): ScanArtifact = ScanArtifact(path.fileName.toString(), path)
    }
}

/** The scanned classes (type level) and their member-level references. */
data class ScanResult(val classes: List<ArtifactClass>, val dependencies: List<Dependency>) {

    /**
     * Writes the result as one `.hierograph` artifact per artifact key under [dir]
     * (types/members/parameters/dependencies), archived or exploded as [packaging] decides. [cancelled]
     * stops the write between artifacts; see [ParquetWriter.writeArtifacts].
     */
    fun writeTo(
        dir: Path,
        codec: CompressionCodec = CompressionCodec.ZSTD,
        classpaths: Map<String, ArtifactClasspath> = emptyMap(),
        packaging: ParquetWriter.Packaging = ParquetWriter.Packaging.ARCHIVE,
        cancelled: () -> Boolean = { false },
    ) {
        Files.createDirectories(dir)
        ParquetWriter.writeArtifacts(dir, classes, dependencies, codec, classpaths, packaging, cancelled)
    }
}

/**
 * Hierograph's bytecode scanner: reads every class file of the given [ScanArtifact]s with ASM — declarations,
 * signatures and method bodies — into `ClassFacts` and detail facts (`Dependency`), using the snapshot's key
 * conventions (see `spec/hierograph-graphstore-scanner.md`). `module-info` is skipped; of a multi-release JAR, each
 * class is scanned once, in its newest version (`META-INF/versions/<n>/…` overrides the base — what runs on
 * a current JDK); `package-info` and nested/anonymous classes are types.
 *
 * The scanner emits only **direct** member edges — those a single class file answers (calls, field
 * reads/writes, return/parameter/throws types, annotations). The hierarchy-dependent edges (overrides,
 * virtual + resolved calls) are **not** derived here: a per-artifact scan cannot see across artifacts, so
 * they are computed at load over the fully-assembled graph (`HierarchyResolution` in the graph service).
 *
 * The class files of all artifacts are scanned in parallel, one task per class file on up to [parallelism]
 * threads: the work spreads evenly however unequal the artifacts are, and a single large artifact uses every
 * thread too. The results are collected in input order, so the output is identical to a sequential scan.
 */
class BytecodeScanner(val parallelism: Int = Runtime.getRuntime().availableProcessors()) {

    init {
        require(parallelism >= 1) { "parallelism must be >= 1, was $parallelism" }
    }

    /** Scans [artifacts] into one result: artifacts in input order, the classes of each in path/entry order. */
    fun scan(artifacts: List<ScanArtifact>): ScanResult =
        toResult(scanArtifacts(artifacts).flatMap { (artifact, classes) -> classes.map { artifact.key to it } })

    /**
     * Scans [artifacts] like [scan], with the result split by artifact key: one entry per distinct key, in order
     * of first appearance, each holding the classes of that key's artifacts in input order. A key whose
     * artifacts hold no class file maps to an empty result. One call scans everything on the shared pool —
     * cheaper and better balanced than one [scan] per key.
     */
    fun scanByKey(artifacts: List<ScanArtifact>): Map<String, ScanResult> {
        val byKey = LinkedHashMap<String, MutableList<Pair<String, ScannedClass>>>()
        for (artifact in artifacts) byKey.getOrPut(artifact.key) { ArrayList() }
        for ((artifact, classes) in scanArtifacts(artifacts)) classes.mapTo(byKey.getValue(artifact.key)) { artifact.key to it }
        return byKey.mapValues { (_, scanned) -> toResult(scanned) }
    }

    private fun toResult(scanned: List<Pair<String, ScannedClass>>): ScanResult {
        val classes = scanned.map { (key, c) -> ArtifactClass(key, c.facts) }
        // Direct edges only; overrides / virtual + resolved calls are derived at load (see the class doc).
        val dependencies = scanned.flatMap { it.second.dependencies }
        return ScanResult(classes, dependencies)
    }

    /** One class file of an artifact: its path or entry [name] (for error messages) and how to [read] it. */
    private class ClassFile(val name: String, val read: () -> ByteArray)

    /**
     * Scans every class file of [artifacts] as its own task; returns the per-artifact results in input order,
     * the classes of each in path/entry order.
     */
    private fun scanArtifacts(artifacts: List<ScanArtifact>): List<Pair<ScanArtifact, List<ScannedClass>>> {
        val zips = ArrayList<ZipFile>()
        try {
            val files = artifacts.map { classFiles(it.path, zips) }
            fun scanOne(artifact: ScanArtifact, file: ClassFile): ScannedClass =
                try {
                    ClassScanner.scan(file.read(), artifact.key)
                } catch (e: Exception) {
                    throw IllegalStateException("Scanning ${file.name} of ${artifact.path} failed: ${e.message}", e)
                }

            val threads = minOf(parallelism, files.sumOf { it.size })
            if (threads <= 1) return artifacts.zip(files).map { (artifact, fs) -> artifact to fs.map { scanOne(artifact, it) } }

            val counter = AtomicInteger()
            val pool = Executors.newFixedThreadPool(threads) { task ->
                Thread(task, "hierograph-scan-${counter.incrementAndGet()}").apply { isDaemon = true }
            }
            try {
                val futures = artifacts.zip(files).map { (artifact, fs) ->
                    artifact to fs.map { file -> pool.submit(Callable { scanOne(artifact, file) }) }
                }
                return futures.map { (artifact, fs) ->
                    artifact to fs.map { future ->
                        try {
                            future.get()
                        } catch (e: ExecutionException) {
                            throw e.cause ?: e
                        }
                    }
                }
            } finally {
                pool.shutdownNow()
            }
        } finally {
            zips.forEach { runCatching { it.close() } }
        }
    }

    /**
     * The class files of the artifact at [path], in path order (directory) or entry-name order (JAR). A JAR is
     * opened and added to [zips], to be closed by the caller once every file has been read.
     */
    private fun classFiles(path: Path, zips: MutableList<ZipFile>): List<ClassFile> = when {
        path.isDirectory() -> Files.walk(path).use { files ->
            files.filter { Files.isRegularFile(it) && isScannable(path.relativize(it).toString().replace('\\', '/')) }
                .sorted()
                .map { file -> ClassFile(path.relativize(file).toString()) { Files.readAllBytes(file) } }
                .toList()
        }
        path.extension == "jar" || path.extension == "zip" -> {
            val zip = ZipFile(path.toFile()).also { zips += it }
            val entries = zip.entries().asSequence().filter { !it.isDirectory }.toList()
            // Each class once, in its newest version: a multi-release overlay (META-INF/versions/<n>/…)
            // replaces the base class, as it does at run time on a current JDK.
            val byName = HashMap<String, Pair<Int, ZipEntry>>()
            for (e in entries) {
                val overlay = MULTI_RELEASE.matchEntire(e.name)
                val name = overlay?.groupValues?.get(2) ?: e.name
                val version = overlay?.groupValues?.get(1)?.toInt() ?: 0
                if (!isScannable(name)) continue
                if (version >= (byName[name]?.first ?: -1)) byName[name] = version to e
            }
            // ZipFile is thread-safe: the entries are read concurrently from the scan tasks.
            byName.toSortedMap().values.map { (_, entry) ->
                ClassFile(entry.name) { zip.getInputStream(entry).use { it.readAllBytes() } }
            }
        }
        else -> throw IllegalArgumentException("Not a JAR or class directory: $path")
    }

    private companion object {
        val MULTI_RELEASE = Regex("META-INF/versions/(\\d+)/(.+)")
    }

    private fun isScannable(relativePath: String): Boolean =
        relativePath.endsWith(".class") &&
            !relativePath.startsWith("META-INF/") &&
            relativePath.substringAfterLast('/') != "module-info.class"
}

/**
 * CLI: `scan --out <snapshot-dir> [--threads <n>] <jar-or-class-dir>...` — scans the artifacts (in parallel,
 * `--threads` defaulting to the number of cores) and writes a Parquet snapshot that the server loads with
 * `hierograph.graph.source=parquet`. Inputs may be glob patterns in their last path segment (e.g. all
 * `*.jar` files of a directory), expanded by the scanner itself — so they also work where no shell expands them
 * (quoted arguments, `mvn exec:java -Dexec.args="…"`).
 */
fun main(args: Array<String>) {
    val usage = "usage: scan --out <snapshot-dir> [--threads <n>] <jar-or-class-dir>..."
    fun option(name: String): Pair<Int, String>? {
        val i = args.indexOf(name)
        if (i < 0) return null
        require(i + 1 < args.size) { usage }
        return i to args[i + 1]
    }
    val out = option("--out") ?: throw IllegalArgumentException(usage)
    val threads = option("--threads")
    val optionIndexes = listOfNotNull(out, threads).flatMap { (i, _) -> listOf(i, i + 1) }.toSet()
    val inputs = expandInputs(args.filterIndexed { i, _ -> i !in optionIndexes }).map { ScanArtifact.of(it) }
    require(inputs.isNotEmpty()) { usage }
    val parallelism = threads?.second?.toIntOrNull() ?: Runtime.getRuntime().availableProcessors()

    val started = System.nanoTime()
    val result = BytecodeScanner(parallelism).scan(inputs)
    result.writeTo(Path.of(out.second))
    println(
        "Scanned ${inputs.size} artifacts on $parallelism threads: ${result.classes.size} types, " +
            "${result.classes.sumOf { it.facts.members.size }} members, ${result.dependencies.size} detail refs " +
            "→ ${out.second} in ${(System.nanoTime() - started) / 1_000_000} ms"
    )
}

/**
 * Expands the CLI inputs: an argument with a glob in its last path segment (`*`, `?`, `[`, `{`) becomes the
 * matching entries of its directory, sorted; any other argument is taken as is. Every resulting path must
 * exist, and a pattern must match something — both fail with a message naming the argument.
 */
internal fun expandInputs(args: List<String>): List<Path> = args.flatMap { arg ->
    val path = Path.of(arg)
    val name = path.fileName?.toString().orEmpty()
    if (name.none { it in "*?[{" }) {
        require(Files.exists(path)) { "Input not found: $arg" }
        return@flatMap listOf(path)
    }
    val dir = path.parent ?: Path.of(".")
    require(Files.isDirectory(dir)) { "Input not found: $arg (no directory $dir)" }
    val matcher = dir.fileSystem.getPathMatcher("glob:$name")
    val matches = Files.list(dir).use { entries -> entries.filter { matcher.matches(it.fileName) }.sorted().toList() }
    require(matches.isNotEmpty()) { "No input matches $arg" }
    matches
}
