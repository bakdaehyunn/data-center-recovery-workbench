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
    data class Alarm(override val evidence: ReplayEvidence, val cleared: Boolean) : RecoveryEvent
    data class Approval(override val evidence: ReplayEvidence, val validationId: String, val signoffId: String,
        val operationsCheckId: String, val alarmId: String? = null) : RecoveryEvent
}

internal data class ReviewGate(val key: String, val state: GateStatus, val owner: String, val evidenceId: String? = null, val openConditions: List<String> = emptyList()) {
    fun payload() = mapOf("key" to key, "state" to state.name, "owner" to owner, "evidenceId" to evidenceId, "openConditions" to openConditions)
}

internal data class RecoveryReview(val status: ReviewStatus, val gates: List<ReviewGate>, val approvalId: String?)

internal fun evaluateRecoveryReview(events: List<RecoveryEvent>, externalAlarmRequired: Boolean = false): RecoveryReview {
    val validations = events.filterIsInstance<RecoveryEvent.Validation>()
    val superseded = validations.mapNotNull { it.replaces }.toSet()
    val currentValidation = validations.filterNot { it.evidence.id in superseded }.singleOrNull()
    val signoff = events.filterIsInstance<RecoveryEvent.Signoff>().lastOrNull {
        currentValidation?.passed == true && it.validationId == currentValidation.evidence.id &&
            !it.evidence.at.isBefore(currentValidation.evidence.at)
    }
    val operations = events.filterIsInstance<RecoveryEvent.OperationsCheck>().lastOrNull()
    // In the external feed, the caller supplies alarm events in source-version order.
    val alarm = events.filterIsInstance<RecoveryEvent.Alarm>().lastOrNull()
    val gates = listOf(
        ReviewGate("validation", when (currentValidation?.passed) {
            true -> GateStatus.SATISFIED
            false -> GateStatus.BLOCKED
            null -> GateStatus.MISSING
        }, currentValidation?.evidence?.actor ?: "Validation owner not recorded", currentValidation?.evidence?.id),
        ReviewGate("signoff", if (signoff == null) GateStatus.MISSING else GateStatus.SATISFIED, "Site Reliability",
            signoff?.evidence?.id ?: events.filterIsInstance<RecoveryEvent.WorkOrderOpened>().lastOrNull()?.evidence?.id),
        ReviewGate("operations", when {
            operations == null -> if (externalAlarmRequired) GateStatus.BLOCKED else GateStatus.MISSING
            operations.openConditions.isNotEmpty() -> GateStatus.BLOCKED
            else -> GateStatus.SATISFIED
        }, "Data Center Operations", operations?.evidence?.id, operations?.openConditions.orEmpty()),
    ) + if (externalAlarmRequired) listOf(
        ReviewGate("alarm", if (alarm?.cleared == true) GateStatus.SATISFIED else GateStatus.BLOCKED,
            "Data Center Operations", alarm?.evidence?.id),
    ) else emptyList()
    val status = when {
        gates.any { it.state == GateStatus.BLOCKED } -> ReviewStatus.BLOCKED
        gates.any { it.state == GateStatus.MISSING } -> ReviewStatus.NEEDS_REVIEW
        else -> ReviewStatus.READY_FOR_REVIEW
    }
    val approval = if (status == ReviewStatus.READY_FOR_REVIEW && currentValidation != null && signoff != null && operations != null) {
        events.filterIsInstance<RecoveryEvent.Approval>().lastOrNull {
            it.validationId == currentValidation.evidence.id && it.signoffId == signoff.evidence.id &&
                it.operationsCheckId == operations.evidence.id &&
                (!externalAlarmRequired || (alarm?.cleared == true && it.alarmId == alarm.evidence.id &&
                    !it.evidence.at.isBefore(alarm.evidence.at))) &&
                !it.evidence.at.isBefore(maxOf(currentValidation.evidence.at, signoff.evidence.at, operations.evidence.at))
        }
    } else null
    return RecoveryReview(status, gates, approval?.evidence?.id)
}

internal object RecoveryReviewReplay {
    private fun record(id: String, kind: EvidenceKind, time: String, actor: String, title: String, original: String) =
        ReplayEvidence(id, kind, Instant.parse(time), actor, title, original)

