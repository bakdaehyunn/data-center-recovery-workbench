package com.dcai.semanticservice.reasoning

import com.dcai.semanticservice.graph.ControlledIdentifier
import com.dcai.semanticservice.ontology.Dcai
import com.dcai.semanticservice.ontology.Prov
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.temporal.ChronoUnit
import org.apache.jena.rdf.model.Model
import org.apache.jena.rdf.model.ModelFactory
import org.apache.jena.rdf.model.Property
import org.apache.jena.rdf.model.Resource
import org.apache.jena.rdf.model.ResourceFactory
import org.apache.jena.vocabulary.RDF

class ReasoningModelBuilder {
    fun build(input: ReasoningInput): ReasoningOutput {
        val output = ModelFactory.createDefaultModel()
        val activity = ResourceFactory.createResource("urn:dcai:reasoning-activity:${encode(input.runId)}")
        output.add(activity, RDF.type, Dcai.ReasoningActivity)
        output.add(activity, Dcai.hasIdentifier, input.runId)
        output.add(activity, Prov.generatedAtTime, ResourceFactory.createTypedLiteral(input.generatedAt.toString(), org.apache.jena.datatypes.xsd.XSDDatatype.XSDdateTime))

        val dependencyFindings = dependencyExposureFindings(input.canonicalModel, activity, output)
        val blastRadiusFindings = blastRadiusFindings(input.canonicalModel, activity, output)
        val recoveryBlockers = recoveryBlockerFindings(input.canonicalModel, activity, output)
        val restoreReadinessFindings = restoreReadinessFindings(input.canonicalModel, input.generatedAt, activity, output)
        val trustFindings = trustFindings(input.canonicalModel, input.provenanceModel, input.generatedAt, activity, output)
        ReviewPriorityAssessment.publish(input.canonicalModel, output, activity, input.runId, input.generatedAt)
        val findingCount = dependencyFindings + blastRadiusFindings + recoveryBlockers + restoreReadinessFindings + trustFindings

        return ReasoningOutput(
            auditModel = output,
            reasoningModel = ModelFactory.createDefaultModel().add(output),
            findingCount = findingCount,
        )
    }

    private fun dependencyExposureFindings(
        canonical: Model,
        activity: Resource,
        output: Model,
    ): Int {
        var count = 0
        canonical.listSubjectsWithProperty(RDF.type, Dcai.InfrastructureIncident).toList().forEach { incident ->
            canonical.listObjectsOfProperty(incident, Dcai.affectsAsset).toList()
                .filter { it.isResource }
                .map { it.asResource() }
                .forEach { asset ->
                    canonical.listSubjectsWithProperty(Dcai.hasDependentAsset, asset).toList().forEach { edge ->
                        val dependency = canonical.listObjectsOfProperty(edge, Dcai.hasDependencyAsset).toList()
                            .firstOrNull { it.isResource }
                            ?.asResource()
                            ?: return@forEach
                        pathForEdge(canonical, edge)?.let { path ->
                            val finding = ResourceFactory.createResource(
                                "urn:dcai:reasoning:dependency-exposure:${encode(incident.uri)}:${encode(edge.uri)}",
                            )
                            output.add(finding, RDF.type, Dcai.DependencyImpactFinding)
                            output.add(finding, Dcai.hasFindingSummary, "${asset.localNameOrUri()}의 의존 경로 노출 · ${dependency.localNameOrUri()}")
                            output.add(finding, Prov.wasDerivedFrom, incident)
                            output.add(finding, Prov.wasDerivedFrom, path)
                            output.add(finding, Prov.wasGeneratedBy, activity)
                            output.add(activity, Prov.used, incident)
                            output.add(activity, Prov.used, path)
                            output.add(activity, Prov.generated, finding)
                            count += 1
                        }
                    }
                }
        }
        return count
    }

