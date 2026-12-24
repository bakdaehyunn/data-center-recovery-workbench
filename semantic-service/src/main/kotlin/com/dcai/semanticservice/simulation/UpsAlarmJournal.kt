package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.replay.EvidenceKind
import com.dcai.semanticservice.replay.RecoveryEvent
import com.dcai.semanticservice.replay.ReplayEvidence
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.apache.jena.query.ParameterizedSparqlString
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.HexFormat

internal const val UPS_ALARM_GRAPH = "urn:ups:ingress"
internal const val UPS_ALARM_SOURCE = "facility-monitoring"
internal const val UPS_ALARM_RECORD = "UPS-A-OUTPUT-001"
internal const val UPS_ALARM_ASSET = "ASSET-UPS-A"
internal const val UPS_ALARM_ACTIVE = "UPS-ALARM-001-ACTIVE"
internal const val UPS_ALARM_CLEARED = "UPS-ALARM-001-CLEARED"

internal data class UpsAlarmResult(val status: Int, val payload: Map<String, Any>)

internal data class UpsAlarm(
    val version: Int,
    val occurredAt: Instant,
    val receivedAt: Instant,
    val raw: String,
) {
    fun event(): RecoveryEvent.Alarm {
        val cleared = version == 2
        return RecoveryEvent.Alarm(
            ReplayEvidence(if (cleared) UPS_ALARM_CLEARED else UPS_ALARM_ACTIVE, EvidenceKind.TELEMETRY, occurredAt,
                UPS_ALARM_SOURCE, if (cleared) "UPS A 출력 상실 경보 해소" else "UPS A 출력 상실 경보", raw),
            cleared,
        )
    }
}

internal class UpsAlarmJournal(private val shared: SharedUpsRevisions) {
    fun alarms(): List<UpsAlarm> = shared.select("""
        SELECT ?version ?occurred ?received ?raw WHERE { GRAPH <$UPS_ALARM_GRAPH> {
          ?record <urn:ups:alarmVersion> ?version ; <urn:ups:occurredAt> ?occurred ;
            <urn:ups:receivedAt> ?received ; <urn:ups:raw> ?raw .
        }} ORDER BY ?version
    """).map { row ->
        UpsAlarm(row.getLiteral("version").int, Instant.parse(row.getLiteral("occurred").string),
            Instant.parse(row.getLiteral("received").string), row.getLiteral("raw").string)
    }

    fun accept(body: String, receivedAt: Instant = Instant.now()): UpsAlarmResult {
        val value = parseObject(body, ALARM_FIELDS)
        require(value.integer("schemaVersion", 1..1) == 1)
        val version = value.integer("recordVersion", 1..2)
        val source = value.string("sourceSystem")
        val record = value.string("sourceRecordId")
        val asset = value.string("externalAssetId")
        val code = value.string("alarmCode")
        val state = value.string("state")
        val time = value.string("occurredAt")
        require(time.endsWith("Z")) { "A UTC occurredAt timestamp is required" }
        val occurred = runCatching { Instant.parse(time) }.getOrElse { throw IllegalArgumentException("Invalid occurredAt") }
        require(state == if (version == 1) "ACTIVE" else "CLEARED") { "State does not match record version" }

        val fingerprint = hashParts(source, record, asset, code, version.toString(), state, occurred.toString())
        if (source != UPS_ALARM_SOURCE || record != UPS_ALARM_RECORD || asset != "UPS-A" || code != "OUTPUT_LOSS") {
            quarantine("unknown-mapping", fingerprint, body)
            return result(422, "unmapped_alarm")
        }

        val receipt = "ups-alarm-$version"
        val subject = "<urn:ups:receipt:$receipt>"
        val insert = ParameterizedSparqlString("""
            INSERT { GRAPH <$UPS_ALARM_GRAPH> {
              $subject <urn:ups:alarmVersion> $version ; <urn:ups:alarmHash> ?fingerprint ;
                <urn:ups:occurredAt> ?occurred ; <urn:ups:receivedAt> ?received ; <urn:ups:raw> ?raw .
            }} WHERE { FILTER NOT EXISTS { GRAPH <$UPS_ALARM_GRAPH> { $subject <urn:ups:alarmHash> ?prior } } }
        """).apply {
            setLiteral("fingerprint", fingerprint)
            setLiteral("occurred", occurred.toString())
            setLiteral("received", receivedAt.toString())
            setLiteral("raw", body)
        }
        fun stored() = shared.select("""
            SELECT ?fingerprint WHERE { GRAPH <$UPS_ALARM_GRAPH> { $subject <urn:ups:alarmHash> ?fingerprint } }
        """).singleOrNull()?.getLiteral("fingerprint")?.string

        val previous = stored()
        if (previous == null) shared.update(insert.toString())
        val committed = previous ?: checkNotNull(stored()) { "External alarm was not stored" }
        if (committed != fingerprint) {
            quarantine("version-conflict", fingerprint, body, version)
            return result(409, "version_conflict")
        }
        return UpsAlarmResult(if (previous == null) 202 else 200,
            mapOf("status" to if (previous == null) "accepted" else "duplicate", "receiptId" to receipt, "incidentId" to "INC-001"))
    }

