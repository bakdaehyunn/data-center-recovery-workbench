package com.dcai.semanticservice.query

import com.google.gson.Gson
import com.google.gson.JsonParseException
import redis.clients.jedis.ConnectionPoolConfig
import redis.clients.jedis.DefaultJedisClientConfig
import redis.clients.jedis.RedisClient
import redis.clients.jedis.exceptions.JedisException
import java.net.URI
import java.security.MessageDigest
import java.time.Duration
import java.util.HexFormat
import java.util.concurrent.atomic.AtomicReference

class RedisQueryCache private constructor(
    private val redis: RedisClient,
    private val generation: String,
    private val queryVersions: Map<String, String>,
) : AutoCloseable {
    private val gson = Gson()
    private val retryAt = AtomicReference<Long?>(null)

    internal data class Result(val report: QueryExecutionReport, val status: String)

    internal fun execute(
        revision: String?,
        queryId: String,
        parameters: Map<String, String>,
        page: QueryPageRequest?,
        load: () -> QueryExecutionReport,
    ): Result {
        val version = queryVersions[queryId]
        if (revision == null || version == null) return Result(load(), "bypass")
        if (onCooldown()) return Result(load(), "fallback")

        val key = "dcai:semantic:v1:" + hash(gson.toJson(listOf(generation, revision, queryId, version, parameters.toSortedMap(), page)))
        val stored = try {
            redis.get(key)
        } catch (_: JedisException) {
            pause()
            return Result(load(), "fallback")
        }
        val hit = stored?.let {
            try {
                gson.fromJson(it, QueryExecutionReport::class.java)
                    ?.takeIf { report -> report.queryId == queryId && report.rowCount == report.rows.size && report.rows.isNotEmpty() }
            } catch (_: JsonParseException) {
                null
            }
        }
        if (hit != null) return Result(hit, "hit")

        val report = load()
        if (report.rows.isNotEmpty() && !onCooldown()) {
            val serialized = gson.toJson(report)
            if (serialized.toByteArray().size <= 256 * 1024) {
                try {
                    redis.setex(key, 45, serialized)
                } catch (_: JedisException) {
                    pause()
                    return Result(report, "fallback")
                }
            }
        }
        return Result(report, "miss")
    }

    private fun onCooldown() = retryAt.get()?.let { System.nanoTime() - it < 0 } == true

    private fun pause() {
        retryAt.set(System.nanoTime() + Duration.ofSeconds(2).toNanos())
    }

    override fun close() = redis.close()

    companion object {
        private val CACHED_QUERIES = setOf(
            "semanticFollowUpQueueList", "semanticFollowUpDetail", "semanticIncidentTimeline", "semanticIncidentEvidence",
        )

        internal fun fromEnvironment(manifest: ApprovedQueryManifest, env: Map<String, String>): RedisQueryCache? {
            val uri = env["DCAI_REDIS_URL"]?.takeIf(String::isNotBlank)?.let(URI::create) ?: return null
            require(uri.scheme in setOf("redis", "rediss") && uri.host != null && uri.rawUserInfo == null &&
                uri.query == null && uri.fragment == null && uri.path.orEmpty() in setOf("", "/")) {
                "DCAI_REDIS_URL must be a Redis host and port. Set credentials separately."
            }
            val generation = requireNotNull(env["DCAI_REDIS_DATASET_GENERATION"]) {
                "Redis requires DCAI_REDIS_DATASET_GENERATION"
            }
            require(Regex("[a-zA-Z0-9._-]{1,100}").matches(generation)) { "Invalid Redis dataset generation" }
            val config = DefaultJedisClientConfig.builder().timeoutMillis(125).ssl(uri.scheme == "rediss").apply {
                env["DCAI_REDIS_USER"]?.let(::user)
                env["DCAI_REDIS_PASSWORD"]?.let(::password)
            }.build()
            val pool = ConnectionPoolConfig().apply {
                maxTotal = 8
                blockWhenExhausted = false
            }
            val client = RedisClient.builder()
                .hostAndPort(uri.host, if (uri.port == -1) 6379 else uri.port)
                .clientConfig(config)
                .poolConfig(pool)
                .build()
            val versions = manifest.entries.filterKeys { it in CACHED_QUERIES }.mapValues { (_, query) -> hash(query.sparql) }
            return RedisQueryCache(client, generation, versions)
        }

        private fun hash(value: String): String =
            HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)))
    }
}