    private fun blastRadiusFindings(
        canonical: Model,
        activity: Resource,
        output: Model,
    ): Int {
        var count = 0
        canonical.listSubjectsWithProperty(RDF.type, Dcai.InfrastructureIncident).toList().forEach { incident ->
            canonical.listObjectsOfProperty(incident, Dcai.affectsAsset).toList()
                .filter { it.isResource }
                .map { it.asResource() }
                .forEach { asset ->
                    canonical.listSubjectsWithProperty(Dcai.hasDependencyAsset, asset).toList().forEach { edge ->
                        val downstream = canonical.listObjectsOfProperty(edge, Dcai.hasDependentAsset).toList()
                            .firstOrNull { it.isResource }
                            ?.asResource()
                            ?: return@forEach
                        pathForEdge(canonical, edge)?.let { path ->
                            val finding = ResourceFactory.createResource(
                                "urn:dcai:reasoning:blast-radius:${encode(incident.uri)}:${encode(edge.uri)}",
                            )
                            output.add(finding, RDF.type, Dcai.BlastRadiusFinding)
                            output.add(finding, Dcai.hasFindingSummary, "${asset.localNameOrUri()}에서 ${downstream.localNameOrUri()}까지 영향 범위")
                            output.add(finding, Prov.wasDerivedFrom, incident)
                            output.add(finding, Prov.wasDerivedFrom, path)
                            output.add(finding, Prov.wasGeneratedBy, activity)
                            output.add(activity, Prov.used, incident)
                            output.add(activity, Prov.used, path)
                            output.add(activity, Prov.generated, finding)
                            count += 1
                        }
                    }
                }
        }
        return count
    }

    private fun recoveryBlockerFindings(
        canonical: Model,
        activity: Resource,
        output: Model,
    ): Int {
        var count = 0
        canonical.listSubjectsWithProperty(RDF.type, Dcai.InfrastructureIncident).toList().forEach { incident ->
            val signals = recoveryBlockerSignals(canonical, incident)
            if (signals.isEmpty()) {
                return@forEach
            }

            val finding = ResourceFactory.createResource(
                "urn:dcai:reasoning:recovery-blocker:${encode(incident.uri)}",
            )
            output.add(finding, RDF.type, Dcai.RecoveryBlocker)
            output.add(finding, Dcai.hasFindingSummary, "${incident.localNameOrUri()} 복구 차단 사유 · ${signals.joinToString(separator = " / ") { it.summary }}")
            output.add(finding, Prov.wasDerivedFrom, incident)
            output.add(finding, Prov.wasGeneratedBy, activity)
            output.add(activity, Prov.used, incident)
            output.add(activity, Prov.generated, finding)
            signals.forEach { signal ->
                output.add(finding, Prov.wasDerivedFrom, signal.source)
                output.add(activity, Prov.used, signal.source)
            }
            count += 1
        }
        return count
    }

    private fun restoreReadinessFindings(
        canonical: Model,
        generatedAt: Instant,
        activity: Resource,
        output: Model,
    ): Int {
        var count = 0
        canonical.listSubjectsWithProperty(RDF.type, Dcai.InfrastructureIncident).toList()
            .sortedBy { it.uri }
            .forEach { incident ->
                val signals = restoreReadinessSignals(canonical, incident, generatedAt)
                val finding = ResourceFactory.createResource(
                    "urn:dcai:reasoning:restore-readiness:${encode(incident.uri)}",
                )
                val summary = if (signals.isEmpty()) {
                    "${incident.localNameOrUri()} 복구 준비 상태 · 복구 검토 가능. 현재 차단 요인, 오래된 근거, 원격 측정 경보, 근거 없는 영향 기록이 확인되지 않았습니다."
                } else {
                    "${incident.localNameOrUri()} 복구 준비 상태 · 복구 차단 / ${signals.joinToString(separator = " / ") { it.summary }}"
                }
                output.add(finding, RDF.type, Dcai.RestoreReadinessFinding)
                output.add(finding, Dcai.hasFindingSummary, summary)
                output.add(finding, Dcai.hasRecoveryReadinessStatus, if (signals.isEmpty()) "READY" else "NOT_READY")
                output.add(finding, Prov.wasDerivedFrom, incident)
                output.add(finding, Prov.wasGeneratedBy, activity)
                output.add(activity, Prov.used, incident)
                output.add(activity, Prov.generated, finding)
                signals.forEach { signal ->
                    output.add(finding, Prov.wasDerivedFrom, signal.source)
                    output.add(activity, Prov.used, signal.source)
                }
                count += 1
            }
        return count
    }

