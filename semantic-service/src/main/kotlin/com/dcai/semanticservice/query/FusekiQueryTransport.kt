package com.dcai.semanticservice.query

import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpTimeoutException
import java.time.Duration
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

enum class FusekiFailureKind(val code: String) {
    CONNECT("dependency_connect_failed"),
    HTTP("dependency_http_error"),
    TIMEOUT("dependency_timeout"),
    RESULT("result_contract_error"),
}

class FusekiQueryFailure(val kind: FusekiFailureKind) : RuntimeException(kind.code)

data class FusekiCall(val operation: String, val durationMs: Long, val failure: FusekiFailureKind?)

internal class FusekiQueryTransport(config: FusekiReadOnlyConfig) {
    private val endpoint = URI.create(config.queryEndpointUrl)
    private val credentials = config.credentials
    private val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build()

    fun read(sparql: String, remainingNanos: Long, namedGraphs: List<String> = emptyList()): ByteArray {
        if (remainingNanos <= 0) throw FusekiQueryFailure(FusekiFailureKind.TIMEOUT)

        val scopedEndpoint = if (namedGraphs.isEmpty()) endpoint else {
            val dataset = namedGraphs.joinToString("&") { "named-graph-uri=" + URLEncoder.encode(it, StandardCharsets.UTF_8) }
            URI.create("$endpoint${if (endpoint.query == null) "?" else "&"}$dataset")
        }
        val request = HttpRequest.newBuilder(scopedEndpoint)
            .timeout(Duration.ofNanos(remainingNanos))
            .header("Accept", "application/sparql-results+json")
            .header("Content-Type", "application/sparql-query; charset=utf-8")
            .apply { credentials?.let { header("Authorization", it.authorization) } }
            .POST(HttpRequest.BodyPublishers.ofString(sparql))
            .build()
        val pending = client.sendAsync(request, HttpResponse.BodyHandlers.ofByteArray())
        val result = try {
            pending.get(remainingNanos, TimeUnit.NANOSECONDS)
        } catch (_: TimeoutException) {
            pending.cancel(true)
            throw FusekiQueryFailure(FusekiFailureKind.TIMEOUT)
        } catch (error: ExecutionException) {
            throw when (error.cause) {
                is HttpTimeoutException -> FusekiQueryFailure(FusekiFailureKind.TIMEOUT)
                is IOException -> FusekiQueryFailure(FusekiFailureKind.CONNECT)
                else -> IllegalStateException("Unexpected HTTP client failure", error.cause)
            }
        } catch (error: InterruptedException) {
            pending.cancel(true)
            Thread.currentThread().interrupt()
            throw IllegalStateException("Fuseki query interrupted", error)
        }
        if (result.statusCode() !in 200..299) throw FusekiQueryFailure(FusekiFailureKind.HTTP)
        return result.body()
    }
}
