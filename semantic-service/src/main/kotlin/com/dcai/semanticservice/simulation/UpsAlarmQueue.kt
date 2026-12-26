package com.dcai.semanticservice.simulation

import com.google.gson.Gson
import com.google.gson.JsonParser
import com.rabbitmq.client.AMQP
import com.rabbitmq.client.Channel
import com.rabbitmq.client.Connection
import com.rabbitmq.client.ConnectionFactory
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.time.Instant
import java.util.HexFormat
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** Receipt metadata only. RabbitMQ holds the original payload. */
internal class UpsPendingReceipts(private val directory: Path, private val limit: Int = 10_000) {
    private val gson = Gson()

    data class Summary(val unconfirmed: Int, val queued: Int, val quarantined: Int, val oldestAt: String?) {
        val count: Long get() = (unconfirmed + queued + quarantined).toLong()
    }

    private enum class State { PUBLISH_UNCONFIRMED, QUEUED, QUARANTINED }
    private data class Entry(
        val id: String,
        val attemptId: String?,
        val receivedAt: String,
        val state: State,
        val sourceRecordId: String? = null,
        val recordVersion: Int? = null,
    )

    fun initialize() { Files.createDirectories(directory) }

    fun mark(alarm: QueuedUpsAlarm) = mutate {
        val attempt = checkNotNull(alarm.attemptId)
        val existing = entries()
        // Reserve one recovery slot for resending an unresolved record at capacity.
        check(existing.size < limit || (existing.size == limit && existing.any {
            it.second.id == alarm.id && it.second.state == State.PUBLISH_UNCONFIRMED
        })) { "Pending receipt capacity reached" }
        val body = JsonParser.parseString(alarm.body).asJsonObject
        val sourceId = body.get("sourceRecordId")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
        val version = body.get("recordVersion")?.takeIf { it.isJsonPrimitive }?.asString?.toIntOrNull()
        write(path(alarm.id, attempt), Entry(alarm.id, attempt, alarm.receivedAt, State.PUBLISH_UNCONFIRMED, sourceId, version))
    }

    fun queued(alarm: QueuedUpsAlarm) = update(alarm, State.QUEUED)

    fun quarantine(alarm: QueuedUpsAlarm) = update(alarm, State.QUARANTINED)

    fun notPublished(alarm: QueuedUpsAlarm) = mutate {
        Files.deleteIfExists(path(alarm.id, alarm.attemptId))
        forceDirectory()
    }

    fun complete(alarm: QueuedUpsAlarm): List<String> = mutate {
        Files.deleteIfExists(path(alarm.id, alarm.attemptId))
        // A proven publication also resolves older, identical submissions with an unknown outcome.
        // Leave other confirmed deliveries and quarantined work for their own resolution.
        val reconciled = entries().filter { (_, entry) ->
            entry.id == alarm.id && entry.state == State.PUBLISH_UNCONFIRMED &&
                !Instant.parse(entry.receivedAt).isAfter(alarm.timestamp())
        }
        reconciled.forEach { (file, _) -> Files.deleteIfExists(file) }
        forceDirectory()
        reconciled.map { (_, entry) -> entry.attemptId ?: "legacy" }
    }

    fun summary(): Summary {
        val entries = entries().map { it.second }
        return Summary(
            entries.count { it.state == State.PUBLISH_UNCONFIRMED },
            entries.count { it.state == State.QUEUED },
            entries.count { it.state == State.QUARANTINED },
            entries.minOfOrNull { Instant.parse(it.receivedAt) }?.toString(),
        )
    }

    fun count(): Long = summary().count
    fun current(): Boolean = runCatching { count() == 0L }.getOrDefault(false)

    private fun update(alarm: QueuedUpsAlarm, state: State) = mutate {
        val file = path(alarm.id, alarm.attemptId)
        val entry = read(file) ?: return@mutate
        // A late confirmation must never revive a processed or quarantined attempt.
        if (entry.state != State.QUARANTINED) write(file, entry.copy(state = state))
    }

    private fun entries() = Files.list(directory).use { files ->
        files.filter { FILE.matches(it.fileName.toString()) }.toList().mapNotNull { file ->
            read(file)?.let { file to it }
        }
    }

