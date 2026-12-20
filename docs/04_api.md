# Semantic API

The implemented HTTP surface is loopback/private. It has no authentication,
authorization, TLS termination, or supported public binding.

## 현재 비공개 HTTP 경로

| 경로 | 역할 |
| --- | --- |
| `POST /semantic/query/{queryId}` | 승인된 쿼리를 실행하고 출처가 포함된 타입 응답을 반환한다. |
| `POST /semantic/internal/action-request` | 허용된 로컬 조치를 감사 이력에 기록한다. |
| `POST /semantic/internal/action-transition` | 로컬 조치 상태 전이를 기록한다. |
| `POST /semantic/internal/ai-proposal-review` | 합성 AI 제안에 대한 로컬 검토 결정을 기록한다. |
| `GET /semantic/replay/INC-001` | UPS 사고의 읽기 전용 합성 재생 5단계를 반환한다. |
| `GET /semantic/ups-simulation` | 현재 `INC-001` 리비전, 원천 상태, 판단과 근거를 반환한다. 공유 모드에서는 요청 헤더로 보존 중인 리비전도 조회할 수 있다. |
| `POST /semantic/ups-simulation/advance` | 수동 모드의 수집기에서 `X-UPS-Simulation-Control: advance` 헤더로 다음 단계를 적용한다. 본문은 필요 없다. 공유 조회 API에서는 `404`를 반환한다. |
| `GET /health/live` | Kotlin HTTP 서버가 응답하면 `200`. Fuseki 조회와 독립적이다. |
| `GET /health/ready` | 설정된 Fuseki의 읽기가 성공하면 `200`을 반환한다. 공유 모드는 게시된 활성 리비전과 필수 그래프 다섯 개도 확인한다. 준비되지 않았으면 `503`과 상태 코드를 반환한다. |

[OpenAPI](../semantic-service/openapi.semantic-service.yaml)의 `x-runtime-status`는 명세에 등록된 제품 쿼리·액션 경로의 상태를 나타낸다. 로컬 상태 확인과 재생·수집 시뮬레이션 경로는 [HTTP 서버 코드](../semantic-service/src/main/kotlin/com/dcai/semanticservice/api/PrivateSemanticHttpServer.kt)에서 확인한다.

조회 요청은 승인된 쿼리 ID와 문자열 파라미터를 받는다. 성공 응답은 `queryId`, `resultType`, `recordCount`, `records`, 출처 정보를 포함한다. 페이지를 지원하는 계약에는 안정된 식별자 기준의 `pageInfo`를 추가한다. 원시 SPARQL과 SPARQL Update 요청은 거절한다.

### 조회 추적과 오류

React는 질문이나 별도의 근거 열기 동작의 `X-Interaction-Id`를 관련 조회에 전달하며, Kotlin은 요청마다 `X-Request-Id`를 응답한다. CORS는 조회 요청의 상호작용 ID 헤더와 응답 요청 ID 헤더를 각각 허용·노출한다. 상태 확인·재생 경로는 이 사고 조회 추적의 범위 밖이다.

| 실패 구간 | 외부 계약 | 로그 분류 |
| --- | --- | --- |
| 요청 형식·승인 목록 | 기존 4xx | `invalid_request` |
| Fuseki 연결·HTTP·시간 제한 | `503 graph-unavailable` | `dependency_connect_failed`, `dependency_http_error`, `dependency_timeout` |
| Fuseki 결과 또는 필수 바인딩 문제 | 기존 응답 계약에 따른 결과 오류 | `result_contract_error` |
| 내부 처리 실패 | `500 internal-semantic-service-error` | `internal_error` |

`http_request_completed`에는 요청·상호작용 ID, 경로 템플릿, 승인 쿼리 ID, 응답 상태, 시간과 의존성 호출 수를 남긴다. `fuseki_query_completed`는 같은 요청 ID로 작업 유형·소요 시간·결과를 기록한다. 로그는 질문 본문과 원시 SPARQL·인증 정보를 제외한다. Fuseki 연결 제한은 1초, 한 쿼리의 전체 Fuseki 호출 예산은 5초다. 준비 상태 검사는 1초 제한과 3초 결과 재사용 시간을 사용한다.