    fun heartbeat(body: String, receivedAt: Instant = Instant.now()): UpsAlarmResult {
        val value = parseObject(body, setOf("schemaVersion", "sourceSystem", "sourceRecordId", "throughVersion"))
        value.integer("schemaVersion", 1..1)
        require(value.string("sourceSystem") == UPS_ALARM_SOURCE && value.string("sourceRecordId") == UPS_ALARM_RECORD)
        val version = value.integer("throughVersion", 0..2)
        shared.update("""
            DELETE { GRAPH <$UPS_ALARM_GRAPH> { <urn:ups:sender> <urn:ups:heartbeatAt> ?oldTime ; <urn:ups:advertised> ?oldVersion } }
            INSERT { GRAPH <$UPS_ALARM_GRAPH> { <urn:ups:sender> <urn:ups:heartbeatAt> ?latest ; <urn:ups:advertised> ?version } }
            WHERE {
              OPTIONAL { GRAPH <$UPS_ALARM_GRAPH> { <urn:ups:sender> <urn:ups:heartbeatAt> ?oldTime ; <urn:ups:advertised> ?oldVersion } }
              BIND("${receivedAt}"^^<http://www.w3.org/2001/XMLSchema#dateTime> AS ?received)
              BIND(IF(BOUND(?oldTime) && ?oldTime > ?received, ?oldTime, ?received) AS ?latest)
              BIND(IF(BOUND(?oldVersion) && ?oldVersion > $version, ?oldVersion, $version) AS ?version)
            }
        """)
        return result(200, "received")
    }

    fun health(published: Int): Map<String, Any?> {
        val readings = shared.select("""
            SELECT ?kind ?value WHERE {
              VALUES ?kind { <urn:ups:heartbeatAt> <urn:ups:advertised> <urn:ups:alarmVersion> <urn:ups:conflictVersion> }
              GRAPH <$UPS_ALARM_GRAPH> { ?entry ?kind ?value }
            }
        """).groupBy({ it.getResource("kind").uri }, { it.getLiteral("value") })
        val last = readings["urn:ups:heartbeatAt"]?.single()?.lexicalForm?.let(Instant::parse)
        fun highest(kind: String) = readings["urn:ups:$kind"]?.maxOfOrNull { it.int }
        val watermark = maxOf(highest("advertised") ?: 0, highest("alarmVersion") ?: 0)
        val versions = readings["urn:ups:alarmVersion"].orEmpty().map { it.int }.toSet()
        val conflict = highest("conflictVersion")
        val status = when {
            conflict != null && conflict >= published -> "CONFLICT"
            last == null -> "DISCONNECTED"
            Duration.between(last, Instant.now()).seconds >= 15 -> "STALE"
            published < watermark || (1..watermark).any { it !in versions } -> "CATCHING_UP"
            else -> "CURRENT"
        }
        return mapOf("status" to status, "lastSuccessAt" to last?.toString(), "advertisedVersion" to watermark, "publishedVersion" to published)
    }

    private fun quarantine(reason: String, fingerprint: String, body: String, conflict: Int? = null) {
        val subject = "<urn:ups:quarantine:$fingerprint>"
        val conflictTriple = conflict?.let { "$subject <urn:ups:conflictVersion> $it ." }.orEmpty()
        val update = ParameterizedSparqlString("""
            INSERT { GRAPH <$UPS_ALARM_GRAPH> {
              $subject <urn:ups:quarantineReason> ?reason ; <urn:ups:raw> ?raw ; <urn:ups:receivedAt> ?received .
              $conflictTriple
            }} WHERE { FILTER NOT EXISTS { GRAPH <$UPS_ALARM_GRAPH> { $subject <urn:ups:quarantineReason> ?prior } } }
        """).apply {
            setLiteral("reason", reason)
            setLiteral("raw", body)
            setLiteral("received", Instant.now().toString())
        }
        shared.update(update.toString())
    }

    private fun hashParts(vararg values: String) = HexFormat.of().formatHex(
        MessageDigest.getInstance("SHA-256").digest(values.joinToString("\u0000").toByteArray()),
    )

    private fun result(status: Int, code: String) = UpsAlarmResult(status, mapOf("status" to code))

    private fun parseObject(body: String, fields: Set<String>): JsonObject {
        val parsed = try { JsonParser.parseString(body) } catch (_: com.google.gson.JsonParseException) {
            throw IllegalArgumentException("Invalid JSON")
        }
        require(parsed.isJsonObject && parsed.asJsonObject.keySet() == fields) { "Unexpected fields" }
        return parsed.asJsonObject
    }

    private fun JsonObject.string(key: String): String {
        val field = get(key)
        require(field.isJsonPrimitive && field.asJsonPrimitive.isString)
        return field.asString.also { require(it.length in 1..96 && it.none(Char::isISOControl)) }
    }

    private fun JsonObject.integer(key: String, range: IntRange): Int {
        val field = get(key)
        require(field.isJsonPrimitive && field.asJsonPrimitive.isNumber)
        val number = field.asString.toIntOrNull()
        require(number != null && number in range)
        return number
    }

    private companion object {
        val ALARM_FIELDS = setOf("schemaVersion", "sourceSystem", "sourceRecordId", "recordVersion",
            "externalAssetId", "alarmCode", "state", "occurredAt")
    }
}
