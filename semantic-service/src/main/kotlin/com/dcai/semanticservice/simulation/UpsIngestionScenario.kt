package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.replay.RecoveryEvent
import com.dcai.semanticservice.replay.RecoveryReviewReplay
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant

internal enum class UpsScenario { NORMAL, VALIDATION_OUTAGE }
internal enum class IngestionMode { MANUAL, AUTOMATIC }

internal data class UpsDelivery(val second: Long, val source: String, val version: Int, val event: RecoveryEvent, val alarm: UpsAlarm? = null) {
    val recordId = event.evidence.id
}

internal class UpsIngestionScenario(path: Path, val scenario: UpsScenario) {
    private val epoch = Instant.parse("2026-06-09T01:00:00Z")
    private val events = RecoveryReviewReplay.sourceEvents().associateBy { it.evidence.id }
    private val deliveries = Files.readAllLines(path).filter { it.isNotBlank() && !it.startsWith("#") }.map { line ->
        val columns = line.split('\t')
        require(columns.size == 4) { "UPS delivery rows require second, source, record ID, and version" }
        val (second, source, id, version) = columns
        require(source in SOURCES) { "Unknown UPS source: $source" }
        val event = events.getValue(id).let {
            if (it is RecoveryEvent.OperationsCheck && id == "EVIDENCE-001") it.copy(evidence = it.evidence.copy(at = events.getValue("INC-001").evidence.at)) else it
        }
        UpsDelivery(second.toLong().also { require(it >= 0) }, source, version.toInt().also { require(it > 0) }, event)
    }.groupBy { Triple(it.source, it.recordId, it.version) }.values.map { retransmissions ->
        retransmissions.minBy { it.second }
    }
    private val hasOutage = scenario == UpsScenario.VALIDATION_OUTAGE
    val steps = (deliveries.map { it.second } + if (hasOutage) listOf(6L, 30L) else emptyList()).distinct().sorted()

    init {
        require(deliveries.map { it.recordId }.toSet() == events.keys) { "UPS delivery schedule must cover each fixture event" }
        require(deliveries.groupBy { it.recordId }.values.all { versions -> versions.map { it.source }.distinct().size == 1 }) {
            "UPS record ownership cannot change across versions"
        }
        require(steps.first() == 0L)
    }

    fun delivered(second: Long): List<UpsDelivery> = deliveries
        .filter { it.second <= second && !(hasOutage && it.source == VALIDATION && it.second in 6..29 && second < 30) }
        .groupBy { it.recordId }
        .values.map { versions -> versions.maxBy { it.version } }
        .sortedWith(compareBy({ it.event.evidence.at }, { it.second }))

    fun receivedSecond(delivery: UpsDelivery): Long =
        if (hasOutage && delivery.source == VALIDATION && delivery.second in 6..29) 30 else delivery.second

    fun lastSuccess(second: Long): Long = if (hasOutage && second in 6..29) 5 else second - second % 5
    fun validationConnected(second: Long): Boolean = !hasOutage || second !in 6..29
    fun validationStale(second: Long): Boolean = second - lastSuccess(second) >= 15
    fun clock(second: Long): Instant = epoch.plusSeconds(second)

    companion object {
        const val VALIDATION = "facilities-validation"
        val SOURCES = setOf(VALIDATION, "facility-monitoring", "maintenance", "incident-management")
    }
}
