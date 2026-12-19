package com.dcai.semanticservice.replay

import java.time.Instant

internal enum class EvidenceKind { INCIDENT, VALIDATION, SIGNOFF, TELEMETRY, POLICY, APPROVAL }
internal enum class ReviewStatus { BLOCKED, NEEDS_REVIEW, READY_FOR_REVIEW }
internal enum class GateStatus { BLOCKED, MISSING, SATISFIED }

internal data class ReplayEvidence(
    val id: String,
    val kind: EvidenceKind,
    val at: Instant,
    val actor: String,
    val title: String,
    val original: String,
) {
    fun payload() = mapOf("id" to id, "kind" to kind.name, "at" to at.toString(), "actor" to actor, "title" to title, "original" to original)
}

internal sealed interface RecoveryEvent {
    val evidence: ReplayEvidence
    data class Opened(override val evidence: ReplayEvidence) : RecoveryEvent
    data class WorkOrderOpened(override val evidence: ReplayEvidence) : RecoveryEvent
    data class Validation(override val evidence: ReplayEvidence, val passed: Boolean, val replaces: String? = null) : RecoveryEvent
    data class Signoff(override val evidence: ReplayEvidence, val validationId: String) : RecoveryEvent
    data class OperationsCheck(override val evidence: ReplayEvidence, val openConditions: List<String>) : RecoveryEvent
    data class Approval(override val evidence: ReplayEvidence, val validationId: String, val signoffId: String, val operationsCheckId: String) : RecoveryEvent
}

internal data class ReviewGate(val key: String, val state: GateStatus, val owner: String, val evidenceId: String? = null, val openConditions: List<String> = emptyList()) {
    fun payload() = mapOf("key" to key, "state" to state.name, "owner" to owner, "evidenceId" to evidenceId, "openConditions" to openConditions)
}

internal data class RecoveryReview(val status: ReviewStatus, val gates: List<ReviewGate>, val approvalId: String?)

internal fun evaluateRecoveryReview(events: List<RecoveryEvent>): RecoveryReview {
    val validations = events.filterIsInstance<RecoveryEvent.Validation>()
    val superseded = validations.mapNotNull { it.replaces }.toSet()
    val currentValidation = validations.filterNot { it.evidence.id in superseded }.singleOrNull()
    val signoff = events.filterIsInstance<RecoveryEvent.Signoff>().lastOrNull {
        currentValidation?.passed == true && it.validationId == currentValidation.evidence.id &&
            !it.evidence.at.isBefore(currentValidation.evidence.at)
    }
    val operations = events.filterIsInstance<RecoveryEvent.OperationsCheck>().lastOrNull()
    val gates = listOf(
        ReviewGate("validation", when (currentValidation?.passed) {
            true -> GateStatus.SATISFIED
            false -> GateStatus.BLOCKED
            null -> GateStatus.MISSING
        }, currentValidation?.evidence?.actor ?: "Validation owner not recorded", currentValidation?.evidence?.id),
        ReviewGate("signoff", if (signoff == null) GateStatus.MISSING else GateStatus.SATISFIED, "Site Reliability",
            signoff?.evidence?.id ?: events.filterIsInstance<RecoveryEvent.WorkOrderOpened>().lastOrNull()?.evidence?.id),
        ReviewGate("operations", when {
            operations == null -> GateStatus.MISSING
            operations.openConditions.isNotEmpty() -> GateStatus.BLOCKED
            else -> GateStatus.SATISFIED
        }, "Data Center Operations", operations?.evidence?.id, operations?.openConditions.orEmpty()),
    )
    val status = when {
        gates.any { it.state == GateStatus.BLOCKED } -> ReviewStatus.BLOCKED
        gates.any { it.state == GateStatus.MISSING } -> ReviewStatus.NEEDS_REVIEW
        else -> ReviewStatus.READY_FOR_REVIEW
    }
    val approval = if (status == ReviewStatus.READY_FOR_REVIEW && currentValidation != null && signoff != null && operations != null) {
        events.filterIsInstance<RecoveryEvent.Approval>().lastOrNull {
            it.validationId == currentValidation.evidence.id && it.signoffId == signoff.evidence.id &&
                it.operationsCheckId == operations.evidence.id &&
                !it.evidence.at.isBefore(maxOf(currentValidation.evidence.at, signoff.evidence.at, operations.evidence.at))
        }
    } else null
    return RecoveryReview(status, gates, approval?.evidence?.id)
}

internal object RecoveryReviewReplay {
    private fun record(id: String, kind: EvidenceKind, time: String, actor: String, title: String, original: String) =
        ReplayEvidence(id, kind, Instant.parse(time), actor, title, original)

