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
package io.hierograph.mcp.server.web

import jakarta.annotation.PreDestroy
import org.springframework.http.MediaType
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The open web UI tabs, and the links the agent shows in them (#78).
 *
 * Each tab subscribes to [UiEventsController.PATH] (Server-Sent Events: one way, from the server to the
 * browser, over plain HTTP; the browser reconnects on its own). [show] sends a link to every open tab, which
 * loads it as a new page. Only the server's link tools call it, with links the server built for its own UI:
 * nothing else can steer a tab. The UI is single-user and local (one server per workspace), so every open tab
 * is the user's.
 */
@Component
class UiEvents {

    private val tabs = CopyOnWriteArrayList<SseEmitter>()

    /** A comment every [HEARTBEAT_SECONDS]: keeps proxies from closing an idle stream, and finds closed tabs. */
    private val heartbeat = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "ui-events-heartbeat").apply { isDaemon = true }
    }.also {
        it.scheduleAtFixedRate({ sendToAll(SseEmitter.event().comment("")) }, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS)
    }

    /** A new tab's stream, open until the tab goes (no timeout). */
    fun subscribe(): SseEmitter {
        val tab = SseEmitter(0L)
        tabs += tab
        tab.onCompletion { tabs -= tab }
        tab.onTimeout { tabs -= tab }
        tab.onError { tabs -= tab }
        // Sends the headers at once, so the browser knows the stream is open.
        runCatching { tab.send(SseEmitter.event().comment("connected")) }.onFailure { tabs -= tab }
        return tab
    }

    /** The number of open tabs. */
    val openTabs: Int get() = tabs.size

    /**
     * Sends [link] (the part of a UI URL after the UI's base, e.g. `?selected_ids=42`) to every open tab, as a
     * `navigate` event. Returns how many tabs it reached.
     */
    fun show(link: String): Int = sendToAll(SseEmitter.event().name(NAVIGATE).data(link))

    private fun sendToAll(event: SseEmitter.SseEventBuilder): Int {
        var reached = 0
        for (tab in tabs) {
            try {
                tab.send(event)
                reached++
            } catch (_: Exception) {
                // The tab is gone: its connection closed since the last event.
                tabs -= tab
                runCatching { tab.complete() }
            }
        }
        return reached
    }

    @PreDestroy
    fun close() {
        heartbeat.shutdownNow()
        for (tab in tabs) runCatching { tab.complete() }
        tabs.clear()
    }

    companion object {
        /** The event that carries a link to show. */
        const val NAVIGATE = "navigate"

        const val HEARTBEAT_SECONDS = 25L
    }
}

/** The stream an open web UI tab subscribes to: `GET /ui-events`, next to `/ui/` and `/graphql`. */
@RestController
class UiEventsController(private val events: UiEvents) {

    @GetMapping(PATH, produces = [MediaType.TEXT_EVENT_STREAM_VALUE])
    fun subscribe(): SseEmitter = events.subscribe()

    companion object {
        const val PATH = "/ui-events"
    }
}
