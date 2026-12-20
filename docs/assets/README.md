# 데모 화면 캡처

2026-12-20에 실행 중인 React 화면과 로컬 Kotlin API에서 촬영했습니다. 사고 조회 화면은 Fuseki에 적재된 합성 운영 기록을 사용하고, 복구 재생 화면은 읽기 전용 합성 시나리오 API를 사용합니다. 캡처에 사용한 화면 크기와 저장된 이미지 크기는 같습니다.

| 파일 | 화면과 촬영 상태 | 이미지 크기 |
| --- | --- | --- |
| `recovery-replay-preview.jpg` | `/recovery-replay` · 3단계. 작업지시 서명 완료 후에도 복구가 차단되며, 오른쪽에 한국어 서명 기록을 표시합니다. | 1440 × 960 |
| `recovery-replay-approved.jpg` | `/recovery-replay` · 5단계. 최종 복구 승인 판단과 한국어 근거를 표시합니다. | 1440 × 960 |
| `recovery-chat-preview.jpg` | `/` · `INC-001` 지연 질문에 답하고, 오른쪽에 적용 런북의 기준 시간을 표시합니다. | 1440 × 960 |
| `dashboard-preview.jpg` | `/recovery-queue` · `INC-001`을 선택해 한국어 상태, 서명 대기, 권장 조치와 근거를 표시합니다. | 1440 × 960 |
| `follow-up-detail-preview.jpg` | `/recovery-cases/INC-001?tab=evidence` · 한국어 복구 판단과 `VAL-001`의 검증 실패 근거를 표시합니다. | 1440 × 960 |
| `dashboard-mobile-preview.jpg` | `/recovery-queue?q=INC-001` · 모바일에서 `INC-001`을 검색한 결과를 한국어로 표시합니다. | 390 × 844 |

## 재현 방법

1. [README의 로컬 실행 절차](../../README.md#로컬에서-실행하기)에 따라 Fuseki와 Kotlin API, React를 실행합니다. 대기 목록과 사고 상세 캡처에는 기본 MVP 프로필과 파일 기반 UPS 장애(`INC-001`) 합성 기록을 사용했습니다. 기존 로컬 그래프에 따라 목록의 건수와 순서가 달라질 수 있습니다.
2. **Recovery Replay**에서 **Play full scenario**를 누르면 최종 승인 단계까지 재생됩니다. 서명 후 차단 화면을 다시 보려면 **3. Work order signed off**를 선택합니다. 화면의 승인 기록은 재생 시나리오 안의 합성 값입니다.
3. **Recovery Chat**에 “INC-001은 왜 1시간 지연됐어?”를 입력하고 `RB-UPS-RECOVERY-001` v1.0.0 §2를 선택합니다. 답변의 지연 사유와 오른쪽의 한국어 런북 설명을 함께 확인할 수 있습니다. 출처 원문은 **Original text**에서 확인합니다.
