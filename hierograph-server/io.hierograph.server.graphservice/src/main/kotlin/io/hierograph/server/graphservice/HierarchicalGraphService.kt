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
import io.hierograph.graphstore.jvm.store.ExternalTypeFilter
import io.hierograph.server.mapping.GraphStoreNodeSource
import io.hierograph.server.mapping.GraphStoreToHierarchicalGraphModel
import io.hierograph.graphstore.jvm.archive.ParquetReader
import io.hierograph.graphstore.jvm.store.SnapshotLoader
import io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel
import io.hierograph.hierarchicalgraph.model.api.NodeHandle
import io.hierograph.graphstore.jvm.facts.Dependency
import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.graphstore.jvm.facts.JavaNodeKind
import io.hierograph.server.graphservice.pagination.DataHash
import jakarta.annotation.PostConstruct
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Service
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.time.Duration
import kotlin.time.measureTime
import kotlin.time.measureTimedValue

@Service
class HierarchicalGraphService {

    companion object {
        private val log = LoggerFactory.getLogger(HierarchicalGraphService::class.java)

        /** `joined` of a reload result: the full load the call joined. */
        const val RELOAD = "reload"
        const val MANIFEST_APPLY = "manifest-apply"

        /** The values of [updateState]. */
        const val IDLE = "idle"
        const val PENDING = "pending"
        const val RESCANNING = "rescanning"
        const val APPLYING_MANIFEST = "applying-manifest"
        const val RELOADING = "reloading"

        /**
         * The state directory for the settings `hierograph.graph.stateDir` ([stateDirSetting]) and
         * `hierograph.graph.manifest` ([manifestFile]): the configured one, or the manifest's directory. Shared
         * with code that needs the state directory before this service exists, such as the instance check at
         * startup.
         */
        fun resolveStateDir(stateDirSetting: String?, manifestFile: String): Path =
            stateDirSetting?.trim()?.takeIf { it.isNotEmpty() }?.let { Path.of(it).toAbsolutePath().normalize() }
                ?: Path.of(manifestFile).toAbsolutePath().normalize().parent
    }

    @Value("\${hierograph.graph.dump.enabled:false}")
    private var graphDumpEnabled: Boolean = false

    /** `manifest` mode only: also scan each module's test output (as a separate `<gav>:test` artifact). */
    @Value("\${hierograph.graph.include-tests:false}")
    private var includeTests: Boolean = false

    @Value("\${hierograph.graph.dumpFile:hierarchical-graph.txt}")
    private lateinit var graphDumpFile: String

    /**
     * Where the graph's facts come from:
     * - `parquet` (default): load a pre-built Parquet snapshot directory ([parquetDir]) — the CI / push flow.
     * - `manifest`: scan the modules named in a build manifest ([manifestFile]) on the fly and
     *   write the Parquet snapshot into `<manifest dir>/snapshot`, then load that — the local-dev flow.
     */
    @Value("\${hierograph.graph.source:parquet}")
    private lateinit var graphSource: String

    /** Directory holding the Parquet snapshot tables the graph is built from; `parquet` mode. */
    @Value("\${hierograph.graph.parquetDir:parquet}")
    private lateinit var parquetDir: String

    /** Build manifest the server scans in `manifest` mode (written by the Hierograph Maven plugin). */
    @Value("\${hierograph.graph.manifest:.hierograph/manifest.json}")
    private var manifestFile: String = ".hierograph/manifest.json"

    /**
     * Where the server writes in `manifest` mode — the Parquet snapshot and the regeneration log. Empty: the
     * manifest's directory. A container sets it to its state directory, outside the read-only workspace.
     */
    @Value("\${hierograph.graph.stateDir:}")
    private var stateDirSetting: String = ""

    /**
     * The local build root: the target of path re-rooting and the working directory of regeneration. Empty: the
     * manifest's grandparent (`<build root>/.hierograph/manifest.json`). Set explicitly when the manifest lives
     * elsewhere, e.g. in a container's state directory; a manifest recorded under this root is then not relocated.
     */
    @Value("\${hierograph.graph.buildRoot:}")
    private var buildRootSetting: String = ""

    /** Watch mode (`manifest` mode only): `off` | `polling` | `native`. `native` falls back to polling for now. */
    @Value("\${hierograph.graph.watch.mode:polling}")
    private lateinit var watchMode: String

    @Value("\${hierograph.graph.watch.interval:1000}")
    private var watchIntervalMs: Long = 1000

    @Value("\${hierograph.graph.watch.settle:400}")
    private var watchSettleMs: Long = 400

    /**
     * `manifest` mode: how long, ms, no new build must arrive before the detail snapshot is written while
     * the build is calm; longer while it is busy (see [BuildActivity]).
     */
    @Value("\${hierograph.graph.detail.quiet-period:1000}")
    private var detailQuietPeriodMs: Long = 1_000

    /** Longest time, ms, a busy build's changes are collected into one rescan (`0` rescans each at once). */
    @Value("\${hierograph.graph.watch.batch.max-delay:10000}")
    private var watchBatchMaxDelayMs: Long = 10_000

    /** Reaction to edited build files (`manifest` mode, watching on): `off` | `notify` | `regenerate`. */
    @Value("\${hierograph.graph.watch.build-files:notify}")
    private var buildFilesMode: String = "notify"

    /** Regeneration command override (whitespace-separated); empty uses the command the manifest names. */
    @Value("\${hierograph.graph.regenerate.command:}")
    private var regenerateCommand: String = ""

    /** Regeneration timeout, ms; a run that takes longer is killed. */
    @Value("\${hierograph.graph.regenerate.timeout:600000}")
    private var regenerateTimeoutMs: Long = 600_000

