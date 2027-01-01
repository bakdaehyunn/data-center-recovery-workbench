package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.graph.ManagedGraphWriteCoordinator
import com.dcai.semanticservice.graph.NamedGraphStore
import com.dcai.semanticservice.ingestion.EvidenceClass
import com.dcai.semanticservice.ingestion.EvidenceSourceRecord
import com.dcai.semanticservice.ingestion.SourceExtractBatch
import com.dcai.semanticservice.ingestion.SourceExtractRdfMapper
import com.dcai.semanticservice.promotion.ProductionGraphUris
import com.dcai.semanticservice.promotion.ProductionGraphValidationGate
import com.dcai.semanticservice.query.FusekiQueryTransport
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.reasoning.ReasoningInput
import com.dcai.semanticservice.reasoning.ReviewPriorityAssessment
import com.dcai.semanticservice.reasoning.ReasoningModelBuilder
import com.dcai.semanticservice.reasoning.ReasoningOutputGraphUris
import com.dcai.semanticservice.reasoning.ReasoningValidationGate
import com.dcai.semanticservice.replay.RecoveryEvent
import com.dcai.semanticservice.replay.RecoveryReview
import com.dcai.semanticservice.replay.ReviewStatus
import com.dcai.semanticservice.ontology.Dcai
import com.dcai.semanticservice.ontology.Prov
import org.apache.jena.vocabulary.RDF
import org.apache.jena.riot.ResultSetMgr
import org.apache.jena.riot.resultset.ResultSetLang
import java.nio.file.Path
import java.security.MessageDigest
import java.time.Instant
import java.util.HexFormat
import java.util.concurrent.TimeUnit