    private fun trustFindings(
        canonical: Model,
        provenance: Model,
        generatedAt: Instant,
        activity: Resource,
        output: Model,
    ): Int {
        var count = 0
        val emitted = mutableSetOf<String>()
        fun emit(issue: TrustIssue) {
            if (!emitted.add(issue.uriSuffix)) {
                return
            }
            val finding = ResourceFactory.createResource("urn:dcai:reasoning:trust:${issue.uriSuffix}")
            output.add(finding, RDF.type, Dcai.TrustFinding)
            output.add(finding, Dcai.hasIdentifier, issue.identifier)
            output.add(finding, Dcai.createdAt, ResourceFactory.createTypedLiteral(generatedAt.toString(), org.apache.jena.datatypes.xsd.XSDDatatype.XSDdateTime))
            output.add(finding, Dcai.hasEvidenceSeverity, issue.severity)
            output.add(finding, Dcai.hasConfidenceState, issue.status)
            output.add(finding, Dcai.hasFindingSummary, issue.summary)
            issue.sources.distinctBy { it.uri }.sortedBy { it.uri }.forEach { source ->
                output.add(finding, Prov.wasDerivedFrom, source)
                output.add(activity, Prov.used, source)
            }
            output.add(finding, Prov.wasGeneratedBy, activity)
            output.add(activity, Prov.generated, finding)
            count += 1
        }

        evidenceRecords(canonical).forEach { evidence ->
            val confidence = canonical.literalValue(evidence, Dcai.hasConfidenceState)
            if (confidence.isLowConfidenceToken()) {
                emit(
                    TrustIssue(
                        uriSuffix = "low-confidence:${encode(evidence.uri)}",
                        identifier = "low-confidence:${evidence.localNameOrUri()}",
                        severity = "warning",
                        status = "low-confidence",
                        summary = "신뢰도가 낮은 근거 ${evidence.localNameOrUri()}의 기록 상태는 ${reasoningValue(confidence)}입니다.",
                        sources = listOf(evidence),
                    ),
                )
            }

            val telemetryStatus = canonical.literalValue(evidence, Dcai.hasTelemetryStatus)
            if (telemetryStatus.isTelemetryGapToken()) {
                emit(
                    TrustIssue(
                        uriSuffix = "telemetry-gap:${encode(evidence.uri)}",
                        identifier = "telemetry-gap:${evidence.localNameOrUri()}",
                        severity = "critical",
                        status = "telemetry-gap",
                        summary = "원격 측정 근거 ${evidence.localNameOrUri()}에 데이터 공백이 기록됐습니다 (상태 · ${reasoningValue(telemetryStatus)}).",
                        sources = listOf(evidence),
                    ),
                )
            }

            val validationStatus = canonical.literalValue(evidence, Dcai.hasValidationStatus)
            if (validationStatus.isConflictingValidationToken()) {
                emit(
                    TrustIssue(
                        uriSuffix = "validation-conflict:${encode(evidence.uri)}",
                        identifier = "validation-conflict:${evidence.localNameOrUri()}",
                        severity = "critical",
                        status = "conflicting-validation",
                        summary = "${evidence.localNameOrUri()} 검증 근거를 검토해야 합니다 (기록 상태 · ${reasoningValue(validationStatus)}).",
                        sources = listOf(evidence),
                    ),
                )
            }

            val timestamp = canonical.instantValue(evidence, Dcai.hasEvidenceTimestamp)
            if (timestamp != null && timestamp.isBefore(generatedAt.minus(24, ChronoUnit.HOURS))) {
                emit(
                    TrustIssue(
                        uriSuffix = "stale-evidence:${encode(evidence.uri)}",
                        identifier = "stale-evidence:${evidence.localNameOrUri()}",
                        severity = "warning",
                        status = "stale-evidence",
                        summary = "근거 ${evidence.localNameOrUri()}의 시각이 추론 기준 ${generatedAt}의 최신성 허용 범위를 벗어났습니다.",
                        sources = listOf(evidence),
                    ),
                )
            }

            canonical.listObjectsOfProperty(evidence, Dcai.supportsFact).toList()
                .filter { it.isResource }
                .map { it.asResource() }
                .filterNot { canonical.contains(it, RDF.type) }
                .forEach { unsupported ->
                    emit(
                        TrustIssue(
                            uriSuffix = "unsupported-target:${encode(evidence.uri)}:${encode(unsupported.uri)}",
                            identifier = "unsupported-target:${evidence.localNameOrUri()}",
                            severity = "critical",
                            status = "source-quality",
                            summary = "근거 ${evidence.localNameOrUri()}가 참조하는 대상 ${unsupported.localNameOrUri()}이 표준 그래프에 없습니다.",
                            sources = listOf(evidence, unsupported),
                        ),
                    )
                }
        }

        canonical.listSubjectsWithProperty(RDF.type, Dcai.ImpactObservation).toList()
            .sortedBy { it.uri }
            .forEach { impact ->
                val supportingEvidence = canonical.listSubjectsWithProperty(Dcai.supportsFact, impact).toList()
                if (supportingEvidence.isEmpty()) {
                    emit(
                        TrustIssue(
                            uriSuffix = "unsupported-impact:${encode(impact.uri)}",
                            identifier = "unsupported-impact:${impact.localNameOrUri()}",
                            severity = "critical",
                            status = "unsupported-impact",
                            summary = "영향 기록 ${impact.localNameOrUri()}에 원격 측정, 검증 또는 작업지시 근거가 연결되지 않았습니다.",
                            sources = listOf(impact),
                        ),
                    )
                }
            }

        validationEvidenceBySupportedFact(canonical).forEach { (fact, evidence) ->
            val statuses = evidence.mapNotNull { canonical.literalValue(it, Dcai.hasValidationStatus) }
            if (statuses.any { it.isPassingValidationToken() } && statuses.any { it.isFailingValidationToken() }) {
                emit(
                    TrustIssue(
                        uriSuffix = "validation-status-conflict:${encode(fact.uri)}",
                        identifier = "validation-status-conflict:${fact.localNameOrUri()}",
                        severity = "critical",
                        status = "conflicting-validation",
                        summary = "${fact.localNameOrUri()}의 검증 근거에 통과와 실패가 함께 기록됐습니다 (${statuses.sorted().joinToString { reasoningValue(it) }}).",
                        sources = listOf(fact) + evidence,
                    ),
                )
            }
        }

        canonical.listSubjectsWithProperty(Prov.wasDerivedFrom).toList()
            .filter { it.isURIResource }
            .sortedBy { it.uri }
            .forEach { resource ->
                canonical.listObjectsOfProperty(resource, Prov.wasDerivedFrom).toList()
                    .filter { it.isResource }
                    .map { it.asResource() }
                    .filter { sourceRecord ->
                        !provenance.contains(sourceRecord, Dcai.hasSourcePayloadHash) &&
                            sourceRecord.uri.startsWith("urn:dcai:source-record:")
                    }
                    .forEach { sourceRecord ->
                        emit(
                            TrustIssue(
                                uriSuffix = "missing-source-hash:${encode(resource.uri)}:${encode(sourceRecord.uri)}",
                                identifier = "missing-source-hash:${resource.localNameOrUri()}",
                                severity = "warning",
                                status = "source-quality",
                                summary = "표준 기록 ${resource.localNameOrUri()}의 출처 ${sourceRecord.localNameOrUri()}에 원문 해시가 없습니다.",
                                sources = listOf(resource, sourceRecord),
                            ),
                        )
                    }
            }

        return count
    }