    private fun read(file: Path): Entry? = try {
        val name = file.fileName.toString()
        val raw = Files.readString(file)
        if (ID.matches(name) && !raw.startsWith("{")) {
            Entry(name, null, Instant.parse(raw).toString(), State.PUBLISH_UNCONFIRMED)
        } else {
            gson.fromJson(raw, Entry::class.java).also {
                require(path(it.id, it.attemptId) == file)
                Instant.parse(it.receivedAt)
                checkNotNull(it.state)
            }
        }
    } catch (_: NoSuchFileException) { null }

    private fun write(file: Path, entry: Entry) {
        val temporary = Files.createTempFile(directory, ".receipt-", ".tmp")
        try {
            Files.writeString(temporary, gson.toJson(entry), StandardOpenOption.SYNC)
            Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            forceDirectory()
        } finally { Files.deleteIfExists(temporary) }
    }

    private fun path(id: String, attemptId: String?): Path {
        require(ID.matches(id) && (attemptId == null || ATTEMPT.matches(attemptId)))
        return directory.resolve(if (attemptId == null) id else "$id.$attemptId")
    }

    private fun <T> mutate(block: () -> T): T = synchronized(localWriters) {
        FileChannel.open(directory.resolve(".receipt-lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE).use { channel ->
            channel.lock().use { block() }
        }
    }

    private fun forceDirectory() = FileChannel.open(directory, StandardOpenOption.READ).use { it.force(true) }

    companion object {
        private val localWriters = Any()
        private val ID = Regex("[a-f0-9]{64}")
        private val ATTEMPT = Regex("[a-f0-9-]{36}")
        private val FILE = Regex("${ID.pattern}(?:\\.${ATTEMPT.pattern})?")
        fun fromEnvironment(env: Map<String, String>): UpsPendingReceipts? =
            env["DCAI_UPS_PENDING_DIR"]?.let { UpsPendingReceipts(Path.of(it)) }
    }
}

internal class UpsAlarmNotPublished(cause: Throwable? = null) : IllegalStateException("UPS alarm was not published", cause)

internal data class QueuedUpsAlarm(val id: String, val heartbeat: Boolean, val receivedAt: String, val body: String, val attemptId: String? = null) {
    fun timestamp(): Instant = Instant.parse(receivedAt)
    fun valid(): Boolean = id == identity(heartbeat, body) && body.toByteArray(Charsets.UTF_8).size <= 4096 &&
        runCatching { timestamp(); attemptId?.let(UUID::fromString) }.isSuccess

    companion object {
        fun identity(heartbeat: Boolean, body: String): String = HexFormat.of().formatHex(
            MessageDigest.getInstance("SHA-256").digest("$heartbeat\u0000$body".toByteArray(Charsets.UTF_8)),
        )
        fun create(heartbeat: Boolean, body: String, now: Instant = Instant.now()) =
            QueuedUpsAlarm(identity(heartbeat, body), heartbeat, now.toString(), body, UUID.randomUUID().toString())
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
        val ch = try { channel() } catch (failure: Exception) { throw UpsAlarmNotPublished(failure) }
        returned.set(false)
        val properties = AMQP.BasicProperties.Builder().deliveryMode(2).contentType("application/json")
            .messageId(id).type(type).build()
        ch.basicPublish("", queue, true, properties, body)
        ch.waitForConfirmsOrDie(3_000)
        if (returned.get()) throw UpsAlarmNotPublished()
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
        try { receipts.mark(item) } catch (failure: Exception) {
            runCatching { receipts.notPublished(item) }
            throw UpsAlarmNotPublished(failure)
        }
        try { transport.submit(item) } catch (failure: Exception) {
            if (failure is UpsAlarmNotPublished) receipts.notPublished(item)
            transport.reset()
            throw failure
        }
        receipts.queued(item)
        return UpsAlarmResult(if (heartbeat) 200 else 202, mapOf(
            "status" to "queued", "receiptId" to item.id, "attemptId" to checkNotNull(item.attemptId), "processing" to "pending",
        ))
    }

    @Synchronized fun ready(): Boolean = runCatching {
        receipts.summary() // Keep the receiver reachable for replay while admission is at capacity.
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
                    item?.let(receipts::quarantine)
                    log("ups_queue_quarantined")
                }
                result.status in 200..299 -> {
                    if (!checkNotNull(item).heartbeat) publish()
                    val reconciled = receipts.complete(item)
                    if (reconciled.isNotEmpty()) log("ups_queue_reconciled receiptId=${item.id} attemptId=${item.attemptId} resolved=${reconciled.joinToString(",")}")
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
