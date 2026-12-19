package com.dcai.semanticservice.api

import com.dcai.semanticservice.response.SemanticErrorCode
import com.dcai.semanticservice.response.SemanticResponseSerializer
import com.dcai.semanticservice.replay.RecoveryReviewReplay
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import java.io.IOException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

class PrivateSemanticQueryEndpointServer(
    private val endpoint: PrivateSemanticQueryEndpoint,
    private val actionEndpoint: PrivateOntologyActionEndpoint? = null,
    private val aiGovernanceEndpoint: PrivateAiGovernanceEndpoint? = null,
    private val config: PrivateSemanticQueryEndpointServerConfig = PrivateSemanticQueryEndpointServerConfig(),
    private val readiness: () -> String = { "readiness_check_unconfigured" },
    private val log: (String) -> Unit = ::println,
) : AutoCloseable {
    private val server: HttpServer = HttpServer.create(InetSocketAddress(config.host, config.port), 0)

    private val workers = Executors.newFixedThreadPool(8)
    private val graphAccess = ReentrantReadWriteLock(true)

    val address: InetSocketAddress
        get() = server.address

    fun start(): PrivateSemanticQueryEndpointServer {
        server.createContext("/health/live") { exchange -> handleHealth(exchange, "/health/live") { "live" } }
        server.createContext("/health/ready") { exchange -> handleHealth(exchange, "/health/ready", readiness) }
        server.createContext("/semantic/query") { exchange -> handle(exchange) }
        server.createContext("/semantic/replay/INC-001") { exchange -> handleRecoveryReplay(exchange) }
        actionEndpoint?.let {
            server.createContext(PrivateOntologyActionEndpoint.ACTION_REQUEST_PATH) { exchange -> graphAccess.write { handleAction(exchange, it) } }
            server.createContext(PrivateOntologyActionEndpoint.ACTION_TRANSITION_PATH) { exchange -> graphAccess.write { handleAction(exchange, it) } }
        }
        aiGovernanceEndpoint?.let {
            server.createContext(PrivateAiGovernanceEndpoint.AI_PROPOSAL_REVIEW_PATH) { exchange -> graphAccess.write { handleAiGovernance(exchange, it) } }
        }
        server.executor = workers
        server.start()
        return this
    }

    override fun close() {
        server.stop(0)
        workers.shutdownNow()
    }

    private fun handleRecoveryReplay(exchange: HttpExchange) {
        exchange.use {
            exchange.responseHeaders.set("Access-Control-Allow-Origin", config.corsAllowOrigin)
            exchange.responseHeaders.set("Cache-Control", "no-store")
            if (exchange.requestURI.path != "/semantic/replay/INC-001") {
                exchange.sendResponseHeaders(404, -1)
                return
            }
            if (exchange.requestMethod != "GET") {
                exchange.responseHeaders.set("Allow", "GET")
                exchange.sendResponseHeaders(405, -1)
                return
            }
            val bytes = JsonPayloadWriter.write(RecoveryReviewReplay.payload()).toByteArray(StandardCharsets.UTF_8)
            exchange.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.write(bytes)
        }
    }

    private fun handleHealth(exchange: HttpExchange, path: String, check: () -> String) {
        exchange.use {
            exchange.responseHeaders.set("Cache-Control", "no-store")
            if (exchange.requestURI.path != path) {
                exchange.sendResponseHeaders(404, -1)
            } else if (exchange.requestMethod != "GET") {
                exchange.responseHeaders.set("Allow", "GET")
                exchange.sendResponseHeaders(405, -1)
            } else {
                val status = check()
                val ok = status == "live" || status == "ready"
                writeResponse(exchange, PrivateSemanticQueryResponse(if (ok) 200 else 503, mapOf("status" to status)))
            }
        }
    }

    private fun handle(exchange: HttpExchange) {
        exchange.responseHeaders.set("Access-Control-Allow-Origin", config.corsAllowOrigin)
        exchange.responseHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS")
        exchange.responseHeaders.set("Access-Control-Allow-Headers", "Content-Type, X-Interaction-Id")
        exchange.responseHeaders.set("Access-Control-Expose-Headers", "X-Request-Id")
        if (exchange.requestMethod == "OPTIONS") {
            exchange.sendResponseHeaders(204, -1)
            exchange.close()
            return
        }

        val started = System.nanoTime()
        val requestId = UUID.randomUUID().toString()
        val interactionId = exchange.requestHeaders.getFirst("X-Interaction-Id")?.takeIf(INTERACTION_ID::matches)
        exchange.responseHeaders.set("X-Request-Id", requestId)
        var dependencyCalls = 0
        var response: PrivateSemanticQueryResponse? = null
        var disconnected = false
        try {
            response = try {
                val request = PrivateSemanticQueryRequest(
                    method = exchange.requestMethod,
                    path = exchange.requestURI.path,
                    body = exchange.requestBody.bufferedReader(StandardCharsets.UTF_8).use { it.readText() },
                    observeDependency = { queryId, call ->
                        dependencyCalls++
                        log(JsonPayloadWriter.write(mapOf(
                            "event" to "fuseki_query_completed", "timestamp" to Instant.now().toString(),
                            "requestId" to requestId, "queryId" to queryId, "operation" to call.operation,
                            "durationMs" to call.durationMs, "outcome" to if (call.failure == null) "success" else "failure",
                            "errorKind" to call.failure?.code,
                        )))
                    },
                )
                graphAccess.read { endpoint.handle(request) }
            } catch (_: RuntimeException) {
                PrivateSemanticQueryResponse(
                    statusCode = 500,
                    payload = SemanticResponseSerializer().error(
                        code = SemanticErrorCode.INTERNAL_SEMANTIC_SERVICE_ERROR,
                        message = "Private semantic query endpoint failed before a response could be written.",
                    ),
                    errorKind = "internal_error",
                )
            }
            writeResponse(exchange, response)
        } catch (_: IOException) {
            disconnected = true
        } finally {
            exchange.close()
            log(JsonPayloadWriter.write(mapOf(
                "event" to "http_request_completed", "timestamp" to Instant.now().toString(),
                "requestId" to requestId, "interactionId" to interactionId, "route" to "/semantic/query/{queryId}",
                "queryId" to response?.queryId, "status" to response?.statusCode,
                "durationMs" to TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started),
                "dependencyCalls" to dependencyCalls,
                "errorKind" to if (disconnected) "client_disconnected" else response?.errorKind,
            )))
        }
    }

    private companion object {
        val INTERACTION_ID = Regex("[A-Za-z0-9_-]{1,64}")
    }

    private fun handleAction(
        exchange: HttpExchange,
        actionEndpoint: PrivateOntologyActionEndpoint,
    ) {
        try {
            exchange.responseHeaders.set("Access-Control-Allow-Origin", config.corsAllowOrigin)
            exchange.responseHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS")
            exchange.responseHeaders.set("Access-Control-Allow-Headers", "Content-Type")
            if (exchange.requestMethod == "OPTIONS") {
                exchange.sendResponseHeaders(204, -1)
                exchange.close()
                return
            }

            val response = actionEndpoint.handle(
                PrivateSemanticQueryRequest(
                    method = exchange.requestMethod,
                    path = exchange.requestURI.path,
                    body = exchange.requestBody.bufferedReader(StandardCharsets.UTF_8).use { it.readText() },
                ),
            )
            writeResponse(exchange, response)
        } catch (error: RuntimeException) {
            val response = PrivateSemanticQueryResponse(
                statusCode = 500,
                payload = SemanticResponseSerializer().error(
                    code = SemanticErrorCode.INTERNAL_SEMANTIC_SERVICE_ERROR,
                    message = "Private ontology action endpoint failed before a response could be written.",
                    detail = error.message,
                ),
            )
            writeResponse(exchange, response)
        }
    }

    private fun handleAiGovernance(
        exchange: HttpExchange,
        aiGovernanceEndpoint: PrivateAiGovernanceEndpoint,
    ) {
        try {
            exchange.responseHeaders.set("Access-Control-Allow-Origin", config.corsAllowOrigin)
            exchange.responseHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS")
            exchange.responseHeaders.set("Access-Control-Allow-Headers", "Content-Type")
            if (exchange.requestMethod == "OPTIONS") {
                exchange.sendResponseHeaders(204, -1)
                exchange.close()
                return
            }

            val response = aiGovernanceEndpoint.handle(
                PrivateSemanticQueryRequest(
                    method = exchange.requestMethod,
                    path = exchange.requestURI.path,
                    body = exchange.requestBody.bufferedReader(StandardCharsets.UTF_8).use { it.readText() },
                ),
            )
            writeResponse(exchange, response)
        } catch (error: RuntimeException) {
            val response = PrivateSemanticQueryResponse(
                statusCode = 500,
                payload = SemanticResponseSerializer().error(
                    code = SemanticErrorCode.INTERNAL_SEMANTIC_SERVICE_ERROR,
                    message = "Private AI governance endpoint failed before a response could be written.",
                    detail = error.message,
                ),
            )
            writeResponse(exchange, response)
        }
    }

    private fun writeResponse(exchange: HttpExchange, response: PrivateSemanticQueryResponse) {
        val bytes = response.jsonBody().toByteArray(StandardCharsets.UTF_8)
        exchange.responseHeaders.set("Content-Type", response.contentType)
        exchange.sendResponseHeaders(response.statusCode, bytes.size.toLong())
        exchange.responseBody.use { output -> output.write(bytes) }
    }
}

data class PrivateSemanticQueryEndpointServerConfig(
    val host: String = "127.0.0.1",
    val port: Int = 18080,
    val corsAllowOrigin: String = "*",
) {
    init {
        require(host == "127.0.0.1" || host == "localhost") {
            "private semantic endpoint must bind to a loopback host"
        }
        require(port in 0..65535) { "port must be between 0 and 65535" }
    }
}
