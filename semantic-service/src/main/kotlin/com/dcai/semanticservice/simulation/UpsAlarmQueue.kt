package com.dcai.semanticservice.simulation

import com.google.gson.Gson
import com.google.gson.JsonParser
import com.rabbitmq.client.AMQP
import com.rabbitmq.client.Channel
import com.rabbitmq.client.Connection
import com.rabbitmq.client.ConnectionFactory
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.time.Instant
import java.util.HexFormat
import java.util.concurrent.atomic.AtomicBoolean

/** Marker metadata only: RabbitMQ holds the original payload. A missing/unreadable ledger is never current. */
internal class UpsPendingReceipts(private val directory: Path, private val limit: Int = 10_000) {
    fun initialize() { Files.createDirectories(directory) }

    fun mark(id: String) {
        val marker = path(id)
        if (Files.exists(marker)) return
        check(count() < limit) { "Pending receipt capacity reached" }
        val temporary = Files.createTempFile(directory, ".receipt-", ".tmp")
        try {
            Files.writeString(temporary, Instant.now().toString(), StandardOpenOption.SYNC)
            Files.move(temporary, marker, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            forceDirectory()
        } finally { Files.deleteIfExists(temporary) }
    }

    fun complete(id: String) {
        Files.deleteIfExists(path(id))
        forceDirectory()
    }

    fun count(): Long = Files.list(directory).use { paths ->
        paths.filter { ID.matches(it.fileName.toString()) }.count()
    }

    fun current(): Boolean = runCatching { count() == 0L }.getOrDefault(false)

    private fun path(id: String): Path {
        require(ID.matches(id))
        return directory.resolve(id)
    }

    private fun forceDirectory() = FileChannel.open(directory, StandardOpenOption.READ).use { it.force(true) }

    companion object {
        private val ID = Regex("[a-f0-9]{64}")
        fun fromEnvironment(env: Map<String, String>): UpsPendingReceipts? =
            env["DCAI_UPS_PENDING_DIR"]?.let { UpsPendingReceipts(Path.of(it)) }
    }
}

internal data class QueuedUpsAlarm(val id: String, val heartbeat: Boolean, val receivedAt: String, val body: String) {
    fun timestamp(): Instant = Instant.parse(receivedAt)
    fun valid(): Boolean = id == identity(heartbeat, body) && body.toByteArray(Charsets.UTF_8).size <= 4096 &&
        runCatching { timestamp() }.isSuccess

    companion object {
        fun identity(heartbeat: Boolean, body: String): String = HexFormat.of().formatHex(
            MessageDigest.getInstance("SHA-256").digest("$heartbeat\u0000$body".toByteArray(Charsets.UTF_8)),
        )
        fun create(heartbeat: Boolean, body: String, now: Instant = Instant.now()) =
            QueuedUpsAlarm(identity(heartbeat, body), heartbeat, now.toString(), body)
    }
}

internal data class UpsQueueDelivery(val tag: Long, val body: ByteArray)

internal interface UpsAlarmTransport : AutoCloseable {
    fun ready()
    fun submit(alarm: QueuedUpsAlarm)
    fun next(): UpsQueueDelivery?
    fun quarantine(delivery: UpsQueueDelivery, reason: String)
    fun acknowledge(delivery: UpsQueueDelivery)
    /** Closing an unacked delivery's channel returns it to the broker. */
    fun reset()
}

/** One caller/thread per instance. Publisher and processor use distinct connections. */
internal class RabbitUpsAlarmTransport(private val factory: ConnectionFactory) : UpsAlarmTransport {
    private var connection: Connection? = null
    private var channel: Channel? = null
    private val returned = AtomicBoolean(false)
    private val gson = Gson()

    private fun channel(): Channel {
        channel?.takeIf { it.isOpen }?.let { return it }
        reset()
        val conn = factory.newConnection("dcai-ups-alarm")
        connection = conn
        try {
            val ch = conn.createChannel()
            channel = ch
            ch.queueDeclare(QUEUE, true, false, false, mapOf(
                "x-max-length" to 10_000, "x-max-length-bytes" to 64 * 1024 * 1024,
                "x-overflow" to "reject-publish",
            ))
            ch.queueDeclare(QUARANTINE, true, false, false, mapOf(
                "x-max-length" to 10_000, "x-max-length-bytes" to 64 * 1024 * 1024,
                "x-overflow" to "reject-publish",
            ))
            ch.confirmSelect()
            ch.basicQos(1)
            ch.addReturnListener { _ -> returned.set(true) }
            return ch
        } catch (failure: Exception) {
            reset()
            throw failure
        }
    }

    override fun ready() { channel().queueDeclarePassive(QUEUE) }

    private fun confirmed(queue: String, id: String?, body: ByteArray, type: String) {
        val ch = channel()
        returned.set(false)
        val properties = AMQP.BasicProperties.Builder().deliveryMode(2).contentType("application/json")
            .messageId(id).type(type).build()
        ch.basicPublish("", queue, true, properties, body)
        ch.waitForConfirmsOrDie(3_000)
        check(!returned.get()) { "RabbitMQ returned an unroutable message" }
    }

