package com.dcai.semanticservice.api

import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CodexRecoveryChatTest {
    private val incident = CodexRecoveryChat.Source("INC-001", "Recovery case", mapOf("incidentId" to "INC-001"))
    private fun source(id: String, label: String, vararg fields: Pair<String, Any?>) =
        CodexRecoveryChat.Source(id, label, mapOf(*fields))
    private fun gate(key: String, state: String, id: String?) =
        mapOf("key" to key, "state" to state, "evidenceId" to id)
    private fun decision(vararg gates: Map<String, String?>) =
        source("RECOVERY-DECISION", "Recovery decision", "gates" to gates.toList())
    private fun snapshot(readiness: String, vararg records: CodexRecoveryChat.Source, revision: String = "R1") =
        CodexRecoveryChat.Snapshot(readiness, "2026-06-09T00:00:00Z", revision, listOf(incident) + records)
    private fun intent(scope: String = "current", event: String = "") =
        jsonObject("""{"mode":"incident","incidentId":"INC-001","timeScope":"$scope","eventId":"$event"}""")
    private fun rows(reply: Map<String, Any?>, key: String = "evidence") =
        (reply[key] as List<*>).filterIsInstance<Map<*, *>>()
    private fun text(reply: Map<String, Any?>, key: String = "evidence") =
        rows(reply, key).joinToString("\n") { it["text"].toString() }

    private fun withChat(
        generator: (String, Any, String) -> com.google.gson.JsonObject,
        run: (CodexRecoveryChat) -> Unit,
    ) {
        val runbooks = Files.createTempFile("grounded-runbook", ".json")
        try {
            Files.writeString(runbooks, """[{"id":"RB-001","version":"1","title":"검증","incidentIds":["INC-001"],"sections":[{"id":"1","instruction":"원본 기록을 확인하세요."}]}]""")
            run(CodexRecoveryChat("unused", runbooks, generator))
        } finally {
            Files.deleteIfExists(runbooks)
        }
    }

    private val secondIncident = CodexRecoveryChat.Source("INC-002", "Recovery case", mapOf("incidentId" to "INC-002"))

    @Test
    fun explicitIdLocksLookupEvenWhenModelReturnsDifferentExistingIncident() {
        withChat({ _, data, _ ->
            val input = data as Map<*, *>
            assertEquals("INC-001", input["lockedIncidentId"])
            val offered = (input["incidents"] as List<*>).filterIsInstance<Map<*, *>>()
            assertEquals(listOf("INC-001"), offered.map { it["id"] })
            jsonObject("""{"mode":"incident","incidentId":"INC-002","timeScope":"current","eventId":""}""")
        }) { chat ->
            val body = jsonObject("""{"question":"inc_001 복구됐어?","incidentId":"INC-002","revision":"R2","snapshotId":"S2"}""")
            val reply = chat.reply(body, listOf(incident, secondIncident)) { id, revision, snapshotId ->
                assertEquals("INC-001", id)
                assertEquals(null, revision)
                assertEquals(null, snapshotId)
                snapshot("BLOCKED", decision(gate("validation", "BLOCKED", "VAL-001")),
                    source("VAL-001", "Validation record", "validationStatus" to "FAILED"))
            }
            assertEquals("answered", reply["status"])
            assertEquals("INC-001", reply["incidentId"])
            assertTrue("재검증: 실패" in text(reply))
            assertFalse("INC-002" in reply.toString())
        }
    }

    @Test
    fun explicitReviewUsesAssessmentForLockedIncidentWithoutLoadingRecoverySnapshot() {
        val assessment = mapOf("status" to "ASSESSMENT_DEFERRED", "ruleId" to "conflicting-validation")
        withChat({ _, _, _ ->
            jsonObject("""{"mode":"review","incidentId":"INC-002","timeScope":"current","eventId":""}""")
        }) { chat ->
            val body = jsonObject("""{"question":"INC-001 우선순위가 왜 유보됐어?","incidentId":"INC-002","revision":"R2"}""")
            val reply = chat.reply(body, listOf(incident, secondIncident), loadReview = { id, revision, snapshotId ->
                assertEquals("INC-001", id)
                assertEquals(null, revision)
                assertEquals(null, snapshotId)
                assessment
            }) { _, _, _ -> error("Recovery snapshot is unnecessary for an assessment") }
            assertEquals("review", reply["status"])
            assertEquals("INC-001", reply["incidentId"])
            assertEquals(assessment, reply["reviewPriority"])
        }
    }

    @Test
    fun missingExplicitIdNeverInvokesModelOrSubstitutesContext() {
        withChat({ _, _, _ -> error("Model must not be invoked") }) { chat ->
            val reply = chat.reply(jsonObject("""{"question":"INC-999 복구 확인","incidentId":"INC-002"}"""),
                listOf(secondIncident)) { _, _, _ -> error("No lookup allowed") }
            assertEquals("clarify", reply["status"])
            assertEquals("incident-not-found", reply["reason"])
            assertEquals("INC-999", reply["requestedIncidentId"])
            assertFalse(reply.containsKey("facts"))
        }
    }

    @Test
    fun multipleExplicitIdsRequireClarificationBeforeAnyLookup() {
        withChat({ _, _, _ -> error("Model must not be invoked") }) { chat ->
            val reply = chat.reply(jsonObject("""{"question":"INC-001과 INC-002 중 뭘 복구해?"}"""),
                listOf(incident, secondIncident)) { _, _, _ -> error("No lookup allowed") }
            assertEquals("clarify", reply["status"])
            assertEquals("multiple-incidents", reply["reason"])
            assertEquals(listOf("INC-001", "INC-002"), reply["incidentIds"])
            assertFalse(reply.containsKey("facts"))
        }
    }

    @Test
    fun repeatedNormalizedIdIsOneExplicitTargetAndLongIdsRemainIntact() {
        val generated = source("INC-GEN-SCN-20260611", "Recovery case", "incidentId" to "INC-GEN-SCN-20260611")
        withChat({ _, _, _ -> jsonObject("""{"mode":"queue","incidentId":"","timeScope":"current","eventId":""}""") }) { chat ->
            val reply = chat.reply(jsonObject("""{"question":"inc_gen_scn_20260611와 INC-GEN-SCN-20260611의 상태"}"""),
                listOf(incident, generated)) { id, _, _ ->
                assertEquals(generated.id, id)
                CodexRecoveryChat.Snapshot("UNKNOWN", "2026-06-09T00:00:00Z", "R1", listOf(generated))
            }
            assertEquals("answered", reply["status"])
            assertEquals(generated.id, reply["incidentId"])
        }
    }

    @Test
    fun contextualQuestionCannotSilentlySwitchToAnotherIncident() {
        withChat({ _, _, _ -> jsonObject("""{"mode":"incident","incidentId":"INC-002","timeScope":"current","eventId":""}""") }) { chat ->
            val reply = chat.reply(jsonObject("""{"question":"그러면 지금은 복구됐어?","incidentId":"INC-001"}"""),
                listOf(incident, secondIncident)) { _, _, _ -> error("Confirm before loading") }
            assertEquals("clarify", reply["status"])
            assertEquals("context-switch", reply["reason"])
            assertEquals("INC-001", reply["contextIncidentId"])
            assertEquals("INC-002", reply["candidateIncidentId"])
            assertFalse(reply.containsKey("facts"))
        }
    }

    @Test
    fun noContextWithMultipleCandidatesRequiresConfirmationUnlessTitleIsUnique() {
        val named = secondIncident.copy(fields = secondIncident.fields + ("requestTitle" to "냉각수 공급 불안정"))
        withChat({ _, _, _ -> jsonObject("""{"mode":"incident","incidentId":"INC-002","timeScope":"current","eventId":""}""") }) { chat ->
            val candidates = listOf(incident, named)
            val ambiguous = chat.reply(jsonObject("""{"question":"복구됐어?"}"""), candidates) { _, _, _ ->
                error("Unconfirmed target must not be loaded")
            }
            assertEquals("confirm-incident", ambiguous["reason"])
            assertEquals("INC-002", ambiguous["candidateIncidentId"])
            assertFalse(ambiguous.containsKey("facts"))
            val confirmed = chat.reply(jsonObject("""{"question":"냉각수 공급 불안정 사고는 복구됐어?","incidentId":"INC-001","revision":"R1"}"""), candidates) { id, revision, _ ->
                assertEquals("INC-002", id)
                assertEquals(null, revision)
                CodexRecoveryChat.Snapshot("UNKNOWN", "2026-06-09T00:00:00Z", "R1", listOf(named))
            }
            assertEquals("answered", confirmed["status"])
            assertEquals("INC-002", confirmed["incidentId"])
        }
    }

    @Test
    fun emptyCandidateListReportsExplicitIdNotFoundWithoutAnyLookup() {
        withChat({ _, _, _ -> error("Model must not be invoked") }) { chat ->
            val reply = chat.reply(jsonObject("""{"question":"INC-001 상태"}"""), emptyList()) { _, _, _ ->
                error("No lookup allowed")
            }
            assertEquals("incident-not-found", reply["reason"])
            assertEquals("INC-001", reply["requestedIncidentId"])
        }
    }

    @Test
    fun sameContextUsesExistingRevisionAndAmbiguousIntentDoesNotLoad() {
        var ambiguous = false
        withChat({ _, _, _ ->
            if (ambiguous) jsonObject("""{"mode":"clarify","incidentId":"","timeScope":"current","eventId":""}""") else intent()
        }) { chat ->
            val body = jsonObject("""{"question":"지금은 어떤 상태야?","incidentId":"INC-001","revision":"R1","snapshotId":"S1"}""")
            val reply = chat.reply(body, listOf(incident, secondIncident)) { id, revision, snapshotId ->
                assertEquals("INC-001", id)
                assertEquals("R1", revision)
                assertEquals("S1", snapshotId)
                snapshot("BLOCKED", decision(gate("validation", "BLOCKED", null)))
            }
            assertEquals("answered", reply["status"])
            assertEquals("INC-001", reply["incidentId"])
            ambiguous = true
            val unclear = chat.reply(jsonObject("""{"question":"그 사고 어때?"}"""),
                listOf(incident, secondIncident)) { _, _, _ -> error("No lookup allowed") }
            assertEquals("clarify", unclear["status"])
            assertFalse(unclear.containsKey("facts"))
        }
    }

    @Test
    fun failedValidationIsRenderedFromTheGateWithoutModelProse() {
        var calls = 0
        withChat({ _, _, _ ->
            calls++
            if (calls == 1) intent() else jsonObject("""{"headline":"복구 승인","evidenceIds":["VAL-001"],"evidence":[{"text":"재검증을 통과했습니다.","citations":["VAL-001"]}]}""")
        }) { chat ->
            val failed = snapshot("BLOCKED",
                decision(gate("validation", "BLOCKED", "VAL-001"), gate("signoff", "MISSING", "WO-001")),
                source("VAL-001", "Validation record", "validationStatus" to "FAILED", "failureReason" to "A측 입력 없음"),
                source("WO-001", "Work order"))
            val reply = chat.reply(jsonObject("""{"question":"복구됐나요?"}"""), listOf(incident)) { _, _, _ -> failed }
            assertEquals("answered", reply["status"])
            assertEquals(1, calls, "Current UPS decision must not ask the model to write or select facts")
            assertTrue("재검증: 실패" in text(reply))
            assertTrue("A측 입력 없음" in text(reply))
            assertTrue("작업지시 서명: 유효한 기록 확인 대기" in text(reply))
            assertFalse("재검증을 통과했습니다" in text(reply))
            val citations = rows(reply).first()["citations"] as List<*>
            assertTrue("VAL-001" in citations)
            assertTrue("RECOVERY-DECISION" in citations)
        }
    }

    @Test
    fun blockedForAnotherGateDoesNotTurnPassedValidationIntoFailure() {
        withChat({ _, _, _ -> intent() }) { chat ->
            val blocked = snapshot("BLOCKED",
                decision(gate("validation", "SATISFIED", "VAL-002"), gate("signoff", "MISSING", "WO-001"),
                    gate("alarm", "BLOCKED", null)),
                source("VAL-001", "Validation record", "validationStatus" to "FAILED"),
                source("VAL-002", "Validation record", "validationStatus" to "PASSED"))
            val reply = chat.reply(jsonObject("""{"question":"복구됐나요?"}"""), listOf(incident)) { _, _, _ -> blocked }
            assertTrue("재검증: 통과" in text(reply))
            assertTrue("UPS 경보 해소: 미충족" in text(reply))
            assertFalse("재검증: 실패" in text(reply))
            assertFalse("VAL-001" in rows(reply).flatMap { it["citations"] as List<*> })
        }
    }

    @Test
    fun missingValidationIsNotFailureAndUnknownSuppressesStaleGateFacts() {
        withChat({ _, _, _ -> intent() }) { chat ->
            val body = jsonObject("""{"question":"재검증은?"}""")
            val missing = snapshot("NEEDS_REVIEW", decision(gate("validation", "MISSING", null)))
            val reply = chat.reply(body, listOf(incident)) { _, _, _ -> missing }
            assertTrue("재검증: 유효한 기록 확인 대기" in text(reply))
            assertFalse("실패" in text(reply))
            val unknown = snapshot("UNKNOWN", decision(gate("validation", "SATISFIED", "VAL-OLD")),
                source("VAL-OLD", "Validation record", "validationStatus" to "PASSED"))
            val staleReply = chat.reply(body, listOf(incident)) { _, _, _ -> unknown }
            assertTrue("판단을 유보" in text(staleReply))
            assertFalse("통과" in text(staleReply))
            assertFalse("VAL-OLD" in rows(staleReply).flatMap { it["citations"] as List<*> })
            val decisionSource = (staleReply["sources"] as List<*>).filterIsInstance<Map<*, *>>().single()
            val decisionFields = decisionSource["fields"] as Map<*, *>
            assertEquals("UNKNOWN", decisionFields["status"])
            assertEquals(emptyList<Any>(), decisionFields["gates"])
            assertEquals(null, decisionFields["approvalId"])
        }
    }

    @Test
    fun selectedKnownIdCannotSmuggleContradictoryDescription() {
        var calls = 0
        withChat({ _, _, _ ->
            calls++
            if (calls == 1) intent() else jsonObject("""{"evidenceIds":["VAL-001"],"headline":"승인됨","evidence":[{"text":"재검증을 통과했습니다.","citations":["VAL-001"]}]}""")
        }) { chat ->
            val failed = snapshot("NOT_READY", source("VAL-001", "Validation record", "validationStatus" to "FAILED"))
            val reply = chat.reply(jsonObject("""{"question":"검증 결과?"}"""), listOf(incident)) { _, _, _ -> failed }
            assertEquals(2, calls)
            assertTrue("검증 기록: 실패" in text(reply))
            assertFalse("재검증을 통과했습니다" in text(reply))
            assertEquals("복구 차단", reply["headline"])
        }
    }

    @Test
    fun invalidSupplementarySelectionPreservesConfirmedDecision() {
        var calls = 0
        withChat({ _, _, _ ->
            calls++
            if (calls == 1) intent() else jsonObject("""{"evidenceIds":["UNRELATED-RECORD"],"headline":"승인됨"}""")
        }) { chat ->
            val failed = snapshot("NOT_READY", source("VAL-001", "Validation record", "validationStatus" to "FAILED"))
            val reply = chat.reply(jsonObject("""{"question":"검증 결과?"}"""), listOf(incident)) { _, _, _ -> failed }
            assertEquals("answered", reply["status"])
            assertEquals("복구 차단", reply["headline"])
            assertTrue("확인된 판단" in text(reply))
            assertFalse("UNRELATED-RECORD" in reply.toString())
        }
    }

    @Test
    fun comparisonVerdictAndDelayReasonUseBackendRecords() {
        var scope = "current"
        withChat({ _, _, schema ->
            if ("timeScope" in schema) intent(scope, if (scope == "delay") "EV-1" else "")
            else jsonObject("""{"evidenceIds":["RB-001@1#1"]}""")
        }) { chat ->
            val prior = snapshot("BLOCKED", decision(gate("validation", "BLOCKED", "VAL-001")))
            val current = snapshot("NEEDS_REVIEW", decision(gate("validation", "SATISFIED", "VAL-002")),
                source("EV-1", "Workflow record", "stageLabel" to "검증", "delayHours" to 1.0),
                source("VAL-001", "Validation record", "validationStatus" to "FAILED", "delayEventId" to "EV-1", "delayReason" to "A측 입력 없음"),
                source("OTHER", "Work order", "delayEventId" to "EV-2", "delayReason" to "다른 원인"), revision = "R2")
            val body = jsonObject("""{"question":"복구됐나요?","incidentId":"INC-001"}""")
            chat.reply(body, listOf(incident)) { _, _, _ -> prior }
            scope = "compare"
            val compare = chat.reply(jsonObject("""{"question":"아까랑 비교해줘","incidentId":"INC-001","priorRevision":"R1"}"""),
                listOf(incident)) { _, _, _ -> current }
            assertTrue(compare["headline"].toString().contains("이전 판단: 복구 차단 / 현재 판단: 복구 조건 확인 대기"))
            assertTrue("재검증: 통과" in text(compare))
            scope = "delay"
            val delay = chat.reply(body, listOf(incident)) { _, _, _ -> current }
            assertTrue("기록된 지연 1.0시간" in text(delay))
            assertTrue("A측 입력 없음" in text(delay))
            assertFalse("다른 원인" in text(delay))
            assertTrue("런북 기록:" in text(delay))
        }
    }
}
