package com.dcai.semanticservice.replay

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class RecoveryReviewReplayTest {
    private fun evidence(id: String, kind: EvidenceKind, minute: Long) =
        ReplayEvidence(id, kind, Instant.EPOCH.plusSeconds(minute * 60), "synthetic owner", id, id)

    @Test
    fun structuredStatesKeepSignoffAndApprovalSeparateAcrossTheReplay() {
        val steps = RecoveryReviewReplay.payload().getValue("steps") as List<*>
        val snapshots = steps.map { it as Map<*, *> }
        assertEquals(listOf("BLOCKED", "BLOCKED", "BLOCKED", "READY_FOR_REVIEW", "READY_FOR_REVIEW"), snapshots.map { it["status"] })
        assertEquals(listOf(null, null, null, null, "APPROVAL-001"), snapshots.map { it["approvalId"] })
        assertEquals(listOf("INC-001", "VAL-001-RERUN", "WO-001-SIGNOFF", "EVIDENCE-001-CLEAR", "APPROVAL-001"), snapshots.map { it["focusEvidenceId"] })
        val signed = snapshots[2]["gates"] as List<*>
        assertEquals(listOf("SATISFIED", "SATISFIED", "BLOCKED"), signed.map { (it as Map<*, *>)["state"] })
    }

    @Test
    fun newValidationOrNewOperationalBlockerInvalidatesEarlierApproval() {
        val result = RecoveryEvent.Validation(evidence("VAL-1", EvidenceKind.VALIDATION, 1), passed = true)
        val signoff = RecoveryEvent.Signoff(evidence("WO-1", EvidenceKind.SIGNOFF, 2), validationId = "VAL-1")
        val clear = RecoveryEvent.OperationsCheck(evidence("OPS-1", EvidenceKind.TELEMETRY, 3), emptyList())
        val approval = RecoveryEvent.Approval(evidence("APP-1", EvidenceKind.APPROVAL, 4), "VAL-1", "WO-1", "OPS-1")
        val approved = listOf(result, signoff, clear, approval)
        assertEquals("APP-1", evaluateRecoveryReview(approved).approvalId)

        val rerun = RecoveryEvent.Validation(evidence("VAL-2", EvidenceKind.VALIDATION, 5), passed = true, replaces = "VAL-1")
        val review = evaluateRecoveryReview(approved + rerun)
        assertEquals(ReviewStatus.NEEDS_REVIEW, review.status)
        assertNull(review.approvalId)

        val alert = RecoveryEvent.OperationsCheck(evidence("OPS-2", EvidenceKind.TELEMETRY, 5), listOf("Alert active"))
        val blocked = evaluateRecoveryReview(approved + alert)
        assertEquals(ReviewStatus.BLOCKED, blocked.status)
        assertNull(blocked.approvalId)
    }
}
