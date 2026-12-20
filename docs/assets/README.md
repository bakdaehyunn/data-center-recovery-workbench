# 데모 화면 캡처

사고 목록은 혼합 데이터를, 채팅과 인수인계는 UPS 시뮬레이션 데이터를 실제 React 화면에서 열어 촬영했습니다. 복구 재생은 별도의 읽기 전용 합성 시나리오 API를 사용합니다.

| 파일 | 화면과 촬영 상태 | 이미지 크기 |
| --- | --- | --- |
| `recovery-chat-preview.jpg` | `/` · 첫 복구 답변의 지연 1시간, 후속 질문의 런북 기준과 지연 사유, 오른쪽 `VAL-001`을 표시합니다. | 1200 × 960 |
| `dashboard-preview.jpg` | `/recovery-queue` · 전체 합성 사고 52건에서 INC-001을 선택해 차단 사유와 영향을 표시합니다. | 1440 × 960 |
| `follow-up-detail-preview.jpg` | 채팅에서 연 `INC-001` 인수인계 · 기준 시각, 미결 조치, 검증 실패 원문을 표시합니다. | 1440 × 960 |
| `dashboard-mobile-preview.jpg` | `/recovery-queue` · 모바일에서 UPS 대기 목록을 표시합니다. | 390 × 844 |
| `recovery-replay-preview.jpg` | `/recovery-replay` · 서명 완료 후 운영 조건이 남은 시점입니다. | 1440 × 960 |
| `recovery-replay-approved.jpg` | `/recovery-replay` · 최종 승인 기록이 있는 시점입니다. | 1440 × 960 |

## 재현 방법

1. [README의 로컬 실행 절차](../../README.md#로컬에서-실행하기)에 따라 새 Compose 프로젝트에서 UPS 시뮬레이션과 프런트엔드를 실행합니다. 첫 단계에서 한 번 진행하면 최초 검증 실패와 작업지시가 반영됩니다.
2. **Recovery Chat**에 “INC-001 지금은 복구해도 돼?”를 입력합니다. 첫 답변에서 복구 차단과 지연 1시간을 확인한 뒤 “왜 1시간 지연됐어?”라고 묻고 후속 답변의 **VAL-001**을 엽니다. 첫 답변의 **Open handoff**로 이동합니다. 인수인계에서도 같은 기록을 열 수 있습니다.
3. **Case Study**의 **Recovery Replay**에서 **INC-001**을 선택한 뒤 **Work order signed off** 또는 **Recovery approval recorded**를 선택합니다.