    /** Saturation breaker: pause rebuilds once more than this many complete within the window (<= 0 disables). */
    @Value("\${hierograph.graph.watch.breaker.max-rebuilds:20}")
    private var breakerMaxRebuilds: Int = 20

    /** Saturation breaker: the trailing window, ms, over which rebuilds are counted. */
    @Value("\${hierograph.graph.watch.breaker.window:10000}")
    private var breakerWindowMs: Long = 10_000

    /** Saturation breaker: how long, ms, to serve the last good graph before retrying while tripped. */
    @Value("\${hierograph.graph.watch.breaker.cooldown:2000}")
    private var breakerCooldownMs: Long = 2_000

    /**
     * Whether the manifest still reflects the build's build files, and the regeneration runner. Created on
     * first use, after the configuration is injected.
     */
    private val buildFileMonitor by lazy {
        BuildFileMonitor(
            mode = BuildFileMonitor.Mode.parse(buildFilesMode),
            commandOverride = regenerateCommand.trim().takeIf { it.isNotEmpty() }?.split(Regex("\\s+")),
            timeoutMs = regenerateTimeoutMs,
            stateDir = stateDir(),
            inspect = {
                currentScanned?.let { scanned ->
                    BuildFileMonitor.Inspection(
                        staleFiles = manifestGraphSource.staleBuildFiles(scanned),
                        buildRoot = buildRoot(),
                        relocated = scanned.relocated,
                        buildTool = scanned.buildTool,
                        command = scanned.regenerate,
                        buildFiles = scanned.buildFiles.keys.toList(),
                    )
                }
            },
        )
    }

    /**
     * The `build_state` reported by `reload_graph` and `graph_overview`: whether the manifest reflects the
     * build's build files (`current`), a build file changed since (`stale`, with the changed files), or a
     * regeneration is running or failed. `null` outside `manifest` mode.
     */
    fun buildState(): Map<String, Any?>? = if (manifestMode) buildFileMonitor.state.toMap() else null

    private val manifestGraphSource = ManifestGraphSource()

    /** The cached per-module scans backing the live `manifest`-mode graph; incremental updates rescan into it. */
    @Volatile
    private var currentScanned: ManifestGraphSource.Scanned? = null

    /** The running file watcher, if any. */
    @Volatile
    private var watcher: GraphWatcher? = null