    val policy = record("RB-UPS-RECOVERY-001@1.0.0#3", EvidenceKind.POLICY, "2026-06-08T22:00:00Z", "Data Center Operations",
        "UPS recovery review and approval policy", "Confirm A and B inputs at every affected rack, sign off the specific passing check, and verify that UPS alarms are clear during the observation window. Record final recovery approval separately.")
    private val incident = RecoveryEvent.Opened(record("INC-001", EvidenceKind.INCIDENT, "2026-06-08T22:00:00Z", "Data Center Operations",
        "UPS A failure leaves GPU racks on one power feed", "UPS A lost output in GPU Hall A. All four affected racks stayed online on feed B, but lost power redundancy. The incident entered Validation at 22:00 UTC."))
    private val initial = RecoveryEvent.Validation(record("VAL-001", EvidenceKind.VALIDATION, "2026-06-09T00:00:00Z", "Facilities Electrical",
        "Initial A/B power validation failed", "From 23:00 to 00:00 UTC, rack PDUs reported no input on feed A after UPS A lost output. All four racks remained online on feed B. The first A/B verification failed and a repeat check was queued after the repair."), false)
    private val workOrder = RecoveryEvent.WorkOrderOpened(record("WO-001", EvidenceKind.SIGNOFF, "2026-06-09T00:00:00Z", "Site Reliability",
        "UPS A repair completed; signoff pending", "UPS A repair was recorded complete at 00:00 UTC after the one-hour validation hold. Facilities must verify both inputs at the four affected racks. Site Reliability must review the result before signing off."))
    private val alarm = RecoveryEvent.OperationsCheck(record("EVIDENCE-001", EvidenceKind.TELEMETRY, "2026-06-09T00:00:00Z", "Data Center Operations",
        "UPS A alarm and observation window pending", "UPS A alarm clearance and completion of the post-repair observation window are not verified. Data Center Operations must record both before recovery review."),
        listOf("UPS A alarm clearance pending", "Post-repair observation pending"))
    private val rerun = RecoveryEvent.Validation(record("VAL-001-RERUN", EvidenceKind.VALIDATION, "2026-06-09T00:20:00Z", "Yeonsu Kim, Facilities Electrical (synthetic)",
        "A/B rack power revalidation passed", "Verified live A and B inputs at all four affected rack PDUs. This point-in-time check supersedes VAL-001."), true, "VAL-001")
    private val signoff = RecoveryEvent.Signoff(record("WO-001-SIGNOFF", EvidenceKind.SIGNOFF, "2026-06-09T00:30:00Z", "Jihoon Lee, Site Reliability (synthetic)",
        "Work order WO-001 signed off", "Reviewed the passing VAL-001-RERUN result and signed off WO-001. This signoff applies to that revalidation result."), "VAL-001-RERUN")
    private val clear = RecoveryEvent.OperationsCheck(record("EVIDENCE-001-CLEAR", EvidenceKind.TELEMETRY, "2026-06-09T00:45:00Z", "Data Center Operations",
        "UPS alarm cleared and observation complete", "Confirmed the UPS A alarm cleared and both feeds remained available at all four racks throughout the post-repair observation window."), emptyList())
    private val approval = RecoveryEvent.Approval(record("APPROVAL-001", EvidenceKind.APPROVAL, "2026-06-09T00:55:00Z", "Seoyeon Park, recovery approver (synthetic)",
        "Final recovery approval", "Approved recovery for the INC-001 scope based on VAL-001-RERUN, WO-001-SIGNOFF and EVIDENCE-001-CLEAR."), "VAL-001-RERUN", "WO-001-SIGNOFF", "EVIDENCE-001-CLEAR")

    private val baseline = listOf(incident, initial, workOrder, alarm)
    private val steps = listOf(
        Triple("Repair reported", "UPS 수리는 끝났는데 왜 아직 정상 운영으로 돌아갈 수 없어?", baseline),
        Triple("Revalidation passed", "재검증은 통과했어? 지금 복구해도 돼?", baseline + rerun),
        Triple("Work order signed off", "Site Reliability가 서명했어. 이제 복구해도 돼?", baseline + rerun + signoff),
        Triple("Power stability confirmed", "경보와 전원 상태 확인이 끝났어. 이제 정상 운영 복귀가 가능해?", baseline + rerun + signoff + clear),
        Triple("Recovery approval recorded", "정상 운영 복귀 승인 기록이 있어?", baseline + rerun + signoff + clear + approval),
    )

    fun sourceEvents(): List<RecoveryEvent> = baseline + listOf(rerun, signoff, clear, approval)

    fun payload() = mapOf(
        "incidentId" to "INC-001",
        "mode" to "synthetic-replay",
        "title" to "UPS 고장으로 GPU 랙 이중 전원 상실",
        "policyId" to policy.id,
        "steps" to steps.mapIndexed { index, (title, question, events) ->
            val review = evaluateRecoveryReview(events)
            mapOf(
                "id" to index + 1, "title" to title, "question" to question, "asOf" to events.last().evidence.at.toString(),
                "focusEvidenceId" to (if (index == 0) incident.evidence.id else events.last().evidence.id),
                "status" to review.status.name, "approvalId" to review.approvalId,
                "gates" to review.gates.map { it.payload() },
                "evidence" to (events.map { it.evidence } + policy).map { it.payload() },
            )
        },
    )
}
