# Data Center Recovery Workbench

데이터센터 장애 대응 중 **정상 운영으로 복귀할 수 있는지**를 사고 기록과 런북으로 확인하고, 남은 작업과 판단 근거를 다음 근무조에 인계하는 시스템입니다.

대표 합성 시나리오로 **UPS A 출력 상실**을 재현했습니다. GPU Hall A의 랙 4개가 B측 전원으로 계속 가동되는 상황에서, 운영자가 **랙 전원 재검증, 작업지시 서명, 경보 해소, 전원 안정성 확인**을 거쳐 언제 정상 운영 복귀를 승인할 수 있는지 검증했습니다.

## UPS 장애 대응 흐름

1. **장애와 영향 확인.** UPS A 출력 상실 경보가 들어오면 영향받은 랙과 남아 있는 전원 경로를 확인합니다. 이 사고에서는 랙 4개가 B측 전원으로 계속 가동됐고, 전원 이중화를 잃었습니다.
2. **수리 후 랙 전원 재검증.** 수리 완료 기록을 확인한 뒤 시설 전기팀이 영향받은 랙의 A/B 전원 입력을 재검증합니다. 최초 검증이 실패한 시점에는 복구가 차단됩니다. **Recovery Chat**에서 “INC-001 지금은 복구해도 돼?”라고 물으면 남은 확인과 기록된 지연 시간이 함께 표시되고, “왜 1시간 지연됐어?”라고 이어서 물으면 런북 기준과 지연 사유가 나오고, `VAL-001`에서 검증 실패 근거를 볼 수 있습니다.
3. **서명과 운영 조건 확인.** 재검증이 통과하면 Site Reliability가 해당 결과를 확인하고 작업지시에 서명합니다. 운영팀은 UPS 경보가 해소됐는지와 관찰 기간 동안 랙 전원이 안정적이었는지를 각각 확인합니다.
4. **복구 승인과 교대 인계.** 필요한 조건이 모두 충족되면 최종 승인 기록을 확인합니다. 교대 시점에 남은 조건이 있으면 답변의 **Open handoff**에서 다음 확인, 담당 역할과 근거를 열고 **Copy handoff**로 교대 일지에 옮깁니다.

[![Recovery Chat의 복구 차단과 지연 1시간, 후속 질문 답변과 VAL-001 검증 근거](docs/assets/recovery-chat-preview.jpg)](docs/assets/recovery-chat-preview.jpg)

[교대 인수인계 화면](docs/assets/follow-up-detail-preview.jpg) · [복구 대기 목록](docs/assets/dashboard-preview.jpg) · [최종 승인 재생](docs/assets/recovery-replay-approved.jpg) · [캡처 재현 조건](docs/assets/README.md)

## 검증과 문서

- [시스템 설계](docs/01_architecture.md) · 수집·복구 판단·교대 인수인계 설계
- [API 계약](docs/04_api.md) · HTTP 경로와 쿼리 경계
- [검증과 운영 진단](docs/06_verification_plan.md) · 장애 재현과 측정 결과
- [구현 근거](docs/capability_truth_ledger.md) · 기능별 코드와 검증 자료

### 개발 검증 명령

```bash
cd frontend
npm test
npm run lint
npm run build
```

백엔드 테스트는 저장소 루트에서 실행합니다.

```bash
docker run --rm \
  -v "$PWD":/workspace \
  -w /workspace/semantic-service \
  gradle:8.10.2-jdk17 \
  gradle --no-daemon test
```

## 로컬에서 실행하기

Docker와 Node.js/npm이 필요합니다. 저장소 루트에서 전용 UPS 시뮬레이션을 실행합니다.

```bash
docker compose -p dcai-ups-demo -f compose.ups-simulation.yml up -d
curl -fsS http://127.0.0.1:18082/health/ready
```

준비 검사 응답이 온 뒤 별도 터미널에서 프런트엔드를 시작합니다.

```bash
cd frontend
npm install
VITE_SEMANTIC_API_BASE_URL=http://127.0.0.1:18082 npm run dev -- --port 5176
```

새 Compose 프로젝트에서는 **첫 질문 전에** 아래 명령을 한 번 실행해 최초 검증 실패와 작업지시를 반영합니다. 그런 다음 [로컬 화면](http://127.0.0.1:5176)에서 [UPS 장애 대응 흐름](#ups-장애-대응-흐름)을 따라갑니다.

```bash
curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' \
  http://127.0.0.1:18082/semantic/ups-simulation/advance
```

이후 명령을 한 번씩 더 실행하고 사고 상세를 새로고침하면 재검증 통과부터 최종 승인까지 판단 변화를 확인할 수 있습니다. Compose 프로젝트별 볼륨에 진행 위치가 저장됩니다. 첫 장면부터 보려면 새 프로젝트 이름을 사용합니다. 다른 실행과 포트가 겹치면 `UPS_API_PORT`와 프런트엔드 API 주소를 함께 변경합니다. **Case Study → Recovery Replay**는 다섯 시점의 판단을 독립적으로 재생합니다. **Diagnostics**에는 그래프와 로컬 검토 화면이 있습니다.

### 시나리오 설정

기본 실행에서는 UPS A 출력 상실 사고의 기록을 수동으로 한 단계씩 반영합니다. 새 Compose 프로젝트를 시작할 때 아래 설정으로 진행 방식을 바꿀 수 있습니다.

| 설정 | 확인할 수 있는 상황 |
| --- | --- |
| 기본값 | 검증 실패에서 시작해 재검증, 서명, 전원 안정성 확인, 최종 승인까지 단계별로 확인 |
| `UPS_SCENARIO=validation-outage` | 검증 원천이 끊겼을 때 복구 판단을 유보하고, 연결이 돌아온 뒤 기록을 다시 확인 |
| `UPS_MODE=automatic` | 수동 진행 명령 없이 기록이 차례로 반영되는 과정 확인 |

별도 송신기로 UPS 경보를 보내는 시험과 냉각·검증 충돌을 포함한 혼합 데이터 실행은 각각의 재현 절차에서 확인할 수 있습니다. [외부 UPS 경보 수신](docs/06_verification_plan.md#외부-ups-경보-수신) · [혼합 데이터 실행](docs/10_operational_case_study.md#별도-합성-데이터-실행)