internal class UpsSimulationGraph(
    repoRoot: Path,
    private val base: SourceExtractBatch,
    private val store: NamedGraphStore,
    config: FusekiReadOnlyConfig,
    private val backgroundCases: Int = 0,
) {
    private val graphWriter = ManagedGraphWriteCoordinator(store)
    private val mapper = SourceExtractRdfMapper()
    private val sourceGate = ProductionGraphValidationGate(repoRoot)
    private val reasoningBuilder = ReasoningModelBuilder()
    private val reasoningGate = ReasoningValidationGate(repoRoot)
    private val transport = FusekiQueryTransport(config)

    fun verifyDataset(resuming: Boolean) {
        val sourceGraphs = ProductionGraphUris.forRelease(RELEASE)
        val reasoningGraphs = ReasoningOutputGraphUris.forRun(RELEASE)
        val ownGraphs = listOf(sourceGraphs.sourceGraphUri, sourceGraphs.canonicalGraphUri, sourceGraphs.provenanceGraphUri,
            reasoningGraphs.auditGraphUri, reasoningGraphs.reasoningGraphUri)
        val graphs = ownGraphs.joinToString(", ") { "<$it>" }
        val filter = if (resuming) "FILTER (?g NOT IN ($graphs))" else ""
        val result = transport.read("ASK { { ?s ?p ?o } UNION { GRAPH ?g { ?s ?p ?o } $filter } }", TimeUnit.SECONDS.toNanos(5))
        require(!ResultSetMgr.readBoolean(result.inputStream(), ResultSetLang.RS_JSON)) {
            "UPS simulation requires an empty dataset on first run and only its own graphs on resume"
        }
    }

    fun publish(deliveries: List<UpsDelivery>, received: Instant, review: RecoveryReview, stale: Boolean, revision: String? = null) {
        val release = revision ?: RELEASE
        val sourceGraphs = ProductionGraphUris.forRelease(release)
        val reasoningGraphs = ReasoningOutputGraphUris.forRun(release)
        val events = deliveries.map { it.event }
        val evidence = deliveries.filterNot { it.event is RecoveryEvent.Opened }.map { it.toSourceRecord() }
        val operationallyClear = review.gates.filter { it.key in setOf("alarm", "operations") }
            .all { it.state == com.dcai.semanticservice.replay.GateStatus.SATISFIED }
        val workflowObserved = events.any { it is RecoveryEvent.Validation }
        val background = (1..backgroundCases).map { "CACHE-%03d".format(java.util.Locale.ROOT, it) }
        val backgroundAssets = base.assets.map { it.assetId }
        val batch = base.copy(
            batchId = release,
            importedAt = received,
            incidents = base.incidents + background.mapIndexed { index, id ->
                base.incidents.single().copy(recordId = "SRC-INC-$id", payloadHash = "sha256:incident-$id",
                    incidentId = "INC-$id", assetId = backgroundAssets[index % backgroundAssets.size])
            },
            evidence = evidence + background.map { id ->
                EvidenceSourceRecord(
                    recordId = "SRC-VAL-$id", payloadHash = "sha256:validation-$id",
                    evidenceId = "VAL-$id", evidenceClass = EvidenceClass.VALIDATION,
                    supportsId = "INC-$id", confidenceState = "trusted", timestamp = received,
                    validationId = "VAL-$id", validationStatus = "failed",
                )
            },
            workflowEvents = base.workflowEvents.map { record ->
                if (workflowObserved) record else record.copy(durationHours = null, delayHours = null)
            },
            impacts = base.impacts.map { it.copy(
                redundancyState = if (operationallyClear) "nominal" else it.redundancyState,
                mitigationState = if (operationallyClear) "mitigated" else it.mitigationState,
                vendorState = null,
            ) },
        )
        val mapping = mapper.map(batch)
        val checked = sourceGate.validate(mapping.combinedValidationModel())
        check(checked.conforms) { checked.errors.joinToString("; ") }

        // Generic reasoning sees current evidence. The canonical graph retains the original records for inspection.
        val currentIds = supersededEvidence(events)
        val current = org.apache.jena.rdf.model.ModelFactory.createDefaultModel().add(mapping.canonicalModel)
        currentIds.forEach { id ->
            current.removeAll(current.createResource("urn:dcai:evidence:$id"), null, null)
        }
        val reasoning = reasoningBuilder.build(ReasoningInput(release, received, current, mapping.provenanceModel))
        // Expose the same decision to the existing queue/detail query contracts.
        val status = when {
            stale -> "최신 검증 원천 상태를 확인할 수 없어 판단을 유보합니다"
            review.approvalId != null -> "복구 검토 가능 · 최종 승인 ${review.approvalId} 기록 확인"
            review.status == ReviewStatus.READY_FOR_REVIEW -> "복구 검토 가능 · 최종 승인 대기"
            review.status == ReviewStatus.BLOCKED -> "복구 차단 · 필수 근거가 대기 중이거나 검증이 실패했습니다"
            else -> "필수 복구 근거 확인 대기"
        }
        val readinessStatus = when {
            stale -> "UNKNOWN"
            review.status == ReviewStatus.READY_FOR_REVIEW -> "READY"
            review.status == ReviewStatus.BLOCKED -> "NOT_READY"
            else -> "UNKNOWN"
        }
        listOf(reasoning.auditModel, reasoning.reasoningModel).distinct().forEach { model ->
            val upsIncident = model.createResource("urn:dcai:incident:INC-001")
            if (stale) ReviewPriorityAssessment.deferForStaleSource(model, current, upsIncident, release, received)
            model.listSubjectsWithProperty(RDF.type, Dcai.RestoreReadinessFinding).toList()
                .filter { model.contains(it, Prov.wasDerivedFrom, upsIncident) }.forEach { finding ->
                model.removeAll(finding, Dcai.hasFindingSummary, null)
                model.removeAll(finding, Dcai.hasRecoveryReadinessStatus, null)
                model.add(finding, Dcai.hasRecoveryReadinessStatus, readinessStatus)
                model.add(finding, Dcai.hasFindingSummary, "INC-001 복구 준비 상태 · $status")
            }
        }
        val reasoningChecked = reasoningGate.validate(reasoning.auditModel)
        check(reasoningChecked.conforms) { reasoningChecked.errors.joinToString("; ") }
        val graphs = sourceGraphs.models(mapping) + reasoningGraphs.models(reasoning)
        if (revision == null) {
            val published = graphWriter.replaceAll(graphs, graphWriter.snapshot(graphs.keys), "UPS publish failed", "UPS rollback failed")
            check(published.succeeded) { published.errors.joinToString("; ") }
        } else {
            graphs.forEach { (uri, model) -> store.replaceNamedGraph(uri, model) }
            graphs.forEach { (uri, model) ->
                val staged = store.readNamedGraph(uri)
                check(staged.exists && staged.model.isIsomorphicWith(model)) { "Staged graph verification failed for $uri" }
            }
        }
    }

    private fun supersededEvidence(events: List<RecoveryEvent>): List<String> = buildList {
        addAll(events.filterIsInstance<RecoveryEvent.Validation>().mapNotNull { it.replaces })
        if (events.any { it is RecoveryEvent.Signoff }) add("WO-001")
        if (events.any { it.evidence.id == "EVIDENCE-001-CLEAR" }) add("EVIDENCE-001")
        if (events.any { it.evidence.id == UPS_ALARM_CLEARED }) add(UPS_ALARM_ACTIVE)
    }

    private fun UpsDelivery.toSourceRecord(): EvidenceSourceRecord {
        val item = event.evidence
        val template = base.evidence.find { it.evidenceId == recordId }
        val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(event.toString().toByteArray(Charsets.UTF_8)))
        val record = (template ?: EvidenceSourceRecord(
            recordId = "SRC-$recordId",
            payloadHash = hash,
            evidenceId = recordId,
            evidenceClass = EvidenceClass.RECORD,
            supportsId = "INC-001",
            confidenceState = "trusted",
            timestamp = item.at,
        )).copy(payloadHash = "sha256:$hash", timestamp = item.at, sourceSystemId = source)
        return when (val receivedEvent = event) {
            is RecoveryEvent.Validation -> record.copy(evidenceClass = EvidenceClass.VALIDATION, validationId = recordId,
                validationStatus = if (receivedEvent.passed) "passed" else "failed")
            is RecoveryEvent.Signoff -> record.copy(evidenceClass = EvidenceClass.WORK_ORDER, workOrderId = recordId,
                workOrderStatus = "completed", assignedTeam = "Site Reliability")
            is RecoveryEvent.OperationsCheck -> record.copy(evidenceClass = EvidenceClass.TELEMETRY,
                supportsId = base.impacts.single().impactId,
                telemetryStatus = if (receivedEvent.openConditions.isEmpty()) "normal" else "alerting")
            is RecoveryEvent.Alarm -> record.copy(evidenceClass = EvidenceClass.TELEMETRY,
                supportsId = base.impacts.single().impactId,
                telemetryStatus = if (receivedEvent.cleared) "normal" else "alerting")
            else -> record
        }
    }

    private companion object {
        const val RELEASE = "ups-ingest-simulation"
    }
}
