package com.dcai.semanticservice.reasoning

import com.google.gson.Gson
import com.dcai.semanticservice.ontology.Dcai
import com.dcai.semanticservice.ontology.Prov
import java.time.Instant
import java.time.temporal.ChronoUnit
import org.apache.jena.rdf.model.Model
import org.apache.jena.rdf.model.Property
import org.apache.jena.rdf.model.Resource
import org.apache.jena.vocabulary.RDF

internal object ReviewPriorityAssessment {
    private val gson = Gson()
    private const val policyId = "REVIEW-PRIORITY"
    private const val policyVersion = "1.1.0"

    private data class Decision(val status: String, val rule: String, val reason: String, val sources: List<Resource>, val missing: String? = null)

    fun publish(canonical: Model, output: Model, activity: Resource, revision: String, publishedAt: Instant) {
        canonical.listSubjectsWithProperty(RDF.type, Dcai.InfrastructureIncident).toList().forEach { incident ->
            val impacts = canonical.listSubjectsWithProperty(Dcai.impactForIncident, incident).toList().sortedBy { it.uri }
            val evidence = (listOf(incident) + impacts).flatMap {
                canonical.listSubjectsWithProperty(Dcai.supportsFact, it).toList()
            }.distinctBy { it.uri }.sortedBy { it.uri }
            val asOf = maxOf(publishedAt, evidence.mapNotNull { canonical.time(it) }.maxOrNull() ?: publishedAt)
            write(output, canonical, activity, incident, revision, asOf, assess(canonical, incident, impacts, evidence, asOf))
        }
    }

    fun deferForStaleSource(output: Model, canonical: Model, incident: Resource, revision: String, asOf: Instant) {
        val finding = output.createResource("urn:dcai:review-priority:${incident.localName}")
        val activity = output.listObjectsOfProperty(finding, Prov.wasGeneratedBy).toList().firstOrNull()?.asResource() ?: return
        output.removeAll(finding, null, null)
        write(output, canonical, activity, incident, revision, asOf,
            Decision("ASSESSMENT_DEFERRED", "SOURCE_STALE", "시설 검증 원천의 최신 상태를 확인할 수 없습니다.", listOf(incident), "최신 시설 검증 기록"))
    }

