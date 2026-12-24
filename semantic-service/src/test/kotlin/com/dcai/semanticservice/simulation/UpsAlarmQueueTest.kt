package com.dcai.semanticservice.simulation

import com.google.gson.Gson
import java.nio.file.Files
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class UpsAlarmQueueTest {
    private class MemoryTransport : UpsAlarmTransport {
        val events = mutableListOf<String>()
        val queue = ArrayDeque<UpsQueueDelivery>()
        var failPublish = false
        var failQuarantine = false
        override fun ready() = Unit
        override fun submit(alarm: QueuedUpsAlarm) {
            events += "confirm"
            if (failPublish) error("no confirm")
            queue.addLast(UpsQueueDelivery(queue.size.toLong(), Gson().toJson(alarm).toByteArray()))
        }
        override fun next() = queue.firstOrNull()
        override fun quarantine(delivery: UpsQueueDelivery, reason: String) {
            events += "quarantine"
            if (failQuarantine) error("quarantine unavailable")
        }
        override fun acknowledge(delivery: UpsQueueDelivery) { events += "ack"; queue.removeFirst() }
        override fun reset() { events += "reset" }
        override fun close() = Unit
    }

    @Test fun confirmedIntakeDoesNotDependOnFusekiAndPublicationPrecedesAck() {
        val pending = UpsPendingReceipts(Files.createTempDirectory("ups-pending"))
        val transport = MemoryTransport()
        val receiver = UpsQueueReceiver(transport, pending)
        val response = receiver.accept("""{"state":"ACTIVE"}""", false)
        assertEquals(202, response.status)
        assertEquals("pending", response.payload["processing"])
        assertFalse(pending.current())
        assertEquals(listOf("confirm"), transport.events)

        var storageAvailable = false
        var clock = Instant.parse("2026-12-24T00:00:00Z")
        val processor = UpsQueueProcessor(transport, pending, write = {
            transport.events += "journal"
            check(storageAvailable)
            UpsAlarmResult(200, emptyMap())
        }, publish = { transport.events += "publish" }, now = { clock }, log = {})
        processor.tick()
        assertEquals(listOf("confirm", "journal", "reset"), transport.events)
        assertFalse(pending.current())
        assertEquals(1, transport.queue.size)
        processor.tick()
        assertEquals(3, transport.events.size) // no hot retry
        storageAvailable = true
        clock = clock.plusSeconds(1)
        processor.tick()
        assertEquals(listOf("journal", "publish", "ack"), transport.events.takeLast(3))
        assertTrue(pending.current())
        assertTrue(transport.queue.isEmpty())
    }

    @Test fun failedConfirmationLeavesUncertaintyAndRetryUsesSameIdentity() {
        val pending = UpsPendingReceipts(Files.createTempDirectory("ups-pending"))
        val transport = MemoryTransport().apply { failPublish = true }
        val receiver = UpsQueueReceiver(transport, pending)
        val body = """{"state":"ACTIVE"}"""
        assertFails { receiver.accept(body, false) }
        assertFalse(pending.current())
        assertEquals(1L, pending.count())
        transport.failPublish = false
        assertEquals(QueuedUpsAlarm.identity(false, body), receiver.accept(body, false).payload["receiptId"])
        assertEquals(1L, pending.count())
        assertEquals(1, transport.queue.size)
    }

    @Test fun failedQuarantineNeverAcknowledgesAndInvalidRecordRemainsUnresolved() {
        val pending = UpsPendingReceipts(Files.createTempDirectory("ups-pending"))
        val transport = MemoryTransport().apply { failQuarantine = true }
        UpsQueueReceiver(transport, pending).accept("{}", false)
        var clock = Instant.EPOCH
        val processor = UpsQueueProcessor(transport, pending, write = { UpsAlarmResult(422, emptyMap()) },
            publish = { error("invalid record must not publish") }, now = { clock }, log = {})
        processor.tick()
        assertFalse("ack" in transport.events)
        assertFalse(pending.current())
        transport.failQuarantine = false
        clock = clock.plusSeconds(1)
        processor.tick()
        assertEquals(listOf("quarantine", "ack"), transport.events.takeLast(2))
        assertFalse(pending.current())
        assertTrue(transport.queue.isEmpty())
    }

    @Test fun disabledStorageIsNotCurrentAndInvalidInputDoesNotPublish() {
        val missing = UpsPendingReceipts(Files.createTempDirectory("ups-parent").resolve("missing"))
        assertFalse(missing.current())
        val transport = MemoryTransport()
        val receiver = UpsQueueReceiver(transport, missing)
        assertFails { receiver.accept("{", false) }
        assertTrue(transport.events.isEmpty())
    }

    @Test fun publicationFailurePreservesReceiptAndDoesNotAck() {
        val pending = UpsPendingReceipts(Files.createTempDirectory("ups-pending"))
        val transport = MemoryTransport()
        UpsQueueReceiver(transport, pending).accept("{}", false)
        val processor = UpsQueueProcessor(transport, pending, write = { UpsAlarmResult(202, emptyMap()) },
            publish = { error("publication failed") }, log = {})
        processor.tick()
        assertFalse("ack" in transport.events)
        assertFalse(pending.current())
        assertEquals(1, transport.queue.size)
    }
}