    private fun restoreReadinessSignals(canonical: Model, incident: Resource, generatedAt: Instant): List<ReasoningSignal> {
        val signals = mutableListOf<ReasoningSignal>()
        signals += recoveryBlockerSignals(canonical, incident)
            .map { ReasoningSignal(it.source, "${it.summary}") }

        val impacts = canonical.listSubjectsWithProperty(Dcai.impactForIncident, incident).toList()
            .sortedBy { it.uri }
        if (impacts.isEmpty()) {
            signals += ReasoningSignal(incident, "영향 관측 미기록")
        }

        impacts.forEach { impact ->
            val mitigationState = canonical.literalValue(impact, Dcai.hasMitigationState)
            if (mitigationState.isMitigationNotReadyToken()) {
                signals += ReasoningSignal(impact, "완화 조치 상태 · ${reasoningValue(mitigationState)}")
            }
            val redundancyState = canonical.literalValue(impact, Dcai.hasRedundancyState)
            if (redundancyState.isRedundancyNotReadyToken()) {
                signals += ReasoningSignal(impact, "이중화 상태 · ${reasoningValue(redundancyState)}")
            }
            val vendorState = canonical.literalValue(impact, Dcai.hasVendorState)
            if (vendorState.isVendorNotReadyToken()) {
                signals += ReasoningSignal(impact, "공급업체 상태 · ${reasoningValue(vendorState)}")
            }
        }

        val evidence = (canonical.listSubjectsWithProperty(Dcai.supportsFact, incident).toList() +
            impacts.flatMap { impact -> canonical.listSubjectsWithProperty(Dcai.supportsFact, impact).toList() })
            .distinctBy { it.uri }
            .sortedBy { it.uri }
        if (evidence.none { canonical.contains(it, RDF.type, Dcai.ValidationEvidence) }) {
            signals += ReasoningSignal(incident, "검증 근거 누락")
        }
        if (evidence.none { canonical.contains(it, RDF.type, Dcai.WorkOrderEvidence) }) {
            signals += ReasoningSignal(incident, "작업지시 근거 누락")
        }

        evidence.forEach { item ->
            val confidence = canonical.literalValue(item, Dcai.hasConfidenceState)
            if (confidence.isLowConfidenceToken()) {
                signals += ReasoningSignal(item, "근거 신뢰도 · ${reasoningValue(confidence)}")
            }
            val telemetryStatus = canonical.literalValue(item, Dcai.hasTelemetryStatus)
            if (telemetryStatus.isTelemetryNotReadyToken()) {
                signals += ReasoningSignal(item, "원격 측정 상태 · ${reasoningValue(telemetryStatus)}")
            }
            val validationStatus = canonical.literalValue(item, Dcai.hasValidationStatus)
            if (validationStatus.isValidationNotReadyToken()) {
                signals += ReasoningSignal(item, "검증 상태 · ${reasoningValue(validationStatus)}")
            }
            val workOrderStatus = canonical.literalValue(item, Dcai.hasWorkOrderStatus)
            if (workOrderStatus.isWorkOrderNotReadyToken()) {
                signals += ReasoningSignal(item, "작업지시 상태 · ${reasoningValue(workOrderStatus)}")
            }
            val timestamp = canonical.instantValue(item, Dcai.hasEvidenceTimestamp)
            if (timestamp != null && timestamp.isBefore(generatedAt.minus(24, ChronoUnit.HOURS))) {
                signals += ReasoningSignal(item, "최신성 기준을 넘긴 근거 시각 · $timestamp")
            }
        }

        val affectedAssets = canonical.listObjectsOfProperty(incident, Dcai.affectsAsset).toList()
            .filter { it.isResource }
            .map { it.asResource() }
        affectedAssets.forEach { asset ->
            canonical.listSubjectsWithProperty(Dcai.hasDependencyAsset, asset).toList()
                .sortedBy { it.uri }
                .forEach { edge ->
                    signals += ReasoningSignal(edge, "하위 의존 경로에 영향 위험이 남아 있습니다 (${edge.localNameOrUri()})")
                }
        }

        return signals.distinctBy { "${it.source.uri}|${it.summary}" }.sortedWith(compareBy({ it.source.uri }, { it.summary }))
    }