    override fun submit(alarm: QueuedUpsAlarm) =
        confirmed(QUEUE, alarm.id, gson.toJson(alarm).toByteArray(Charsets.UTF_8), "ups.receipt")

    override fun next(): UpsQueueDelivery? = channel().basicGet(QUEUE, false)?.let {
        UpsQueueDelivery(it.envelope.deliveryTag, it.body)
    }

    override fun quarantine(delivery: UpsQueueDelivery, reason: String) =
        confirmed(QUARANTINE, null, gson.toJson(mapOf("reason" to reason,
            "originalEnvelope" to delivery.body.toString(Charsets.UTF_8))).toByteArray(Charsets.UTF_8), "ups.quarantine")

    override fun acknowledge(delivery: UpsQueueDelivery) {
        // Never ACK a delivery tag on a recreated channel.
        checkNotNull(channel).basicAck(delivery.tag, false)
    }

    override fun reset() {
        runCatching { channel?.abort() }
        runCatching { connection?.abort() }
        channel = null
        connection = null
    }
    override fun close() = reset()

    companion object {
        private const val QUEUE = "ups-critical-v1"
        private const val QUARANTINE = "ups-critical-quarantine-v1"
        fun fromEnvironment(env: Map<String, String>): RabbitUpsAlarmTransport {
            val host = requireNotNull(env["DCAI_UPS_RABBIT_HOST"])
            require(host in setOf("localhost", "127.0.0.1", "ups-rabbitmq"))
            val factory = ConnectionFactory().apply {
                this.host = host
                port = (env["DCAI_UPS_RABBIT_PORT"] ?: "5672").toInt()
                username = requireNotNull(env["DCAI_UPS_RABBIT_USER"])
                password = requireNotNull(env["DCAI_UPS_RABBIT_PASSWORD"])
                virtualHost = env["DCAI_UPS_RABBIT_VHOST"] ?: "/"
                connectionTimeout = 1_500
                handshakeTimeout = 3_000
                channelRpcTimeout = 4_000
                requestedHeartbeat = 10
                isAutomaticRecoveryEnabled = false
            }
            return RabbitUpsAlarmTransport(factory)
        }
    }
}

internal class UpsQueueReceiver(private val transport: UpsAlarmTransport, private val receipts: UpsPendingReceipts) : AutoCloseable {
    @Synchronized fun accept(body: String, heartbeat: Boolean): UpsAlarmResult {
        require(runCatching { JsonParser.parseString(body).isJsonObject }.getOrDefault(false))
        require(body.toByteArray(Charsets.UTF_8).size <= 4096)
        val item = QueuedUpsAlarm.create(heartbeat, body)
        // Record uncertainty before attempting publish. A lost confirmation is not a success.
        receipts.mark(item.id)
        try { transport.submit(item) } catch (failure: Exception) {
            transport.reset()
            throw failure
        }
        return UpsAlarmResult(if (heartbeat) 200 else 202, mapOf(
            "status" to "queued", "receiptId" to item.id, "processing" to "pending",
        ))
    }

    @Synchronized fun ready(): Boolean = runCatching {
        check(receipts.count() < 10_000)
        transport.ready()
        true
    }.getOrElse { transport.reset(); false }

    @Synchronized override fun close() = transport.close()
}

internal class UpsQueueProcessor(
    private val transport: UpsAlarmTransport,
    private val receipts: UpsPendingReceipts,
    private val write: (QueuedUpsAlarm) -> UpsAlarmResult,
    private val publish: () -> Unit,
    private val now: () -> Instant = Instant::now,
    private val log: (String) -> Unit = ::println,
) : AutoCloseable {
    private var retryAt = Instant.MIN
    private var failures = 0
    private val gson = Gson()

    fun tick() {
        if (now() < retryAt) return
        try {
            val delivery = transport.next() ?: run { failures = 0; return }
            val item = runCatching {
                gson.fromJson(delivery.body.toString(Charsets.UTF_8), QueuedUpsAlarm::class.java)
                    .also { require(it.valid()) }
            }.getOrNull()
            val result = item?.let {
                try { write(it) } catch (_: IllegalArgumentException) { UpsAlarmResult(400, emptyMap()) }
            }
            when {
                result == null || result.status in 400..499 -> {
                    // A bad record is retained before ACK; keep its marker unresolved for investigation.
                    transport.quarantine(delivery, "invalid_or_conflicting_record")
                    log("ups_queue_quarantined")
                }
                result.status in 200..299 -> {
                    if (!checkNotNull(item).heartbeat) publish()
                    receipts.complete(item.id)
                    log("ups_queue_published receiptId=${item.id}")
                }
                else -> error("UPS processing is unavailable")
            }
            transport.acknowledge(delivery)
            failures = 0
        } catch (_: Exception) {
            // No ACK on failure. Reopen connection after bounded backoff; never drop an accepted alarm.
            transport.reset()
            failures = (failures + 1).coerceAtMost(5)
            retryAt = now().plusSeconds((1L shl (failures - 1)).coerceAtMost(15))
            log("ups_queue_processing_deferred")
        }
    }

    override fun close() = transport.close()
}
