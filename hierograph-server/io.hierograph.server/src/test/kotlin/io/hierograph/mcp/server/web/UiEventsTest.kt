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

import org.assertj.core.api.Assertions.assertThat
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** An open UI tab subscribes to `/ui-events` and receives the links the agent shows (#78). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class UiEventsTest {

    companion object {
        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) =
            WebUiTestSupport.serverProperties(registry, "classpath:/web-ui-fixture/")
    }

    @LocalServerPort
    private var port: Int = 0

    @Autowired
    private lateinit var events: UiEvents

    @Test
    fun `a subscribed tab receives a shown link as a navigate event`() {
        val lines = LinkedBlockingQueue<String>()
        val request = HttpRequest.newBuilder(URI.create("http://localhost:$port${UiEventsController.PATH}"))
            .header("Accept", "text/event-stream")
            .GET()
            .build()
        val stream = HttpClient.newHttpClient().sendAsync(request, HttpResponse.BodyHandlers.ofLines())
        stream.thenAccept { response -> response.body().forEach { lines.add(it) } }

        await().atMost(Duration.ofSeconds(5)).until { events.openTabs == 1 }
        val reached = events.show("?selected_ids=42&dependency_direction=incoming")

        assertThat(reached).isEqualTo(1)
        var received: String?
        do received = lines.poll(5, TimeUnit.SECONDS) while (received != null && !received.startsWith("data:"))
        // The SSE spec drops one space after the colon, as EventSource does; whether the server writes it varies.
        assertThat(received?.removePrefix("data:")?.removePrefix(" ")).isEqualTo("?selected_ids=42&dependency_direction=incoming")
        stream.cancel(true)
    }

    @Test
    fun `without a tab, a shown link reaches none`() {
        val idle = UiEvents()
        try {
            assertThat(idle.show("?selected_ids=42")).isEqualTo(0)
        } finally {
            idle.close()
        }
    }
}