    private fun recoveryBlockerSignals(canonical: Model, incident: Resource): List<RecoveryBlockerSignal> {
        val signals = mutableListOf<RecoveryBlockerSignal>()

        canonical.listSubjectsWithProperty(Dcai.eventForIncident, incident).toList().sortedBy { it.uri }.forEach { event ->
            val status = canonical.literalValue(event, Dcai.hasEventStatus)
            if (status.isBlockerToken()) {
                signals += RecoveryBlockerSignal(event, "작업 흐름 상태 · ${reasoningValue(status)}")
            }
        }

        canonical.listSubjectsWithProperty(Dcai.supportsFact, incident).toList().sortedBy { it.uri }.forEach { evidence ->
            val workOrderStatus = canonical.literalValue(evidence, Dcai.hasWorkOrderStatus)
            if (workOrderStatus.isBlockerToken()) {
                signals += RecoveryBlockerSignal(evidence, "작업지시 상태 · ${reasoningValue(workOrderStatus)}")
            }
            val validationStatus = canonical.literalValue(evidence, Dcai.hasValidationStatus)
            if (validationStatus.isBlockerToken()) {
                signals += RecoveryBlockerSignal(evidence, "검증 상태 · ${reasoningValue(validationStatus)}")
            }
            val telemetryStatus = canonical.literalValue(evidence, Dcai.hasTelemetryStatus)
            if (telemetryStatus.isBlockerToken()) {
                signals += RecoveryBlockerSignal(evidence, "원격 측정 상태 · ${reasoningValue(telemetryStatus)}")
            }
        }

        return signals
    }