시뮬레이션 실행의 쿼리 응답은 `X-Simulation-Revision` 헤더를 노출한다. 공유 조회 API에서는 `GET /semantic/ups-simulation`과 승인된 SPARQL 조회 양쪽에 이 헤더를 보낼 수 있다. 지정한 리비전이 없거나 만료됐으면 `409`와 `simulation_revision_unavailable`을 반환한다. 활성 리비전을 읽을 수 없거나 Fuseki에 접속할 수 없으면 `503`을 반환한다. 공유 모드는 처리 Pod를 확인할 수 있는 `X-API-Instance`도 노출한다. 사고 화면은 판단과 근거가 같은 리비전인지 확인한다. 시뮬레이터가 꺼져 있으면 일반 사고 조회와 기존 재생을 사용한다.

Redis를 켠 공유 조회 API는 완료된 질의에 `X-Query-Cache`를 노출한다. `hit`는 캐시 결과, `miss`는 캐시에 결과가 없어 Fuseki에서 조회한 경우, `fallback`은 Redis 오류 또는 재접속 대기 중 Fuseki를 사용한 경우, `bypass`는 캐시 대상 밖의 질의다. 요청 ID는 호출마다 발급한다. 활성 판단 조회와 준비 검사는 Redis와 독립적으로 Fuseki를 확인한다.

## Feature-owned query IDs

The runtime owner in `QueryContractRegistry.kt` is the authority. The frontend
catalog is tested to match every feature owner.

Recovery Queue:

- `semanticFollowUpQueueList`
- `semanticDashboardOverview`
- `semanticFilterMetadata`

Recovery Case:

- `semanticFollowUpDetail`
- `semanticTopologyDependencies`
- `semanticValidationSummary`
- `semanticIncidentEvidence`
- `semanticIncidentTimeline`
- `semanticDependencyImpactByAsset`
- `semanticBlastRadiusByAsset`
- `semanticAvailableActionsByFinding`
- `semanticActionAuditHistoryByIncident`
- `semanticActionNotificationQueueByIncident`
- `semanticActionTransitionHistoryByIncident`
- `semanticActionDispatchQueueByIncident`
- `semanticDynamicEventTimelineByIncident`
- `semanticDynamicStateChangesByIncident`
- `semanticDynamicReasoningChangesByIncident`
- `semanticDynamicActionLifecycleByIncident`
- `semanticAiProposalDetailByIncident`

Review Inbox:

- `semanticPromotionReviewQueue`
- `semanticReasoningReviewQueue`
- `semanticActionReviewQueueByIncident`
- `semanticAiProposalReviewQueue`

Platform Status:

- `semanticPlatformStatus`
- `semanticTrustFindingList`

Dynamic playback and AI proposal queries expose local simulated fixtures; they
are feature-owned contracts but not evidence of live streaming or a deployed
AI recommendation system.

## Internal inspection query IDs

The approved manifest also contains backend-only contracts. They are not
frontend product queries:

- internal inspection: `fixtureNamedGraphInventory`,
  `fixtureIncidentSummary`, `fixtureProvenanceSourceRecords`,
  `semanticActionAuditHistoryByRelease`, and
  `semanticActionAuditHistoryByTarget`

Approval means a query can be executed through the private controlled boundary;
it does not by itself make that query a product surface.

## Action availability and mutation boundary

`semanticAvailableActionsByFinding` returns one of:

- `AVAILABLE_FOR_LOCAL_AUDIT`: required source-backed target facts exist for a
  supported local audit action.
- `DISABLED`: the backend supplies the missing-target or runtime reason.

The frontend renders that status and cannot promote `DISABLED` to available.
The action request and transition routes write managed action-audit graph facts
only. They do not mutate canonical, reasoning, provenance, source, operations,
production, or external systems.

## Contract references

- `queries/manifest.ttl`: approved query definitions
- `semantic-service/src/main/kotlin/com/dcai/semanticservice/query/QueryContractRegistry.kt`:
  codecs and owners
- `frontend/src/semanticQueryCatalog.ts`: feature-owned frontend catalog
- `semantic-service/api-dtos.md`: response fields
- `semantic-service/openapi.semantic-service.yaml`: route and schema contract
