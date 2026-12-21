package com.dcai.semanticservice.api

import com.dcai.semanticservice.response.SemanticErrorCode
import com.dcai.semanticservice.response.SemanticResponseSerializer
import com.dcai.semanticservice.replay.RecoveryReviewReplay
import com.dcai.semanticservice.simulation.UpsIngestionSimulation
import com.dcai.semanticservice.simulation.SharedUpsRevisions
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
    private val upsSimulation: UpsIngestionSimulation? = null,
    private val sharedUpsRevisions: SharedUpsRevisions? = null,
    private val queryCache: AutoCloseable? = null,
) : AutoCloseable {
    private val server: HttpServer = HttpServer.create(InetSocketAddress(config.host, config.port), 0)

    private val workers = Executors.newFixedThreadPool(8)
    private val simulationWorker = upsSimulation?.takeIf { it.automatic }?.let { Executors.newSingleThreadScheduledExecutor() }
    private val maintenanceWorker = upsSimulation?.shared?.let { Executors.newSingleThreadScheduledExecutor() }
    private val graphAccess = ReentrantReadWriteLock(true)
    private val instance = System.getenv("HOSTNAME") ?: "local"

    val address: InetSocketAddress
        get() = server.address

    fun start(): PrivateSemanticQueryEndpointServer {
        upsSimulation?.let { simulation ->
            try {
                simulation.initialize()
            } catch (failure: Throwable) {
                close()
                throw failure
            }
            val start = System.nanoTime()
            val first = simulation.currentSecond()
            simulationWorker?.scheduleWithFixedDelay({
                graphAccess.write {
                    runCatching {
                        simulation.tick(first, TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - start))
                        simulation.publishPendingAlarm()
                    }
                        .onFailure { log("UPS simulation could not publish the next revision: ${it.message}") }
                }
            }, 1, 1, TimeUnit.SECONDS)
            maintenanceWorker?.scheduleWithFixedDelay({
                graphAccess.write {
                    runCatching { simulation.maintain() }
                        .onFailure { log("UPS simulation maintenance failed: ${it.message}") }
                }
            }, 5, 5, TimeUnit.SECONDS)
        }
        upsSimulation?.takeIf { it.acceptsAlarms }?.let { simulation ->
            server.createContext("/ingest/ups-alarms") { exchange -> handleAlarm(exchange, simulation) }
        }
        server.createContext("/semantic/ups-simulation", ::handleSimulation)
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
        simulationWorker?.shutdownNow()
        maintenanceWorker?.shutdownNow()
        server.stop(if (sharedUpsRevisions == null) 0 else 10)
        workers.shutdownNow()
        queryCache?.close()
        graphAccess.write { upsSimulation?.close() }
    }

    private fun handleAlarm(exchange: HttpExchange, simulation: UpsIngestionSimulation) {
        exchange.use {
            exchange.responseHeaders.set("Cache-Control", "no-store")
            val path = exchange.requestURI.path
            val response = when {
                path !in setOf("/ingest/ups-alarms", "/ingest/ups-alarms/heartbeat") ->
                    PrivateSemanticQueryResponse(404, mapOf("status" to "not_found"))
                exchange.requestMethod != "POST" ->
                    PrivateSemanticQueryResponse(405, mapOf("status" to "method_not_allowed"))
                !simulation.authorizedAlarmSender(exchange.requestHeaders.getFirst("Authorization")) ->
                    PrivateSemanticQueryResponse(401, mapOf("status" to "unauthorized"))
                else -> {
                    val bytes = exchange.requestBody.readNBytes(4097)
                    if (bytes.size > 4096) PrivateSemanticQueryResponse(413, mapOf("status" to "payload_too_large"))
                    else try {
                        val body = StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString()
                        val result = graphAccess.write { simulation.receiveAlarm(body, path.endsWith("/heartbeat")) }
                        PrivateSemanticQueryResponse(result.status, result.payload)
                    } catch (_: IllegalArgumentException) {
                        PrivateSemanticQueryResponse(400, mapOf("status" to "invalid_alarm"))
                    } catch (_: java.nio.charset.CharacterCodingException) {
                        PrivateSemanticQueryResponse(400, mapOf("status" to "invalid_alarm"))
                    } catch (_: Exception) {
                        log("UPS alarm journal could not persist a request")
                        PrivateSemanticQueryResponse(503, mapOf("status" to "journal_unavailable"))
                    }
                }
            }
            writeResponse(exchange, response)
        }
    }

    private fun handleSimulation(exchange: HttpExchange) {
        exchange.use {
            exchange.responseHeaders.set("Cache-Control", "no-store")
            val simulation = upsSimulation
            val path = exchange.requestURI.path
            setSimulationHeaders(exchange)
            if (path == "/semantic/ups-simulation" && exchange.requestMethod == "OPTIONS") {
                exchange.sendResponseHeaders(204, -1)
                return
            }
            val response = when {
                path == "/semantic/ups-simulation" && exchange.requestMethod == "GET" &&
                    (simulation != null || sharedUpsRevisions != null) -> {
                    if (sharedUpsRevisions != null) withSharedRevision(exchange) { current ->
                        PrivateSemanticQueryResponse(200, current.payload.mapNotNull { (key, value) ->
                            value?.let { key to it }
                        }.toMap())
                    } else graphAccess.read {
                        if (simulation?.available == true) PrivateSemanticQueryResponse(200, simulation.payload().mapNotNull { (key, value) ->
                            value?.let { key to it }
                        }.toMap())
                        else simulationUnavailable()
                    }
                }
                path == "/semantic/ups-simulation/advance" && exchange.requestMethod == "POST" &&
                    simulation != null && !simulation.automatic && exchange.requestHeaders.getFirst("X-UPS-Simulation-Control") == "advance" -> graphAccess.write {
                    runCatching { PrivateSemanticQueryResponse(200, mapOf("advanced" to simulation.advance(), "revision" to simulation.revision.orEmpty())) }
                        .getOrElse {
                            log("UPS simulation publication failed: ${it.message}")
                            simulationUnavailable()
                        }
                }
                path == "/semantic/ups-simulation/publish" && exchange.requestMethod == "POST" &&
                    simulation != null && simulation.acceptsAlarms && !simulation.automatic &&
                    exchange.requestHeaders.getFirst("X-UPS-Simulation-Control") == "publish" -> graphAccess.write {
                    runCatching { PrivateSemanticQueryResponse(200,
                        mapOf("published" to simulation.publishPendingAlarm(), "revision" to simulation.revision.orEmpty())) }
                        .getOrElse {
                            log("UPS alarm publication failed: ${it.message}")
                            simulationUnavailable()
                        }
                }
                else -> PrivateSemanticQueryResponse(404, mapOf("status" to "not_found"))
            }
            writeResponse(exchange, response)
        }
    }

    private fun setSimulationHeaders(exchange: HttpExchange) {
        exchange.responseHeaders.set("Access-Control-Allow-Origin", config.corsAllowOrigin)
        exchange.responseHeaders.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        exchange.responseHeaders.set("Access-Control-Allow-Headers", "Content-Type, X-Interaction-Id, X-Simulation-Revision")
        exchange.responseHeaders.set("Access-Control-Expose-Headers", "X-Request-Id, X-Simulation-Revision, X-API-Instance, X-Query-Cache")
    }

    private fun withSharedRevision(
        exchange: HttpExchange,
        block: (SharedUpsRevisions.Revision) -> PrivateSemanticQueryResponse,
    ): PrivateSemanticQueryResponse {
        val pin = exchange.requestHeaders.getFirst("X-Simulation-Revision")
        val revision = runCatching { checkNotNull(sharedUpsRevisions).resolve(pin) }.getOrElse {
            return simulationUnavailable()
        }
        if (revision == null) return if (pin == null) simulationUnavailable() else PrivateSemanticQueryResponse(
            409, mapOf("status" to "simulation_revision_unavailable"), errorKind = "simulation_revision_unavailable",
        )
        exchange.responseHeaders.set("X-Simulation-Revision", revision.id)
        exchange.responseHeaders.set("X-API-Instance", instance)
        exchange.responseHeaders.set("Cache-Control", "no-store")
        return block(revision)
    }

    private fun suppressUnverifiedAlarmReadiness(
        result: PrivateSemanticQueryResponse,
        revision: SharedUpsRevisions.Revision,
    ): PrivateSemanticQueryResponse {
        val source = revision.payload["alarmSource"] as? Map<*, *> ?: return result
        if (source["status"] == "CURRENT") return result
        val records = result.payload["records"] as? List<*> ?: return result
        val visible = records.map {
            val record = it as? Map<*, *>
            if (record?.get("incidentId") == "INC-001" && record.containsKey("restoreReadinessSummary")) {
                record + mapOf("restoreReadinessSummary" to "UPS 경보 원천을 확인할 수 없어 현재 복구 판단을 유보합니다.",
                    "restoreReadinessStatus" to "UNKNOWN")
            } else it
        }
        return result.copy(payload = result.payload + ("records" to visible))
    }

    private fun simulationUnavailable() = PrivateSemanticQueryResponse(
        503, SemanticResponseSerializer().error(
            SemanticErrorCode.GRAPH_UNAVAILABLE, "UPS simulation graph revision is not available.",
        ), errorKind = "simulation_unavailable",
    )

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
        exchange.responseHeaders.set("Access-Control-Expose-Headers",
            if (upsSimulation == null) "X-Request-Id" else "X-Request-Id, X-Simulation-Revision")
        if (sharedUpsRevisions != null) setSimulationHeaders(exchange)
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
                if (sharedUpsRevisions != null) withSharedRevision(exchange) { revision ->
                    val result = endpoint.handle(request.copy(namedGraphs = revision.graphs, revision = revision.id))
                    suppressUnverifiedAlarmReadiness(result, revision)
                } else graphAccess.read {
                    upsSimulation?.revision?.let { exchange.responseHeaders.set("X-Simulation-Revision", it) }
                    if (upsSimulation?.available == false) simulationUnavailable() else endpoint.handle(request)
                }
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
                "cacheStatus" to response?.cacheStatus,
                "instance" to instance, "revision" to exchange.responseHeaders.getFirst("X-Simulation-Revision"),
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
        response.cacheStatus?.let { exchange.responseHeaders.set("X-Query-Cache", it) }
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