    private fun pathForEdge(canonical: Model, edge: Resource): Resource? {
        return canonical.listSubjectsWithProperty(Dcai.hasPathStep, edge).toList().firstOrNull()
    }

    private fun evidenceRecords(canonical: Model): List<Resource> {
        return listOf(Dcai.TelemetryEvidence, Dcai.ValidationEvidence, Dcai.WorkOrderEvidence)
            .flatMap { type -> canonical.listSubjectsWithProperty(RDF.type, type).toList() }
            .distinctBy { it.uri }
            .sortedBy { it.uri }
    }

    private fun validationEvidenceBySupportedFact(canonical: Model): Map<Resource, List<Resource>> {
        return canonical.listSubjectsWithProperty(RDF.type, Dcai.ValidationEvidence).toList()
            .flatMap { evidence ->
                canonical.listObjectsOfProperty(evidence, Dcai.supportsFact).toList()
                    .filter { it.isResource }
                    .map { it.asResource() to evidence }
            }
            .groupBy(keySelector = { it.first }, valueTransform = { it.second })
    }

    private data class RecoveryBlockerSignal(
        val source: Resource,
        val summary: String,
    )

    private data class ReasoningSignal(
        val source: Resource,
        val summary: String,
    )

    private data class TrustIssue(
        val uriSuffix: String,
        val identifier: String,
        val severity: String,
        val status: String,
        val summary: String,
        val sources: List<Resource>,
    )

    private fun Resource.localNameOrUri(): String = localName ?: uri

    private fun Model.literalValue(subject: Resource, property: Property): String? {
        return listObjectsOfProperty(subject, property).toList()
            .firstOrNull { it.isLiteral }
            ?.asLiteral()
            ?.string
    }

    private fun Model.instantValue(subject: Resource, property: Property): Instant? {
        return listObjectsOfProperty(subject, property).toList()
            .firstOrNull { it.isLiteral }
            ?.asLiteral()
            ?.string
            ?.let { runCatching { Instant.parse(it) }.getOrNull() }
    }

    private fun Model.contains(subject: Resource, property: Property): Boolean {
        return contains(subject, property, null as org.apache.jena.rdf.model.RDFNode?)
    }

    private fun String?.isBlockerToken(): Boolean {
        if (this.isNullOrBlank()) {
            return false
        }
        val normalized = trim().lowercase()
        return listOf("blocked", "delayed", "awaiting", "missing", "conflict", "manual-review", "review_required")
            .any { it in normalized }
    }

    private fun String?.isLowConfidenceToken(): Boolean = containsAny(
        "low",
        "untrusted",
        "unknown",
        "manual-review",
        "review-required",
        "review_required",
        "conflict",
    )

    private fun String?.isTelemetryGapToken(): Boolean = containsAny(
        "missing",
        "stale",
        "gap",
        "offline",
        "unavailable",
        "lost",
    )

    private fun String?.isTelemetryNotReadyToken(): Boolean = containsAny(
        "alert",
        "alarm",
        "missing",
        "stale",
        "gap",
        "offline",
        "unavailable",
        "lost",
        "degraded",
    )

    private fun String?.isValidationNotReadyToken(): Boolean = containsAny(
        "failed",
        "fail",
        "conflict",
        "pending",
        "missing",
        "manual-review",
        "review-required",
        "review_required",
        "rejected",
    )

    private fun String?.isWorkOrderNotReadyToken(): Boolean = containsAny(
        "blocked",
        "delayed",
        "awaiting",
        "pending",
        "open",
        "in-progress",
        "missing",
        "hold",
        "failed",
    )

