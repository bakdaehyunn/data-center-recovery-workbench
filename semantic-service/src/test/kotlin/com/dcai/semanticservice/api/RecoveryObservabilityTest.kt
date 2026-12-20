package com.dcai.semanticservice.api

import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.query.FusekiFailureKind
import com.dcai.semanticservice.query.FusekiQueryFailure
import com.dcai.semanticservice.query.FusekiQueryTransport
import com.dcai.semanticservice.runtime.SemanticServiceComposition
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RecoveryObservabilityTest {
    @Test
    fun requestIdLinksClientErrorAndDependencyLogWithoutLeakingQueryParameters() {
        val fuseki = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        fuseki.createContext("/infrastructure/query") { exchange ->
            exchange.use { exchange.sendResponseHeaders(500, -1) }
        }
        fuseki.start()
        try {
            val logs = mutableListOf<String>()
            val config = FusekiReadOnlyConfig("http://127.0.0.1:${fuseki.address.port}/infrastructure")
            PrivateSemanticEndpointComposition.createServer(
                repoRoot = SemanticServiceComposition.locateRepoRoot(),
                config = PrivateSemanticQueryEndpointServerConfig(port = 0),
                fusekiConfig = config,
                log = { synchronized(logs) { logs.add(it) } },
            ).start().use { server ->
                val base = "http://127.0.0.1:${server.address.port}"
                val client = HttpClient.newHttpClient()
                fun get(path: String) = client.send(HttpRequest.newBuilder(URI.create(base + path)).build(), HttpResponse.BodyHandlers.ofString())
                assertEquals(200, get("/health/live").statusCode())
                assertEquals(503, get("/health/ready").statusCode())
                val simulationProbe = client.send(
                    HttpRequest.newBuilder(URI.create("$base/semantic/ups-simulation"))
                        .header("Origin", "http://127.0.0.1:5175").build(),
                    HttpResponse.BodyHandlers.ofString(),
                )
                assertEquals(404, simulationProbe.statusCode())
                assertEquals("*", simulationProbe.headers().firstValue("Access-Control-Allow-Origin").orElseThrow())
                val query = HttpRequest.newBuilder(URI.create("$base/semantic/query/semanticIncidentEvidence"))
                    .header("X-Interaction-Id", "chat-turn-1")
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString("""{"parameters":{"incidentIdParam":"INC-TEST-PRIVATE"}}"""))
                    .build()
                val response = client.send(query, HttpResponse.BodyHandlers.ofString())
                assertEquals(503, response.statusCode())
                assertContains(response.body(), "graph-unavailable")
                val id = response.headers().firstValue("X-Request-Id").orElseThrow()
                assertEquals("X-Request-Id", response.headers().firstValue("Access-Control-Expose-Headers").orElseThrow())
                val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
                while (synchronized(logs) { logs.none { "http_request_completed" in it } } && System.nanoTime() < deadline) Thread.sleep(10)
                val captured = synchronized(logs) { logs.joinToString("\n") }
                assertContains(captured, "fuseki_query_completed")
                assertContains(captured, "http_request_completed")
                assertContains(captured, "dependency_http_error")
                assertContains(captured, "chat-turn-1")
                assertEquals(2, captured.lineSequence().count { id in it })
                assertFalse("INC-TEST-PRIVATE" in captured)
            }
        } finally {
            fuseki.stop(0)
        }
    }

    @Test
    fun deadlineCoversBodyAfterResponseHeaders() {
        val fuseki = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        fuseki.createContext("/query") { exchange ->
            exchange.use {
                exchange.sendResponseHeaders(200, 100)
                exchange.responseBody.write('{'.code)
                exchange.responseBody.flush()
                Thread.sleep(2200)
            }
        }
        fuseki.start()
        try {
            val transport = FusekiQueryTransport(FusekiReadOnlyConfig(queryEndpointUrl = "http://127.0.0.1:${fuseki.address.port}/query"))
            val start = System.nanoTime()
            val error = assertFailsWith<FusekiQueryFailure> {
                transport.read("ASK {}", Duration.ofMillis(450).toNanos())
            }
            assertEquals(FusekiFailureKind.TIMEOUT, error.kind)
            assertTrue(System.nanoTime() - start < Duration.ofSeconds(2).toNanos())
        } finally {
            fuseki.stop(0)
        }
    }
}
