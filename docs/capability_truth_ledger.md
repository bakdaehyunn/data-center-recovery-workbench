# 구현 근거

이 문서는 현재 동작을 뒷받침하는 코드와 테스트의 색인입니다. [시스템 설계](01_architecture.md)가 현재 구현과 다음 범위를 정의합니다.

| 확인 대상 | 코드·검증 자료 |
| --- | --- |
| 합성 입력·출처 | [기본 UPS 사고 입력](../fixtures/source-extracts/local-controlled-source-v1.properties), [생성 사례 검증](10_operational_case_study.md), [기록된 원천 계약](ontology-native/recorded_source_connector_contract_v1.md) |
| RDF 매핑과 반영 | [원천 데이터 매퍼](../semantic-service/src/main/kotlin/com/dcai/semanticservice/ingestion/SourceExtractRdfMapper.kt), [그래프 반영 및 복구](../semantic-service/src/main/kotlin/com/dcai/semanticservice/promotion/GraphPromotionService.kt), [SHACL 도형](../shapes/README.md) |
| 상태와 직접 의존성 판단 | [상태 어휘](../ontology/modules/state-vocabulary.ttl), [추론 코드](../semantic-service/src/main/kotlin/com/dcai/semanticservice/reasoning/ReasoningModelBuilder.kt) |
| 승인된 조회·페이지 처리 | [쿼리 카탈로그](../queries/manifest.ttl), [런타임 등록부](../semantic-service/src/main/kotlin/com/dcai/semanticservice/query/QueryContractRegistry.kt), [API 계약](04_api.md) |
| 채팅과 원문·복구 재생 | [채팅 화면](../frontend/src/features/recovery-chat/RecoveryChatPage.tsx), [재생과 판단](../semantic-service/src/main/kotlin/com/dcai/semanticservice/replay/RecoveryReviewReplay.kt), [화면 캡처](assets/README.md) |
| AI 질문 해석과 결정적 사실 조립 | [Codex 채팅 경계](../semantic-service/src/main/kotlin/com/dcai/semanticservice/api/CodexRecoveryChat.kt), [회귀 테스트](../semantic-service/src/test/kotlin/com/dcai/semanticservice/api/CodexRecoveryChatTest.kt) |
| 로컬 감사와 검토 | [감사 처리](../semantic-service/src/main/kotlin/com/dcai/semanticservice/actions/OntologyActionAuditService.kt), [로컬 AI 제안 계약](../semantic-service/src/main/kotlin/com/dcai/semanticservice/governance/README.md) |
| 독립 UPS 경보 접수 및 처리 | [큐 및 미확인 접수](../semantic-service/src/main/kotlin/com/dcai/semanticservice/simulation/UpsAlarmQueue.kt), [단위 테스트](../semantic-service/src/test/kotlin/com/dcai/semanticservice/simulation/UpsAlarmQueueTest.kt), [통합 검증 계획 (실행 필요)](11_queued_recovery_architecture.md) |
| 요청 추적·상태 확인·시간 제한 | [관측 자동 검증](../semantic-service/src/test/kotlin/com/dcai/semanticservice/api/RecoveryObservabilityTest.kt), [로컬 측정 도구](../scripts/measure_recovery_reads.py), [장애 실험과 기준선](06_verification_plan.md#장애-진단과-부하-측정) |

검증은 합성 기록, 로컬 브라우저 확인, 실행 가능 테스트를 근거로 합니다. 실제 고객 데이터, 운영 실험, 장애 감소나 업무 시간 절감 효과는 별도 입증 범위입니다.
