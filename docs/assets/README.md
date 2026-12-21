# 데모 화면 캡처

사고 목록은 혼합 데이터를, 채팅과 인수인계는 UPS 시뮬레이션 데이터를 실제 React 화면에서 열어 촬영했습니다. 채팅 답변은 Codex CLI로 생성했습니다. 복구 재생은 별도의 읽기 전용 합성 시나리오 API를 사용합니다.

| 파일 | 화면과 촬영 상태 | 이미지 크기 |
| --- | --- | --- |
| `recovery-chat-preview.jpg` | `/?incident=INC-001` · Codex 모드의 복구 상태와 지연 사유를 묻는 두 질문, 판단 근거와 특이사항, 담당 팀의 다음 확인과 오른쪽 `VAL-001`의 검증 상태·발생 시각·지연 사유를 표시합니다. | 1440 × 1160 |
| `dashboard-preview.jpg` | `/recovery-queue` · 전체 합성 사고 52건에서 INC-001을 선택해 차단 사유와 영향을 표시합니다. | 1440 × 960 |
| `follow-up-detail-preview.jpg` | 채팅에서 연 `INC-001` 인수인계 · 기준 시각, 미결 조치, 검증 실패 근거와 원문을 여는 항목을 표시합니다. | 1440 × 960 |
| `dashboard-mobile-preview.jpg` | `/recovery-queue` · 모바일에서 UPS 대기 목록을 표시합니다. | 390 × 844 |
| `recovery-replay-preview.jpg` | `/recovery-replay` · 서명 완료 후 운영 조건이 남은 시점입니다. | 1440 × 960 |
| `recovery-replay-approved.jpg` | `/recovery-replay` · 최종 승인 기록이 있는 시점입니다. | 1440 × 960 |

## 재현 방법

1. 그림과 같은 Codex UPS 환경을 재현하려면 저장소 루트에서 별도 Fuseki를 실행합니다. [README의 Codex 실행 절차](../../README.md#codex-cli로-recovery-chat-실행하기)로 호스트 API와 프런트엔드를 띄웁니다. 호스트 API 실행 시 `DCAI_FUSEKI_DATASET_URL` 대신 바로 아래 UPS 설정을 사용합니다.

   ```bash
   docker run --rm -d -p 127.0.0.1:3040:3030 atomgraph/fuseki:latest \
     --update --mem /ups-ingest-simulation
   export DCAI_UPS_SIMULATION=normal DCAI_UPS_SIMULATION_MODE=manual
   export DCAI_UPS_SIMULATION_DATASET_URL=http://127.0.0.1:3040/ups-ingest-simulation
   export DCAI_UPS_SIMULATION_STATE_DIR="$(mktemp -d)"
   ```

2. 호스트 API가 준비되면 `curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' http://127.0.0.1:18091/semantic/ups-simulation/advance`를 한 번 실행합니다. **Recovery Chat**에 “INC-001 이거 복구된 거야, 아직 안 된 거야?”를 입력하고 “왜 1시간 지연됐어? 지금 누가 뭘 확인해야 돼?”라고 이어서 묻습니다. 후속 답변의 **VAL-001**을 엽니다. 인수인계 화면은 같은 시뮬레이션 단계에서 사고 상세의 **Shift Handoff**를 열어 재현합니다.
3. **Case Study**의 **Recovery Replay**에서 **INC-001**을 선택한 뒤 **작업지시 서명 완료** 또는 **최종 복구 승인 기록**를 선택합니다.