    /**
     * Single thread that applies watch-triggered updates, kept off the watcher's own poll/event thread.
     * Scheduled so the coalescer can re-arm its drain after a saturation-breaker cooldown.
     */
    private val updateExecutor = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "hierograph-graph-updater").apply { isDaemon = true }
    }

    /** A full load on the updater, a manifest apply or a reload, with the result a joining reload returns. */
    private class FullLoad(
        val kind: String,   // what a joining reload reports as `joined`
        val state: String,  // what [updateState] reports while it runs
        val result: CompletableFuture<Map<String, Any?>> = CompletableFuture(),
    )

    /** Guards [runningFullLoad] and [queuedReload]. */
    private val updateLock = Any()

    /** The full load running on the updater, if any; a reload arriving meanwhile joins it. */
    private var runningFullLoad: FullLoad? = null

    /** A reload submitted to the updater and not started yet; a reload arriving meanwhile joins it. */
    private var queuedReload: CompletableFuture<Map<String, Any?>>? = null

    /** What the updater is running now ([updateState]); `null` while it runs nothing. */
    @Volatile
    private var runningUpdate: String? = null

    /** Rate guard for sustained churn; `null` when disabled (max-rebuilds <= 0). Built after config is injected. */
    private val saturationBreaker: SaturationBreaker? by lazy {
        if (breakerMaxRebuilds > 0) SaturationBreaker(breakerWindowMs, breakerMaxRebuilds, breakerCooldownMs) else null
    }

    /**
     * How busy the build is, from the watcher's change reports: sets the rescan batch window and the
     * detail writer's quiet period. Lazy so it reads injected config.
     */
    private val buildActivity by lazy { BuildActivity(watchBatchMaxDelayMs, detailQuietPeriodMs) }

    /**
     * Merges watch bursts so a storm of settled changes costs ~2 rebuilds, not one each, batches the
     * changes of a busy build ([buildActivity]), and throttles sustained churn via [saturationBreaker]
     * (see [UpdateCoalescer]). Lazy so it reads injected config.
     */
    private val coalescer by lazy {
        UpdateCoalescer(updateExecutor, saturationBreaker, rescanDelayMs = { buildActivity.rescanDelayMs() }) { reload, gavs ->
            if (reload) {
                reloadFromManifest()
            } else {
                runningUpdate = RESCANNING
                try {
                    applyIncremental(gavs)
                } finally {
                    runningUpdate = null
                }
            }
        }
    }

    /**
     * True when [graphSource] selects the manifest (server-side scan) flow. A service built without Spring
     * and filled by [seed] has no source configured and is not in manifest mode.
     */
    private val manifestMode: Boolean
        get() = ::graphSource.isInitialized && graphSource.equals("manifest", ignoreCase = true)

    /**
     * Base directory for the Parquet snapshot the detail tools read: [parquetDir] in `parquet` mode, or
     * the `snapshot` directory in the state directory in `manifest` mode (async writes land in zero-padded
     * `gen-<nnnn>` subdirectories of it).
     */
    private fun snapshotDir(): Path =
        if (manifestMode) stateDir().resolve("snapshot")
        else Path.of(parquetDir)

    private fun manifestPath(): Path = Path.of(manifestFile).toAbsolutePath().normalize()

    /** [stateDirSetting], or the manifest's directory. */
    private fun stateDir(): Path = resolveStateDir(stateDirSetting, manifestFile)

    /** The explicitly configured build root, or `null` to derive it from the manifest's location. */
    private fun configuredBuildRoot(): Path? =
        buildRootSetting.trim().takeIf { it.isNotEmpty() }?.let { Path.of(it).toAbsolutePath().normalize() }

    private fun buildRoot(): Path = configuredBuildRoot() ?: ManifestGraphSource.defaultBuildRoot(manifestPath()) ?: manifestPath().parent

    /** Where the server writes its state: the configured state directory, or the manifest's directory. */
    val stateDirectory: Path get() = stateDir()

    /** The local build root: the configured one, or the one derived from the manifest's location. */
    val buildRootDirectory: Path get() = buildRoot()

    /**
     * The (local) source roots of the artifact keyed [key] (`<gav>`, or `<gav>:test` for its tests), as the
     * manifest declares them. Empty in `parquet` mode, before a manifest was read, and for a manifest from a
     * producer that records none.
     */
    fun sourceRoots(key: String): List<Path> = currentScanned?.declared?.get(key)?.sourceRoots.orEmpty()

    /**
     * The graph source and its settings: `kind` (`manifest` or `parquet`; `null` for a service filled by
     * [seed]), and the manifest, build root and watch settings in `manifest` mode or the snapshot directory in
     * `parquet` mode.
     */
    fun sourceSettings(): Map<String, Any?> = graphSourceSettings().toMap()

    /** [sourceSettings], typed. */
    fun graphSourceSettings(): GraphSourceSettings = when {
        manifestMode -> GraphSourceSettings(
            kind = GraphSourceSettings.MANIFEST,
            manifest = manifestPath().toString(),
            buildRoot = buildRoot().toString(),
            includeTests = includeTests,
            watchMode = watchMode,
            buildFilesMode = buildFilesMode,
        )
        ::graphSource.isInitialized -> GraphSourceSettings(
            kind = graphSource.lowercase(),
            parquetDir = Path.of(parquetDir).toAbsolutePath().normalize().toString(),
        )
        else -> GraphSourceSettings(kind = null)
    }

    /**
     * `manifest` mode: how many outputs the manifest declares, how many are scanned, and the ones that are not
     * compiled yet (watched, and scanned once they appear). `null` in `parquet` mode and before a manifest was
     * read. An output without sources that isn't there is neither declared nor missing: the build never writes
     * it. It stays watched, so it is scanned like any other once sources are added and compiled.
     */
    fun artifactStatus(): Map<String, Any?>? = artifacts()?.toMap()

    /** [artifactStatus], typed. */
    fun artifacts(): ArtifactStatus? {
        if (!manifestMode) return null
        val scanned = currentScanned ?: return null
        val missing = scanned.declared.values.filter { it.gav !in scanned.modules }
        val notCompiled = missing.filter { it.hasSources }
        return ArtifactStatus(
            declared = scanned.declared.size - (missing.size - notCompiled.size),
            scanned = scanned.modules.size,
            notCompiled = notCompiled.map { NotCompiledArtifact(it.gav, it.dirs.map(Path::toString)) },
        )
    }

    /**
     * The graph in service, without a walk over the graph: its build [generation][GraphSnapshot.generation],
     * data hash, when it became live, and the detail snapshot directory, which is `null` while the detail
     * snapshot for this graph is still being written. `null` while no graph is loaded.
     */
    fun snapshot(): SnapshotStatus? {
        val (live, loadedAt) = published.get() ?: return null
        return SnapshotStatus(
            generation = live.generation,
            dataHash = live.dataHash,
            loadedAt = loadedAt,
            detailDir = withPinnedSnapshot(live) { readyDetailDir() }?.toString(),
        )
    }

    /**
     * How many nodes the graph in service has, by kind and in total; `null` while no graph is loaded. Counting
     * walks the whole graph, so it happens once per snapshot and is kept until the next one goes live.
     */
    fun nodeCounts(): NodeCounts? {
        val live = snapshotRef.get() ?: return null
        countsCache.get()?.takeIf { it.first === live }?.let { return it.second }
        var modules = 0
        var packages = 0
        var types = 0
        var total = 0
        val hierarchy = live.model.hierarchy
        hierarchy.traverse(hierarchy.rootNode) { total++ }
        // Modules, packages and types count the scanned code: not the synthetic "External Types" module, which
        // holds the referenced types the scan did not cover, and its packages.
        hierarchy.traverse(hierarchy.rootNode, { node ->
            when (node.kind) {
                JavaNodeKind.MODULE -> modules++
                JavaNodeKind.PACKAGE -> packages++
                in JavaNodeKind.TYPES -> types++
            }
        }) { node -> (node.nodeSource as? GraphStoreNodeSource)?.key != GraphStore.EXTERNAL_ARTIFACT_KEY }
        return NodeCounts(modules, packages, types, total).also { countsCache.set(live to it) }
    }

    private val countsCache = AtomicReference<Pair<GraphSnapshot, NodeCounts>?>()

    /**
     * The graph in service: its build [generation][GraphSnapshot.generation], data hash and node count, and
     * the detail snapshot directory, which is `null` while the detail snapshot for this graph is still being
     * written. `null` while no graph is loaded.
     */
    fun snapshotStatus(): Map<String, Any?>? {
        val status = snapshot() ?: return null
        return linkedMapOf(
            "generation" to status.generation,
            "data_hash" to status.dataHash,
            "total_nodes" to nodeCounts()?.total,
            "detail_dir" to status.detailDir,
        )
    }

    /**
     * In `manifest` mode without a manifest yet, generate it with the configured regeneration command before
     * loading (a container's first start). A no-op when a manifest exists or no command is configured.
     */
    private fun generateManifestIfMissing() {
        if (!manifestMode || Files.exists(manifestPath())) return
        buildFileMonitor.generateMissingManifest(buildRoot())
    }

    /**
     * The Parquet detail source, coupled to the graph [generation][GraphSnapshot.generation] it was built
     * for. In `parquet` mode it is set synchronously with the snapshot (always current). In `manifest`
     * mode the live graph comes from a direct in-memory ingest and this is published **asynchronously**
     * once the Parquet write for that generation finishes — until then its generation lags the live
     * snapshot, and [readyDetailDir] / [derivedDependencies] withhold it so no *stale* detail is served.
     */
    private data class DetailSource(val generation: Long, val dir: Path?, val derived: List<Dependency>)

    private val detailSource = AtomicReference(DetailSource(generation = -1, dir = null, derived = emptyList()))

    /** Monotonic build id; each [buildSnapshot] takes the next value and stamps its snapshot + detail source. */
    private val graphGen = AtomicLong(0)

    /**
     * Single background thread that writes the Parquet snapshot off the hot path in `manifest` mode. Fed
     * only through [detailWrites], which keeps at most one write waiting.
     */
    private val detailWriter = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "hierograph-snapshot-writer").apply { isDaemon = true }
    }

    /**
     * The Parquet directory the detail tools may read, or `null` when the detail snapshot for the live
     * graph is not ready yet (still being written after a `manifest`-mode rescan, or the write failed).
     * Detail tools must treat `null` as "rebuilding", never fall back to a previous directory.
     */
    fun readyDetailDir(): Path? {
        val detail = detailSource.get()
        val live = live()?.generation
        return if (detail.dir != null && live != null && detail.generation == live) detail.dir else null
    }

    /** Directory the Parquet node-property provider reads; may lag the live graph during a rescan. */
    val parquetDirectory: String get() = (detailSource.get().dir ?: snapshotDir()).toString()

    /** The type-level GraphStore backing the current snapshot in `parquet` mode, else `null`. */
    val graphStore: GraphStore? get() = live()?.graphStore

    /** Reverse index `node handle → member key` for the Parquet detail tools. */
    val memberHandleIndex: Map<Long, String> get() = live()?.memberHandles ?: emptyMap()

    /**
     * The node handle for a bare member key (`<owner fqn>#<signature>`, as detail refs carry it): the
     * artifact-scoped member node's handle when the member is in the graph, else a stable but
     * non-navigable handle of the bare key (e.g. a member of an external type).
     */
    fun memberHandle(memberKey: String): Long =
        graphStore?.memberByKey(memberKey)?.key?.let { NodeHandle.of(it) } ?: NodeHandle.of(memberKey)

    /**
     * The currently-served graph snapshot. Swapped atomically by [reload]; every read below goes
     * through it, so concurrent tool calls always see one consistent (model, index, hash) set.
     */
    private val snapshotRef = AtomicReference<GraphSnapshot>()

    /** Called with every snapshot [publish] makes live; see [onSnapshotPublished]. */
    private val snapshotListeners = CopyOnWriteArrayList<(GraphSnapshot) -> Unit>()

    /**
     * Registers [listener] to be called, on the publishing thread, after each new snapshot becomes live — for
     * caches derived from a snapshot, which can drop what belongs to the replaced one. A failing listener is
     * logged and does not stop the publication.
     */
    fun onSnapshotPublished(listener: (GraphSnapshot) -> Unit) {
        snapshotListeners += listener
    }

    /** The live snapshot and when it became live; set together with [snapshotRef]. */
    private val published = AtomicReference<Pair<GraphSnapshot, Instant>?>()

    private fun publish(snapshot: GraphSnapshot) {
        published.set(snapshot to Instant.now())
        snapshotRef.set(snapshot)
        for (listener in snapshotListeners) {
            try {
                listener(snapshot)
            } catch (e: Exception) {
                log.warn("A snapshot listener failed", e)
            }
        }
    }

    /** The snapshot pinned to the current thread by [withPinnedSnapshot], if any. */
    private val pinned = ThreadLocal<GraphSnapshot?>()

    /** The snapshot this thread reads: the pinned one inside [withPinnedSnapshot], else the live one. */
    private fun live(): GraphSnapshot? = pinned.get() ?: snapshotRef.get()

    /**
     * Runs [block] with the live snapshot pinned to the current thread: every read of [model],
     * [searchIndex], [dataHash], [graphStore], [memberHandleIndex] and the detail source inside it sees
     * that one snapshot, even when a reload swaps in a new one meanwhile. A tool call that reads the
     * service several times therefore never mixes two graphs; it answers from the graph that was live
     * when it started. While the pinned snapshot is no longer live, [readyDetailDir] reports the detail
     * data as not ready, so the call never pairs an old model with new detail data.
     *
     * Nested calls keep the outer pin. Without a loaded graph, [block] runs unpinned.
     */
    fun <T> withPinnedSnapshot(block: () -> T): T = withPinnedSnapshot(snapshotRef.get(), block)

    /** The live snapshot, or `null` without a loaded graph: what [withPinnedSnapshot] would pin right now. */
    fun liveSnapshot(): GraphSnapshot? = snapshotRef.get()

    /** The snapshot this thread reads: the one pinned by [withPinnedSnapshot], else the live one; `null` without a graph. */
    fun currentSnapshot(): GraphSnapshot? = live()

    /**
     * Runs [block] with [snapshot] pinned to the current thread, like [withPinnedSnapshot] does with the
     * live one. For work that spans threads or callbacks: capture [liveSnapshot] once where the work starts,
     * and pin it around each piece. Nested calls keep the outer pin; a `null` [snapshot] runs [block] unpinned.
     */
    fun <T> withPinnedSnapshot(snapshot: GraphSnapshot?, block: () -> T): T {
        if (pinned.get() != null || snapshot == null) return block()
        pinned.set(snapshot)
        try {
            return block()
        } finally {
            pinned.remove()
        }
    }

    val model: HierarchicalGraphModel get() = current().model

    val searchIndex: NodeSearchIndex get() = current().searchIndex

    /** Fingerprint of the currently-loaded snapshot; changes on every [reload] that changes the graph. */
    val dataHash: String get() = current().dataHash

    /**
     * Whether a hierarchical graph is currently loaded. `false` when the graph source could not be
     * built (see [init]); tools consult this to decide whether they can answer at all.
     */
    val isGraphAvailable: Boolean get() = snapshotRef.get() != null

    private fun current(): GraphSnapshot =
        live() ?: error("Hierarchical graph has not been loaded yet")

    @PostConstruct
    fun init() {
        // Start "empty" if the graph cannot be built: build best-effort, but never fail startup. Tools
        // then report that no graph is available until one is loaded (e.g. via reload_graph). A manifest
        // that was read is still watched, so the graph builds itself once compiled output appears.
        try {
            generateManifestIfMissing()
            val built = loadSnapshot()
            publish(built.snapshot)
            built.publishDetail()
            startWatchingIfEnabled()
        } catch (e: Exception) {
            log.warn(
                "No hierarchical graph loaded at startup: {}. The server is starting empty; tools will " +
                        "report that no graph is available until one is loaded (e.g. via reload_graph).",
                e.message,
            )
            startWatchingIfEnabled()
        }
    }

    @PreDestroy
    fun shutdown() {
        stopWatcher()
        if (manifestMode) buildFileMonitor.close()
        updateExecutor.shutdownNow()
        detailWriter.shutdownNow()
    }

    /**
     * Rebuild the graph from its source and swap it in atomically, without restarting the server: in manifest
     * mode every module is rescanned, in Parquet mode the snapshot is read again.
     *
     * The new snapshot is built fully before the swap, so on failure the previously loaded graph keeps
     * being served and an `error` status is returned rather than leaving the server empty. Note that
     * pagination cursors issued against the previous snapshot become stale (their data hash no longer
     * matches) and must be re-requested.
     *
     * In manifest mode the reload runs on the graph updater, after whatever update it is running, so it never
     * scans side by side with a manifest apply or a rescan. A call that arrives while a manifest apply or another
     * reload is running or queued joins it: it waits for that update and returns its result, marked `joined`,
     * instead of scanning again. That update reads the build as it is, so a second full scan would only repeat it.
     */
    fun reload(): Map<String, Any?> {
        if (!manifestMode) return reloadNow()
        val (result, joined) = synchronized(updateLock) {
            runningFullLoad?.let { return@synchronized it.result to it.kind }
            queuedReload?.let { return@synchronized it to RELOAD }
            val queued = CompletableFuture<Map<String, Any?>>()
            queuedReload = queued
            queued to null
        }
        if (joined == null) {
            try {
                updateExecutor.submit { runQueuedReload() }
            } catch (e: RejectedExecutionException) {
                synchronized(updateLock) { queuedReload = null }
                return errorResult(IllegalStateException("The server is shutting down"))
            }
        } else {
            log.info("reload_graph joins the {} in progress instead of scanning again", joined)
        }
        val outcome = try {
            result.get()
        } catch (e: Exception) {
            errorResult((e as? ExecutionException)?.cause as? Exception ?: e)
        }
        return if (joined == null) outcome else LinkedHashMap(outcome).apply { put("joined", joined) }
    }

    /** Runs the queued reload on the updater; calls that arrive while it runs join it. */
    private fun runQueuedReload() {
        val load = synchronized(updateLock) {
            val queued = queuedReload ?: return
            queuedReload = null
            FullLoad(RELOAD, RELOADING, queued).also { runningFullLoad = it }
        }
        runFullLoad(load) { reloadNow() }
    }

    /** Runs [body] as the full load [load], so a reload arriving meanwhile joins it; completes its result. */
    private fun runFullLoad(load: FullLoad, body: () -> Map<String, Any?>) {
        runningUpdate = load.state
        try {
            load.result.complete(body())
        } catch (t: Throwable) {
            load.result.completeExceptionally(t)
            throw t
        } finally {
            synchronized(updateLock) { if (runningFullLoad === load) runningFullLoad = null }
            runningUpdate = null
        }
    }

    /** The reload itself, on the calling thread. */
    private fun reloadNow(): Map<String, Any?> {
        log.info("Reloading hierarchical graph ({} source): {}", graphSource, if (manifestMode) manifestFile else parquetDir)
        return try {
            generateManifestIfMissing()
            val (built, elapsed) = measureTimedValue { loadSnapshot() }
            publish(built.snapshot)
            built.publishDetail()
            startWatchingIfEnabled()
            log.info("Reload complete: {} root children, hash {} in {}.", rootChildren(built.snapshot), built.snapshot.dataHash, elapsed)
            successResult(built.snapshot, elapsed)
        } catch (e: Exception) {
            log.error("Reload failed; keeping the previously loaded graph.", e)
            startWatchingIfEnabled()
            errorResult(e)
        }
    }

    private fun rootChildren(snapshot: GraphSnapshot) = snapshot.model.hierarchy.let { it.childrenOf(it.rootNode).size }

    private fun successResult(snapshot: GraphSnapshot, elapsed: Duration): Map<String, Any?> = linkedMapOf<String, Any?>(
        "status" to "reloaded",
        "root_children" to rootChildren(snapshot),
        "search_index_entries" to snapshot.searchIndex.entries.size,
        "data_hash" to snapshot.dataHash,
        "reload_millis" to elapsed.inWholeMilliseconds,
    ).apply { buildState()?.let { put("build_state", it) } }

    private fun errorResult(e: Exception): Map<String, Any?> = linkedMapOf<String, Any?>(
        "status" to "error",
        "message" to (e.message ?: e.javaClass.simpleName),
        "data_hash" to snapshotRef.get()?.dataHash,
        "note" to if (snapshotRef.get() != null)
            "The previously loaded graph is still being served; fix the cause and retry."
        else
            "No graph is loaded; fix the cause and retry.",
    ).apply { buildState()?.let { put("build_state", it) } }

    /**
     * The state of the graph in one word: [GraphState.UNAVAILABLE] while no graph is loaded,
     * [GraphState.UPDATING] while the graph updater is busy ([updateState] is not `idle`), else
     * [GraphState.LOADED].
     */
    fun graphState(): GraphState = when {
        snapshotRef.get() == null -> GraphState.UNAVAILABLE
        updateState().let { it != null && it != IDLE } -> GraphState.UPDATING
        else -> GraphState.LOADED
    }

    /**
     * What the graph updater is doing: `idle`, `pending` (a change or a reload waits for its turn), `rescanning`
     * (changed modules), `applying-manifest` or `reloading`. `null` outside `manifest` mode.
     */
    fun updateState(): String? {
        if (!manifestMode) return null
        runningUpdate?.let { return it }
        val queued = synchronized(updateLock) { queuedReload != null }
        return if (queued || coalescer.isBusy()) PENDING else IDLE
    }

    /**
     * Seed the service with a ready-made model without reading a graph source. Builds the derived index
     * and data hash and installs them as the current snapshot. Intended for non-Spring construction
     * in tests; production code loads via [init] / [reload].
     */
    fun seed(model: HierarchicalGraphModel) {
        publish(buildSnapshotFrom(model, graphStore = null, memberHandles = emptyMap(), generation = graphGen.incrementAndGet()))
    }

    /**
     * Loads the Parquet snapshot in [dir] as the current graph, together with its detail source, exactly
     * as `parquet` mode does, but without Spring configuration. Intended, like [seed], for non-Spring
     * construction in tests that need the detail tools; production code loads via [init] / [reload].
     */
    fun seedFromParquet(dir: Path) {
        val built = buildFromParquet(dir)
        publish(built.snapshot)
        built.publishDetail()
    }

    /** Build a fresh snapshot, logging progress (and the debug dump if enabled). Detail is published by the caller. */
    private fun loadSnapshot(): Built {
        log.info("Creating hierarchical graph ({} source)...", graphSource)
        val (built, elapsed) = measureTimedValue {
            buildSnapshot()
        }
        val snapshot = built.snapshot

        val hierarchy = snapshot.model.hierarchy
        val children = hierarchy.childrenOf(hierarchy.rootNode)
        log.info("Hierarchical graph created with {} root children in {}.", children.size, elapsed)
        log.info("Search index built with {} entries.", snapshot.searchIndex.entries.size)
        log.info("Captured data-snapshot hash: {}", snapshot.dataHash)

        // Count nodes by kind (skip the root node itself)
        val kindCounts = mutableMapOf<Any?, Int>()
        for (child in children) {
            hierarchy.traverse(child) { node ->
                kindCounts.merge(node.kind, 1) { a, b -> a + b }
            }
        }
        kindCounts.entries
            .sortedByDescending { it.value }
            .forEach { (kind, count) -> log.info("  {}: {}", kind, count) }
        log.info("Total nodes: {}", kindCounts.values.sum())

        // Optional debug dump: one indented line per node, with name/fqn. Off by default.
        if (graphDumpEnabled) {
            val outputFile = File(graphDumpFile)
            outputFile.bufferedWriter().use { writer ->
                TreeTraverser.dumpTree(hierarchy.rootNode, hierarchy, sink = { writer.appendLine(it) })
            }
            log.info("Hierarchical graph written to: {}", outputFile.absolutePath)
        }

        return built
    }

    /**
     * A freshly built snapshot plus the action that publishes its detail source. The caller swaps
     * [snapshot] in first, then runs [publishDetail] — so the detail source's generation only becomes
     * current once the live snapshot already is, never before.
     */
    private class Built(val snapshot: GraphSnapshot, val publishDetail: () -> Unit)

    /** Dispatches to the configured source: a synchronous Parquet load, or a `manifest`-mode scan. */
    private fun buildSnapshot(): Built = if (manifestMode) buildFromManifest() else buildFromParquet()

    /**
     * `parquet` mode: read the Parquet tables into a [GraphStore] and bridge to an [HierarchicalGraphModel]. Detail is
     * published synchronously (post-swap) with the same generation, so it is ready at once.
     */
    private fun buildFromParquet(dir: Path = snapshotDir()): Built {
        val store = GraphStore(ExternalTypeFilter.EXCLUDE_UBIQUITOUS)
        val reader = ParquetReader()
        SnapshotLoader(reader).load(dir, store)
        val generation = graphGen.incrementAndGet()
        val derived = DetailDerivation.derive(store, reader.readAllMembers(dir), reader.readDependencies(dir))
        val snapshot = buildSnapshotFrom(GraphStoreToHierarchicalGraphModel.build(store), store, memberHandles(store), generation)
        return Built(snapshot) { detailSource.set(DetailSource(generation, dir, derived)) }
    }

    /**
     * `manifest` mode: scan the build's modules and ingest the result **straight into the GraphStore**, so
     * the hierarchical graph is live without waiting on Parquet I/O. The Parquet snapshot the detail tools
     * read is written **asynchronously** (see [scheduleDetailWrite]); until the write for this generation
     * lands, [readyDetailDir] withholds detail rather than serving the previous scan's.
     */
    private fun buildFromManifest(): Built {
        val scanned = manifestGraphSource.scan(manifestPath(), includeTests, configuredBuildRoot())
        currentScanned = scanned
        requireCompiled(scanned)
        return buildManifestSnapshot(scanned)
    }

    /** A graph needs at least one scanned module; with none, the caller keeps watching for the first output. */
    private fun requireCompiled(scanned: ManifestGraphSource.Scanned) = check(scanned.modules.isNotEmpty()) {
        "No module of manifest $manifestFile is compiled yet; watching ${scanned.declared.size} declared output(s)"
    }

    /** Build the nav snapshot from a (cached) set of per-module scans; detail is published post-swap. */
    private fun buildManifestSnapshot(scanned: ManifestGraphSource.Scanned): Built {
        val store = GraphStore(ExternalTypeFilter.EXCLUDE_UBIQUITOUS)
        manifestGraphSource.ingest(scanned, store)
        val model = GraphStoreToHierarchicalGraphModel.build(store)
        val generation = graphGen.incrementAndGet()
        val snapshot = buildSnapshotFrom(model, store, memberHandles(store), generation)
        return Built(snapshot) { scheduleDetailWrite(scanned, store, generation) }
    }

    // ---- File watch & incremental updates (manifest mode) --------------------------------------------

    /**
     * Start (or restart) watching the current module set, if `manifest` mode and watching is enabled. Also
     * re-evaluates the build state against the (re)applied manifest, which may start a regeneration.
     *
     * Without a successful scan yet (the scan at startup failed), it watches the outputs the manifest
     * declares, and the first change they report loads the graph with a full scan ([applyIncremental]).
     */
    private fun startWatchingIfEnabled() {
        if (!manifestMode) return
        val mode = watchMode.lowercase()
        if (mode == "off") return
        val scanned = currentScanned ?: try {
            manifestGraphSource.declare(manifestPath(), includeTests, configuredBuildRoot())
        } catch (e: Exception) {
            log.warn("Cannot watch for changes: the manifest {} cannot be read ({})", manifestPath(), e.message)
            return
        }
        stopWatcher()
        buildFileMonitor.refresh()
        val w = when (mode) {
            "native" -> NativeGraphWatcher(watchSettleMs)
            else -> PollingGraphWatcher(watchIntervalMs, watchSettleMs)
        }
        w.start(
            WatchTargets(
                manifestPath(),
                scanned.moduleDirs,
                if (buildFileMonitor.watchesBuildFiles) scanned.buildFiles.keys else emptySet(),
            ),
            onChange = { gavs ->
                buildActivity.recordChange(gavs.size)
                coalescer.scheduleIncremental(gavs)
            },
            onManifestChange = { coalescer.scheduleManifestReload() },
            onBuildFilesChange = { updateExecutor.submit { buildFileMonitor.refresh() } },
        )
        watcher = w
        log.info(
            "Watching {} module(s) and {} build file(s) for changes (mode={}, build files={}, interval={}ms, settle={}ms)",
            scanned.moduleDirs.size, scanned.buildFiles.size, mode, buildFilesMode, watchIntervalMs, watchSettleMs,
        )
    }

    private fun stopWatcher() {
        watcher?.let { runCatching { it.close() } }
        watcher = null
    }

    /**
     * Rescan only the changed modules, rebuild the graph from the cached union, and swap it in. Without a
     * successful scan to start from, load the whole graph instead.
     */
    private fun applyIncremental(changedGavs: Set<String>) {
        val previous = currentScanned ?: run {
            log.info("Change in {} before any scan succeeded; loading the whole graph", changedGavs)
            return reloadFromManifest()
        }
        try {
            val (built, elapsed) = measureTimedValue {
                val rescanned = manifestGraphSource.rescan(previous, changedGavs)
                currentScanned = rescanned
                buildManifestSnapshot(rescanned)
            }
            publish(built.snapshot)
            built.publishDetail()
            val rootChildren = built.snapshot.model.hierarchy.let { it.childrenOf(it.rootNode).size }
            log.info(
                "Incremental update for {} module(s) in {}: {} root children, hash {}, batch window {} ms",
                changedGavs.size, elapsed, rootChildren, built.snapshot.dataHash, buildActivity.rescanDelayMs(),
            )
        } catch (e: Exception) {
            log.error("Incremental update failed for {}; keeping the previous graph.", changedGavs, e)
        }
    }

    /**
     * The manifest file itself changed (module set / classpath): apply it as a diff against the cached scans
     * ([ManifestGraphSource.reload]), so only added or changed modules are scanned, and re-target the watcher.
     */
    private fun reloadFromManifest() {
        val load = synchronized(updateLock) { FullLoad(MANIFEST_APPLY, APPLYING_MANIFEST).also { runningFullLoad = it } }
        runFullLoad(load) { applyManifest() }
    }

    /** Applies the changed manifest; returns what a reload joining it reports. */
    private fun applyManifest(): Map<String, Any?> {
        try {
            log.info("Manifest changed; applying it and re-targeting the watcher")
            val previous = currentScanned
            val (built, elapsed) = measureTimedValue {
                if (previous == null) {
                    loadSnapshot() // nothing cached yet: a full scan, which also refreshes currentScanned
                } else {
                    val scanned = manifestGraphSource.reload(previous, manifestPath(), includeTests, configuredBuildRoot())
                    currentScanned = scanned
                    requireCompiled(scanned)
                    buildManifestSnapshot(scanned)
                }
            }
            log.info("Manifest applied in {}: hash {}", elapsed, built.snapshot.dataHash)
            publish(built.snapshot)
            built.publishDetail()
            startWatchingIfEnabled()
            return successResult(built.snapshot, elapsed)
        } catch (e: Exception) {
            log.error("Manifest reload failed; keeping the previous graph.", e)
            startWatchingIfEnabled() // follow the new module set even when nothing in it is compiled yet
            return errorResult(e)
        }
    }

    /** A build whose detail snapshot is still to be written. */
    private class PendingDetailWrite(val scanned: ManifestGraphSource.Scanned, val store: GraphStore, val generation: Long)

    /**
     * Writes the detail snapshot of the newest build only, once no newer build has arrived for the quiet
     * period, which [buildActivity] lengthens while the build is busy, and while no rebuild is pending or
     * running, which would make it outdated. A build arriving while an earlier one waits replaces it, so a burst of rescans (a running
     * build) never queues one whole graph per rescan, and writes no snapshot that the next rescan would
     * make outdated. Created on first use, after the configuration is injected.
     */
    private val detailWrites by lazy {
        NewestOnlyWriter<PendingDetailWrite>(
            detailWriter,
            quietPeriodMs = { buildActivity.quietPeriodMs() },
            hold = { manifestMode && coalescer.isBusy() },
        ) { writeDetail(it) }
    }

    /** Queue the detail snapshot of [generation] for the background writer; see [writeDetail]. */
    private fun scheduleDetailWrite(scanned: ManifestGraphSource.Scanned, store: GraphStore, generation: Long) {
        detailWrites.schedule(PendingDetailWrite(scanned, store, generation))
    }

    /**
     * Write the Parquet snapshot for [write]'s generation, then publish it as the detail source — but only
     * while no newer build has started: [DetailSnapshotWrite] checks the generation before the write, between
     * the artifacts it writes, before and during the derivation and before publishing, so outdated work stops
     * as early as possible. The hierarchy-derived edges come from the build's store (immutable after build) and its
     * scan in memory ([DetailDerivation.fromScan]), not from the snapshot just written, with the same result
     * as the `parquet`-mode path.
     */
    private fun writeDetail(write: PendingDetailWrite) {
        val generation = write.generation
        val base = snapshotDir()
        val genDir = base.resolve("gen-%04d".format(generation))
        try {
            var elapsed = Duration.ZERO
            val outcome = DetailSnapshotWrite.run(
                genDir,
                superseded = { graphGen.get() != generation },
                write = { dir, cancelled ->
                    elapsed = measureTime { manifestGraphSource.writeSnapshot(write.scanned, dir, cancelled) }
                },
                derive = { _, cancelled -> DetailDerivation.fromScan(write.store, write.scanned.combined(), cancelled) },
                publish = { derived ->
                    detailSource.set(DetailSource(generation, genDir, derived))
                    pruneSnapshotDir(base, keep = genDir)
                },
            )
            when (outcome) {
                DetailWriteOutcome.PUBLISHED ->
                    log.info("Detail snapshot ready (generation {}) at {} ({} write)", generation, genDir, elapsed)
                DetailWriteOutcome.SKIPPED -> log.info("Skipped superseded detail snapshot (generation {})", generation)
                DetailWriteOutcome.CANCELLED -> log.info("Stopped superseded detail snapshot during the write (generation {})", generation)
                DetailWriteOutcome.DISCARDED -> log.info("Discarded superseded detail snapshot (generation {})", generation)
            }
        } catch (e: Exception) {
            log.error("Async detail-snapshot write failed (generation {}); detail stays unavailable until the next reload.", generation, e)
        }
    }

    /** Reverse index for the detail tools: member node handle -> bare member key (the snapshot key). */
    private fun memberHandles(store: GraphStore): Map<Long, String> =
        store.nodes().asSequence()
            .filter { it.kind in JavaNodeKind.MEMBERS }
            .associateBy({ NodeHandle.of(it.key) }, { it.fqn })

    /**
     * Keep only [keep] under [base], deleting every other entry — superseded `gen-*` directories and any
     * stray files left in the snapshot root (e.g. archives written there by an earlier implementation).
     * Best-effort: the live detail source already points at [keep], and nothing served reads the rest.
     */
    private fun pruneSnapshotDir(base: Path, keep: Path) {
        if (!Files.isDirectory(base)) return
        runCatching {
            Files.list(base).use { entries ->
                entries.filter { it != keep }.forEach { runCatching { deleteRecursively(it) } }
            }
        }
    }

    private fun deleteRecursively(dir: Path) {
        if (!Files.exists(dir)) return
        Files.walk(dir).use { paths -> paths.sorted(Comparator.reverseOrder()).forEach(Files::delete) }
    }

    /**
     * The load-derived member edges matching the given scope (same semantics as
     * [ParquetReader.readDependencies]): `from_type` in [fromTypes], `to_type` in [toTypes], kind [kind]
     * — each ignored when null/empty. The detail tools union this with the
     * Parquet `dependencies`.
     */
    fun derivedDependencies(fromTypes: Collection<String>? = null, toTypes: Collection<String>? = null, kind: DependencyKind? = null): List<Dependency> {
        // Withhold when the detail source does not match the live graph (same guard as readyDetailDir),
        // so a rescan in flight never surfaces the previous scan's derived edges.
        if (readyDetailDir() == null) return emptyList()
        val from = fromTypes?.takeIf { it.isNotEmpty() }?.toHashSet()
        val to = toTypes?.takeIf { it.isNotEmpty() }?.toHashSet()
        return detailSource.get().derived.filter { edge ->
            (from == null || edge.fromType in from) &&
                (to == null || edge.toType in to) &&
                (kind == null || edge.kind == kind)
        }
    }

    /** Bundle a model with its (freshly built) search index, data hash and build [generation]. Pure. */
    private fun buildSnapshotFrom(model: HierarchicalGraphModel, graphStore: GraphStore?, memberHandles: Map<Long, String>, generation: Long): GraphSnapshot =
        GraphSnapshot(model, NodeSearchIndex.build(model), DataHash.fingerprint(model), graphStore, memberHandles, generation)
}