    private fun String?.isMitigationNotReadyToken(): Boolean = containsAny(
        "degraded",
        "pending",
        "failed",
        "missing",
        "not-started",
        "unmitigated",
        "partial",
    )

    private fun String?.isRedundancyNotReadyToken(): Boolean = containsAny(
        "lost",
        "degraded",
        "n-1",
        "single",
        "none",
        "at-risk",
    )

    private fun String?.isVendorNotReadyToken(): Boolean = containsAny(
        "missed",
        "delayed",
        "blocked",
        "awaiting",
        "pending",
    )

    private fun String?.isConflictingValidationToken(): Boolean = containsAny(
        "conflict",
        "mismatch",
        "failed",
        "fail",
        "manual-review",
        "review-required",
        "rejected",
    )

    private fun String?.isPassingValidationToken(): Boolean = containsAny(
        "passed",
        "pass",
        "validated",
        "complete",
        "accepted",
        "ok",
    )

    private fun String?.isFailingValidationToken(): Boolean = containsAny(
        "failed",
        "fail",
        "conflict",
        "mismatch",
        "rejected",
    )

    private fun String?.containsAny(vararg tokens: String): Boolean {
        if (this.isNullOrBlank()) {
            return false
        }
        val normalized = trim().lowercase().replace('_', '-')
        return tokens.any { it in normalized }
    }

    private companion object {
        private fun encode(value: String): String {
            require(value.isNotBlank()) { "reasoning identifier must not be blank" }
            return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20")
        }
    }
}

data class ReasoningInput(
    val runId: String,
    val generatedAt: Instant,
    val canonicalModel: Model,
    val provenanceModel: Model = ModelFactory.createDefaultModel(),
) {
    init {
        ControlledIdentifier.requireRelease(runId, "runId")
        require(!canonicalModel.isEmpty) { "canonicalModel must not be empty" }
    }
}

data class ReasoningOutput(
    val auditModel: Model,
    val reasoningModel: Model,
    val findingCount: Int,
)

private fun reasoningValue(code: String?): String {
    val key = code?.trim()?.uppercase(java.util.Locale.ROOT)?.replace(Regex("[-_]+"), " ")
    return reasoningValues[key] ?: if (code == null) "미확인" else "코드 $code"
}

private val reasoningValues = mapOf(
    "BLOCKED" to "차단",
    "FAILED" to "실패",
    "PASSED" to "통과",
    "MISSING FINAL VALIDATION" to "최종 검증 누락",
    "AWAITING SIGNOFF" to "서명 대기",
    "RESTORE READINESS BLOCKED" to "복구 준비 차단",
    "OPEN" to "진행 중",
    "ALERTING" to "경보 발생",
    "REVIEW REQUIRED" to "검토 필요",
    "LOW CONFIDENCE" to "신뢰도 낮음",
    "RUNNING DEGRADED" to "성능 저하 상태로 가동",
    "REDUNDANCY LOST" to "이중화 상실",
    "N 1" to "N-1",
    "ETA MISSED" to "도착 예정 시각 초과",
    "AWAITING ASSIGNMENT" to "담당자 배정 대기",
    "AWAITING TEMPERATURE STABILIZATION" to "온도 안정화 대기",
    "AWAITING TRANSFER TEST" to "전원 전환 시험 대기",
    "REPAIR WINDOW DELAYED" to "수리 일정 지연",
    "SECONDARY VALIDATION CONFLICT" to "추가 검증 결과 충돌",
    "PRIMARY VALIDATION PASS" to "최초 검증 통과",
    "CONFLICT REVIEW" to "충돌 검토",
    "REPEAT FAILURE OBSERVED" to "반복 장애 관측",
    "BLAST RADIUS REVIEW REQUIRED" to "영향 범위 검토 필요",
    "TELEMETRY REPLAY PENDING" to "원격 측정 재생 대기",
    "GAP" to "데이터 공백",
    "DELAYED" to "지연",
    "MANUAL REVIEW" to "수동 검토",
    "PENDING VERIFICATION" to "확인 대기",
    "DISPATCH PENDING" to "출동 대기",
)