    private fun assess(model: Model, incident: Resource, impacts: List<Resource>, evidence: List<Resource>, asOf: Instant): Decision {
        val recent = evidence.filter { item -> model.time(item)?.let { !it.isBefore(asOf.minus(24, ChronoUnit.HOURS)) } == true }
        val trusted = recent.filter { model.value(it, Dcai.hasConfidenceState) == "trusted" }
        val validation = trusted.firstOrNull { model.contains(it, RDF.type, Dcai.ValidationEvidence) }
        val impactsWithEvidence = impacts.mapNotNull { impact ->
            trusted.firstOrNull { model.contains(it, Dcai.supportsFact, impact) }?.let { impact to it }
        }
        val outage = impactsWithEvidence.firstOrNull { (impact) ->
            model.value(impact, Dcai.hasMitigationState) in setOf("service-outage", "service-interrupted", "down")
        }
        if (outage != null) return Decision("IMMEDIATE_REVIEW", "SERVICE_INTERRUPTED", "서비스 중단이 기록됐습니다.", listOf(outage.first, outage.second))

        val validationByFact = trusted.filter { model.contains(it, RDF.type, Dcai.ValidationEvidence) }
            .flatMap { record ->
                model.listObjectsOfProperty(record, Dcai.supportsFact).toList()
                    .filter { it.isURIResource }.map { it.asResource() to record }
            }.groupBy({ it.first }, { it.second })
        val contradictoryRecords = validationByFact.values.flatMap { records ->
            val passing = records.filter { model.value(it, Dcai.hasValidationStatus)?.trim()?.lowercase() in setOf("pass", "passed") }
            val failing = records.filter { model.value(it, Dcai.hasValidationStatus)?.trim()?.lowercase() in setOf("fail", "failed") }
            if (passing.isNotEmpty() && failing.isNotEmpty()) passing + failing else emptyList()
        }.distinct()
        if (contradictoryRecords.isNotEmpty()) return Decision("ASSESSMENT_DEFERRED", "VALIDATION_CONFLICT",
            "같은 사실의 검증 기록에 통과와 실패가 함께 남아 있습니다.",
            contradictoryRecords, "충돌을 해소한 검증 결과")

        val conflicts = recent.filter {
            model.value(it, Dcai.hasValidationStatus) in setOf("conflicting-validation", "secondary-validation-conflict", "conflict", "conflicting")
        }
        if (conflicts.isNotEmpty()) return Decision("ASSESSMENT_DEFERRED", "VALIDATION_CONFLICT",
            "검증 결과가 충돌합니다. 현재 적용할 검증 기록을 확인해야 합니다.",
            (conflicts + listOfNotNull(validation)).distinct(), "충돌을 해소한 검증 결과")

        val redundancyLoss = impactsWithEvidence.firstOrNull { (impact) ->
            model.value(impact, Dcai.hasRedundancyState) in setOf("n-1", "n-plus-0", "redundancy-lost", "lost")
        }
        if (redundancyLoss != null) {
            val rackCount = model.value(redundancyLoss.first, Dcai.affectedRackCount)?.toIntOrNull()
            val reason = if (rackCount == null) "설비 이중화 상실이 기록됐습니다."
                else "영향받은 랙 ${rackCount}개의 이중화가 상실됐습니다."
            return Decision("PRIORITY_REVIEW", "REDUNDANCY_LOST", reason,
                listOfNotNull(redundancyLoss.first, redundancyLoss.second, validation))
        }
        val degraded = impactsWithEvidence.firstOrNull { (impact) ->
            model.value(impact, Dcai.hasMitigationState) in setOf("running-degraded", "load-shed-active", "thermal-throttle-active")
        }
        if (degraded != null) return Decision("PRIORITY_REVIEW", "DEGRADED_OPERATION",
            "운영 성능 저하가 기록됐습니다.", listOf(degraded.first, degraded.second))
        val blocker = trusted.firstOrNull {
            model.value(it, Dcai.hasValidationStatus) in setOf("failed", "restore-readiness-blocked") ||
                model.value(it, Dcai.hasWorkOrderStatus) in setOf("blocked", "delayed")
        }
        if (blocker != null) return Decision("PRIORITY_REVIEW", "VERIFIED_BLOCKER",
            "현재 대응이 필요한 복구 차단 기록이 있습니다.", listOf(blocker))
        val scheduled = trusted.firstOrNull {
            model.value(it, Dcai.hasWorkOrderStatus) in setOf("awaiting-signoff", "dispatched", "in-progress")
        }
        if (scheduled != null && impactsWithEvidence.any { (impact) ->
                model.value(impact, Dcai.hasRedundancyState) in setOf("nominal", "n-plus-1")
            }) return Decision("ROUTINE_REVIEW", "PLANNED_FOLLOW_UP", "이중화 상태가 확인됐고 후속 작업이 남았습니다.",
            listOf(scheduled) + impactsWithEvidence.filter { (impact) ->
                model.value(impact, Dcai.hasRedundancyState) in setOf("nominal", "n-plus-1")
            }.flatMap { (impact, support) -> listOf(impact, support) })

        return Decision("ASSESSMENT_DEFERRED", "INPUT_INCOMPLETE", "검토 순서를 정할 최신 운영 근거를 확인해야 합니다.",
            recent.ifEmpty { listOf(incident) }.take(3), "현재 가동·이중화 상태 또는 유효한 작업 기록")
    }

    private fun write(output: Model, canonical: Model, activity: Resource, incident: Resource, revision: String, asOf: Instant, decision: Decision) {
        val finding = output.createResource("urn:dcai:review-priority:${incident.localName}")
        output.add(finding, RDF.type, output.createResource("${Dcai.NAMESPACE}ReviewPriorityAssessment"))
        output.add(finding, Prov.wasDerivedFrom, incident)
        output.add(finding, Prov.wasGeneratedBy, activity)
        output.add(finding, Dcai.hasFindingSummary, decision.reason)
        output.add(finding, output.createProperty("${Dcai.NAMESPACE}hasReviewPriorityStatus"), decision.status)
        decision.sources.forEach { output.add(finding, Prov.wasDerivedFrom, it) }
        val references = decision.sources.map { source ->
            mapOf("id" to (canonical.value(source, Dcai.hasValidationId) ?: canonical.value(source, Dcai.hasWorkOrderId) ?: source.localName),
                "uri" to source.uri)
        }
        val delayHours = canonical.listSubjectsWithProperty(Dcai.eventForIncident, incident).toList()
            .mapNotNull { canonical.value(it, Dcai.hasDelayHours)?.toDoubleOrNull() }.maxOrNull()
        val payload = gson.toJson(mapOf("delayHours" to delayHours, "assessmentId" to finding.uri, "status" to decision.status,
            "ruleId" to decision.rule, "reason" to decision.reason, "policyId" to policyId, "policyVersion" to policyVersion,
            "asOf" to asOf.toString(), "revision" to revision, "evidenceRefs" to references, "missingEvidence" to decision.missing))
        output.add(finding, output.createProperty("${Dcai.NAMESPACE}hasReviewPriorityProjection"), payload)
    }

    private fun Model.value(resource: Resource, property: Property): String? =
        listObjectsOfProperty(resource, property).toList().firstOrNull { it.isLiteral }?.asLiteral()?.string

    private fun Model.time(resource: Resource): Instant? =
        value(resource, Dcai.hasEvidenceTimestamp)?.let { runCatching { Instant.parse(it) }.getOrNull() }
}
