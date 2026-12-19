package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.replay.ReviewStatus
import com.dcai.semanticservice.replay.evaluateRecoveryReview
import com.dcai.semanticservice.runtime.SemanticServiceComposition
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class UpsIngestionScenarioTest {
    private val fixture = SemanticServiceComposition.locateRepoRoot().resolve("fixtures/ups-ingestion/deliveries.tsv")

    @Test
    fun normalDeliveryRequiresEveryGateBeforeApproval() {
        val scenario = UpsIngestionScenario(fixture, UpsScenario.NORMAL)
        val decisions = scenario.steps.map { second -> evaluateRecoveryReview(scenario.delivered(second).map { it.event }) }

        assertEquals(listOf(0L, 5L, 10L, 15L, 20L, 25L), scenario.steps)
        assertEquals(listOf(ReviewStatus.BLOCKED, ReviewStatus.BLOCKED, ReviewStatus.BLOCKED,
            ReviewStatus.BLOCKED, ReviewStatus.READY_FOR_REVIEW, ReviewStatus.READY_FOR_REVIEW), decisions.map { it.status })
        assertEquals(listOf(null, null, null, null, null, "APPROVAL-001"), decisions.map { it.approvalId })
    }

    @Test
    fun delayedValidationDoesNotTurnAnEarlyApprovalIntoAuthorization() {
        val scenario = UpsIngestionScenario(fixture, UpsScenario.VALIDATION_OUTAGE)
        val delayed = scenario.delivered(25)
        assertFalse(scenario.validationConnected(25))
        assertTrue(scenario.validationStale(25))
        assertEquals(5L, scenario.lastSuccess(25))
        assertTrue(delayed.any { it.recordId == "APPROVAL-001" })
        assertFalse(delayed.any { it.recordId == "VAL-001-RERUN" })
        assertNull(evaluateRecoveryReview(delayed.map { it.event }).approvalId)

        val recovered = scenario.delivered(30)
        assertFalse(scenario.validationStale(30))
        assertEquals(30L, scenario.receivedSecond(recovered.single { it.recordId == "VAL-001-RERUN" }))
        assertEquals("APPROVAL-001", evaluateRecoveryReview(recovered.map { it.event }).approvalId)
    }

    @Test
    fun retransmissionAndLateOlderVersionDoNotOverwriteCurrentRecord() {
        val file = Files.createTempFile("ups-deliveries", ".tsv")
        try {
            Files.writeString(file, Files.readString(fixture) + "26\tfacilities-validation\tVAL-001-RERUN\t1\n" +
                "24\tfacilities-validation\tVAL-001-RERUN\t2\n")
            val scenario = UpsIngestionScenario(file, UpsScenario.NORMAL)
            val current = scenario.delivered(26).single { it.recordId == "VAL-001-RERUN" }
            assertEquals(2, current.version)
            assertEquals(24L, current.second)
        } finally {
            Files.deleteIfExists(file)
        }
    }
}