    private val policy = record("RB-VALIDATION-001@1.0.0#3", EvidenceKind.POLICY, "2026-06-08T22:00:00Z", "Data Center Operations",
        "Recovery review and approval policy", "Verify a valid passing revalidation, work-order signoff for that result, and clearance of operational blockers. Check final recovery approval separately.")
    private val incident = RecoveryEvent.Opened(record("INC-001", EvidenceKind.INCIDENT, "2026-06-08T22:00:00Z", "Data Center Operations",
        "INC-001 · Validation", "EVT-001 entered Validation. This replay uses synthetic incident records."))
    private val initial = RecoveryEvent.Validation(record("VAL-001", EvidenceKind.VALIDATION, "2026-06-09T00:00:00Z", "Validation owner not recorded",
        "Initial validation failed", "Validation was held because the independent telemetry export was missing. The export arrived at 00:00 UTC and revalidation was queued."), false)
    private val workOrder = RecoveryEvent.WorkOrderOpened(record("WO-001", EvidenceKind.SIGNOFF, "2026-06-09T00:00:00Z", "Site Reliability",
        "Work order awaiting signoff", "WO-001 is assigned to Site Reliability. Record signoff after reviewing the revalidation result."))
    private val alarm = RecoveryEvent.OperationsCheck(record("EVIDENCE-001", EvidenceKind.TELEMETRY, "2026-06-09T00:00:00Z", "Data Center Operations",
        "Open operational blockers", "Telemetry is alerting and redundancy is N-1. The system is running degraded, the vendor ETA has been missed, and downstream GPU dependency exposure remains."),
        listOf("Telemetry alert active", "Redundancy degraded", "Running degraded", "Vendor ETA missed", "Downstream dependency exposure"))
    private val rerun = RecoveryEvent.Validation(record("VAL-001-RERUN", EvidenceKind.VALIDATION, "2026-06-09T00:20:00Z", "Yeonsu Kim, validation owner (synthetic)",
        "Independent telemetry revalidation passed", "Revalidated the same scope for INC-001. The independent telemetry export passed verification. This result supersedes VAL-001."), true, "VAL-001")
    private val signoff = RecoveryEvent.Signoff(record("WO-001-SIGNOFF", EvidenceKind.SIGNOFF, "2026-06-09T00:30:00Z", "Jihoon Lee, Site Reliability (synthetic)",
        "Work order WO-001 signed off", "Reviewed the passing VAL-001-RERUN result and signed off WO-001. This signoff applies to that revalidation result."), "VAL-001-RERUN")
    private val clear = RecoveryEvent.OperationsCheck(record("EVIDENCE-001-CLEAR", EvidenceKind.TELEMETRY, "2026-06-09T00:45:00Z", "Data Center Operations",
        "Operational blockers cleared", "Verified normal telemetry, restored redundancy, ended degraded operation, and cleared vendor follow-up and downstream path exposure."), emptyList())
    private val approval = RecoveryEvent.Approval(record("APPROVAL-001", EvidenceKind.APPROVAL, "2026-06-09T00:55:00Z", "Seoyeon Park, recovery approver (synthetic)",
        "Final recovery approval", "Approved recovery for the INC-001 scope based on VAL-001-RERUN, WO-001-SIGNOFF and EVIDENCE-001-CLEAR."), "VAL-001-RERUN", "WO-001-SIGNOFF", "EVIDENCE-001-CLEAR")

    private val baseline = listOf(incident, initial, workOrder, alarm)
    private val steps = listOf(
        Triple("Incident review", "INC-001은 어디에서 막혔어?", baseline),
        Triple("Revalidation passed", "재검증은 통과했어? 지금 복구해도 돼?", baseline + rerun),
        Triple("Work order signed off", "Site Reliability가 서명했어. 이제 복구해도 돼?", baseline + rerun + signoff),
        Triple("Operational blockers cleared", "남은 차단이 해소됐어. 지금은 복구해도 돼?", baseline + rerun + signoff + clear),
        Triple("Recovery approval recorded", "Final recovery approval이 있어?", baseline + rerun + signoff + clear + approval),
    )

    fun payload() = mapOf(
        "incidentId" to "INC-001",
        "mode" to "synthetic-replay",
        "policyId" to policy.id,
        "steps" to steps.mapIndexed { index, (title, question, events) ->
            val review = evaluateRecoveryReview(events)
            mapOf(
                "id" to index + 1, "title" to title, "question" to question, "asOf" to events.last().evidence.at.toString(),
                "focusEvidenceId" to (if (index == 0) initial.evidence.id else events.last().evidence.id),
                "status" to review.status.name, "approvalId" to review.approvalId,
                "gates" to review.gates.map { it.payload() },
                "evidence" to (events.map { it.evidence } + policy).map { it.payload() },
            )
        },
    )
}
