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
        "UPS 복구 검토 및 승인 기준", "영향받은 모든 랙의 A/B 전원 입력을 확인하고, 통과한 검증 건에 서명하세요. 관찰 기간 동안 UPS 경보가 해소된 상태인지 확인하고 최종 복구 승인을 별도로 기록하세요.")
    private val incident = RecoveryEvent.Opened(record("INC-001", EvidenceKind.INCIDENT, "2026-06-08T22:00:00Z", "Data Center Operations",
        "UPS A 장애로 GPU 랙이 B측 전원으로만 가동", "GPU Hall A의 UPS A 출력이 끊겼습니다. 영향받은 랙 4개는 B측 전원으로 계속 가동됐고, 전원 이중화는 상실됐습니다. 22:00 UTC에 검증 단계로 진입했습니다."))
    private val initial = RecoveryEvent.Validation(record("VAL-001", EvidenceKind.VALIDATION, "2026-06-09T00:00:00Z", "Facilities Electrical",
        "첫 A/B 전원 검증 실패", "23:00~00:00 UTC에 UPS A 출력이 끊겨 랙 전원분배장치(PDU)의 A측 입력이 없었습니다. 랙 4개는 B측 전원으로 계속 가동됐습니다. 첫 A/B 전원 검증은 실패했고, 수리 후 재검증이 대기열에 등록됐습니다."), false)
    private val workOrder = RecoveryEvent.WorkOrderOpened(record("WO-001", EvidenceKind.SIGNOFF, "2026-06-09T00:00:00Z", "Site Reliability",
        "UPS A 수리 완료, 서명 대기", "검증이 1시간 보류된 뒤 00:00 UTC에 UPS A 수리 완료가 기록됐습니다. 시설 전기팀이 영향받은 랙 4개의 A/B 전원 입력을 확인하고, 사이트 신뢰성팀이 검증 결과를 검토한 뒤 서명해야 합니다."))
    private val alarm = RecoveryEvent.OperationsCheck(record("EVIDENCE-001", EvidenceKind.TELEMETRY, "2026-06-09T00:00:00Z", "Data Center Operations",
        "UPS A 경보 해소와 관찰 완료 확인 대기", "UPS A 경보 해소와 수리 후 관찰 완료가 확인되지 않았습니다. 데이터센터 운영팀이 두 조건을 확인해 기록한 뒤 복구를 검토할 수 있습니다."),
        listOf("UPS A 경보 해소 확인 대기", "수리 후 A/B 전원 안정성 확인 대기"))
    private val rerun = RecoveryEvent.Validation(record("VAL-001-RERUN", EvidenceKind.VALIDATION, "2026-06-09T00:20:00Z", "Yeonsu Kim, Facilities Electrical (synthetic)",
        "랙 A/B 전원 재검증 통과", "영향받은 랙 4개의 PDU에서 A/B 전원 입력을 확인했습니다. 이 시점의 재검증 결과가 기존 VAL-001을 대체합니다."), true, "VAL-001")
    private val signoff = RecoveryEvent.Signoff(record("WO-001-SIGNOFF", EvidenceKind.SIGNOFF, "2026-06-09T00:30:00Z", "Jihoon Lee, Site Reliability (synthetic)",
        "작업지시 WO-001 서명 완료", "VAL-001-RERUN의 통과 결과를 검토하고 WO-001에 서명했습니다. 이 서명은 해당 재검증 결과에 적용됩니다."), "VAL-001-RERUN")
    private val clear = RecoveryEvent.OperationsCheck(record("EVIDENCE-001-CLEAR", EvidenceKind.TELEMETRY, "2026-06-09T00:45:00Z", "Data Center Operations",
        "UPS 경보 해소 및 관찰 완료", "UPS A 경보가 해소됐으며 수리 후 관찰 기간 동안 랙 4개에서 A/B 전원이 모두 유지됐음을 확인했습니다."), emptyList())
    private val approval = RecoveryEvent.Approval(record("APPROVAL-001", EvidenceKind.APPROVAL, "2026-06-09T00:55:00Z", "Seoyeon Park, recovery approver (synthetic)",
        "최종 복구 승인", "VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-CLEAR를 근거로 INC-001의 정상 운영 복귀를 승인했습니다."), "VAL-001-RERUN", "WO-001-SIGNOFF", "EVIDENCE-001-CLEAR")

    private val baseline = listOf(incident, initial, workOrder, alarm)
    private val steps = listOf(
        Triple("수리 완료 기록", "UPS 수리는 끝났는데 왜 아직 정상 운영으로 돌아갈 수 없어?", baseline),
        Triple("재검증 통과", "재검증은 통과했어? 지금 복구해도 돼?", baseline + rerun),
        Triple("작업지시 서명 완료", "사이트 신뢰성팀이 서명했어. 이제 복구해도 돼?", baseline + rerun + signoff),
        Triple("전원 안정성 확인", "경보와 전원 상태 확인이 끝났어. 이제 정상 운영 복귀가 가능해?", baseline + rerun + signoff + clear),
        Triple("최종 복구 승인 기록", "정상 운영 복귀 승인 기록이 있어?", baseline + rerun + signoff + clear + approval),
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
