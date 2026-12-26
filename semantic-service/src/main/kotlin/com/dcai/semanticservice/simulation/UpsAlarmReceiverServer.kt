package com.dcai.semanticservice.simulation

import com.google.gson.Gson
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.Executors

/** A dedicated private intake process; no Fuseki client or graph initialization. */
internal class UpsAlarmReceiverServer(
    private val receiver: UpsQueueReceiver,
    private val token: String,
    host: String = "127.0.0.1",
    port: Int = 18080,
) : AutoCloseable {
    private val workers = Executors.newFixedThreadPool(2)
    private val server = HttpServer.create(InetSocketAddress(host, port), 0)
    private val gson = Gson()
    val address: InetSocketAddress get() = server.address

    init {
        require(host in setOf("127.0.0.1", "localhost"))
        require(token.length in 16..128)
        server.executor = workers
        server.createContext("/health/live") { exchange ->
            exchange.use { respond(it, if (it.requestURI.path == "/health/live" && it.requestMethod == "GET")
                UpsAlarmResult(200, mapOf("status" to "live")) else UpsAlarmResult(404, emptyMap())) }
        }
        server.createContext("/health/ready") { exchange ->
            exchange.use {
                val ready = it.requestURI.path == "/health/ready" && it.requestMethod == "GET" && receiver.ready()
                respond(it, UpsAlarmResult(if (ready) 200 else 503, mapOf("status" to if (ready) "ready" else "unavailable")))
            }
        }
        server.createContext("/ingest/ups-alarms", ::handle)
    }

    fun start(): UpsAlarmReceiverServer { server.start(); return this }

    private fun handle(exchange: HttpExchange) {
        exchange.use {
            val path = it.requestURI.path
            val header = it.requestHeaders.getFirst("Authorization")
            val result = when {
                path !in setOf("/ingest/ups-alarms", "/ingest/ups-alarms/heartbeat") ->
                    UpsAlarmResult(404, mapOf("status" to "not_found"))
                it.requestMethod != "POST" -> UpsAlarmResult(405, mapOf("status" to "method_not_allowed"))
                header == null || !MessageDigest.isEqual("Bearer $token".toByteArray(), header.toByteArray()) ->
                    UpsAlarmResult(401, mapOf("status" to "unauthorized"))
                else -> {
                    val bytes = it.requestBody.readNBytes(4097)
                    if (bytes.size > 4096) UpsAlarmResult(413, mapOf("status" to "payload_too_large"))
                    else try {
                        receiver.accept(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString(),
                            path.endsWith("/heartbeat"))
                    } catch (_: IllegalArgumentException) {
                        UpsAlarmResult(400, mapOf("status" to "invalid_alarm"))
                    } catch (_: java.nio.charset.CharacterCodingException) {
                        UpsAlarmResult(400, mapOf("status" to "invalid_alarm"))
                    } catch (_: UpsAlarmNotPublished) {
                        UpsAlarmResult(503, mapOf("status" to "queue_unavailable", "publicationState" to "NOT_PUBLISHED"))
                    } catch (_: Exception) {
                        UpsAlarmResult(503, mapOf("status" to "queue_unavailable", "publicationState" to "PUBLISH_UNCONFIRMED"))
                    }
                }
            }
            respond(it, result)
        }
    }

    private fun respond(exchange: HttpExchange, result: UpsAlarmResult) {
        val bytes = gson.toJson(result.payload).toByteArray(Charsets.UTF_8)
        exchange.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
        exchange.responseHeaders.set("Cache-Control", "no-store")
        exchange.sendResponseHeaders(result.status, bytes.size.toLong())
        exchange.responseBody.write(bytes)
    }

    override fun close() { server.stop(1); workers.shutdownNow(); receiver.close() }

    companion object {
        fun serve(env: Map<String, String>, host: String, port: Int) {
            val token = requireNotNull(env["DCAI_UPS_ALARM_TOKEN"])
            val receipts = checkNotNull(UpsPendingReceipts.fromEnvironment(env))
            receipts.initialize()
            val receiver = UpsQueueReceiver(RabbitUpsAlarmTransport.fromEnvironment(env), receipts)
            val server = UpsAlarmReceiverServer(receiver, token, host, port).start()
            Runtime.getRuntime().addShutdownHook(Thread { server.close() })
            println("ups_receiver_started port=${server.address.port}")
            Thread.currentThread().join()
        }
    }
}
