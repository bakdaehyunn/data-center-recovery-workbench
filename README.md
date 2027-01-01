# Data Center Recovery Workbench

데이터센터 장애 후 **정상 운영으로 복귀할 수 있는지 판단하고, 남은 작업을 다음 근무조에 인계하는 시스템**입니다. 장비 가동 상태, 경보, 재검증 결과, 작업지시 서명을 RDF 온톨로지로 연결해 사고별로 어떤 복귀 조건이 충족됐고 무엇이 남았는지 보여줍니다.

## Workbench에서 대응하는 흐름

대표 합성 시나리오로 **UPS A 출력 상실**을 재현했습니다. UPS A 출력이 끊겨 GPU Hall A의 랙 4개에 A측 전원이 공급되지 않고, 랙이 B측 전원만으로 계속 가동되는 상황을 가정했습니다. 이처럼 전원 이중화가 상실된 조건에서 사고의 영향을 확인하고, 복귀를 막는 조건을 다음 근무조에 인계하며, 최종 승인에 필요한 근거를 확인하는 과정을 검증했습니다.

### 1. Recovery Queue에서 사고와 영향을 확인

전체 합성 사고 목록에서 `INC-001`을 선택합니다. 오른쪽 **Selected case**에서 **검증 단계 · 복구 차단**, 영향받은 **GPU 128개**, 위험 추정 용량 **480 kW**와 작업지시 서명 대기 기록을 확인할 수 있습니다.

[![전체 사고 목록에서 INC-001을 선택해 복구 차단과 영향을 확인하는 화면](docs/assets/dashboard-preview.jpg)](docs/assets/dashboard-preview.jpg)

### 2. Recovery Chat에서 복구 판단과 근거를 확인

Recovery Chat의 [자연어 질의 모드](#codex-cli로-recovery-chat-실행하기)에서 “INC-001 이거 복구된 거야, 아직 안 된 거야?”라고 물으면, 첫 A/B 전원 검증이 실패해 복구가 보류됐다는 답변을 확인할 수 있습니다. “왜 1시간 지연됐어? 지금 누가 뭘 확인해야 돼?”라고 이어서 물으면, 같은 사고의 지연 원인과 시설 전기팀이 랙 전원을 재검증해야 한다는 점을 확인할 수 있습니다. 답변의 `VAL-001`을 선택하면 오른쪽에서 A측 전원 입력 상실이 기록된 검증 원문을 볼 수 있습니다.

[![Recovery Chat에서 복구 여부와 지연 이유를 묻고 VAL-001 검증 기록을 보는 화면](docs/assets/recovery-chat-preview.jpg)](docs/assets/recovery-chat-preview.jpg)

### 3. Shift Handoff에서 다음 근무조에 인계

**Recovery Queue**에서 `INC-001` 상세를 열면 **Shift Handoff**를 확인할 수 있습니다. 기본 데모 채팅에서는 첫 답변의 **Open handoff**로 같은 판단 시점의 인수인계를 직접 열 수 있습니다. **Next check**에서 시설 전기팀의 재검증, Site Reliability의 서명, 운영팀의 경보·안정성 확인을 봅니다. 각 항목의 근거 ID와 **As of**의 판단 시각을 확인한 뒤 **Copy handoff**로 인계 요약을 복사할 수 있습니다.

[![Shift Handoff에서 남은 확인, 담당 역할, 판단 시각과 검증 근거를 보는 화면](docs/assets/follow-up-detail-preview.jpg)](docs/assets/follow-up-detail-preview.jpg)

### 4. Recovery Replay에서 승인까지의 판단 변화를 확인

**Case Study → Recovery Replay**에서 같은 사고의 판단 변화를 재생합니다. 작업지시 서명은 현재 유효한 A/B 전원 재검증 통과 기록을 참조해야 복귀 조건을 충족합니다. 캡처의 5단계에서는 이 검증과 서명에 더해 경보 해소와 전원 안정성 확인이 끝났고, 오른쪽에 승인 기록 `APPROVAL-001`과 근거 ID가 표시됩니다. 승인 원문은 **Original text**에서 확인할 수 있습니다.

[![Recovery Replay의 최종 승인 시점과 승인 근거 패널](docs/assets/recovery-replay-approved.jpg)](docs/assets/recovery-replay-approved.jpg)

[서명 후에도 운영 확인이 남은 시점](docs/assets/recovery-replay-preview.jpg) · [모바일 대기 목록](docs/assets/dashboard-mobile-preview.jpg) · [캡처 재현 조건](docs/assets/README.md)

## 운영 안정성

**RabbitMQ**로 중요 UPS 경보의 접수와 판단 반영을 분리했습니다. Fuseki가 중단돼도 브로커가 정상이고 큐에 용량이 남으면 경보를 접수합니다. 처리기는 RDF 검증과 리비전 게시를 마친 뒤 RabbitMQ에 완료 ACK를 보냅니다. 12월 26일 Mac 장애 시험에서 중단 중 접수, 최신 근거가 반영될 때까지 판단 유보, 재전달 후 근거 중복 방지를 확인했습니다. 큐를 포함한 Kubernetes 시험은 클러스터 준비 단계에서 중단됐습니다. 단일 서버 4 vCPU / 8 GB RAM은 이 프로파일의 설계 예산입니다. [큐 설계와 Mac 시험 결과](docs/11_queued_recovery_architecture.md#적체와-복구-검증)

**Redis**는 교대 시간에 여러 운영자가 같은 사고 상세와 근거를 반복해서 열 때 두 조회 API가 같은 리비전의 결과를 공유하도록 구성했습니다. Fuseki 반복 조회를 줄이고, Redis 중단 시 Fuseki 직접 조회로 전환되는지 검증했습니다. [Redis 장애 검증](docs/06_verification_plan.md#앱-redis-시험-결과)

**Kubernetes**에서는 교대 중 한 조회 Pod가 갑자기 종료돼도 `INC-001`의 판단과 근거를 계속 볼 수 있도록 조회 API를 두 Pod로 구성했습니다. 로컬 kind에서 조회 도중 Pod를 강제 종료했을 때 한 Pod 구성은 60회 중 연결 오류가 2회였고, 두 Pod 구성은 60회 모두 성공했습니다. 두 구성에서 판단과 근거의 리비전 불일치는 0건이었습니다. [Pod 교체 측정 결과](docs/06_verification_plan.md#pod-교체-측정-결과)

## 검증과 문서

- [시스템 설계](docs/01_architecture.md) · 수집·복구 판단·교대 인수인계 설계
- [API 계약](docs/04_api.md) · HTTP 경로와 쿼리 경계
- [검증과 운영 진단](docs/06_verification_plan.md) · 장애 재현과 측정 결과
- [구현 근거](docs/capability_truth_ledger.md) · 기능별 코드와 검증 자료

### PR 자동 검사

`main` 대상 PR에서 GitHub Actions가 Kotlin 테스트와 프런트엔드 테스트·린트·빌드를 실행합니다. 실제 Codex CLI 연결이나 RabbitMQ·Fuseki 장애 복구 결과는 [검증과 운영 진단](docs/06_verification_plan.md)과 [큐 장애 시험 기록](docs/11_queued_recovery_architecture.md#적체와-복구-검증)에서 확인할 수 있습니다.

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

Docker와 Node.js/npm이 필요합니다. 일반 사용 흐름은 [혼합 사고 데이터 실행](docs/10_operational_case_study.md#별도-합성-데이터-실행)에서 시작합니다. **Recovery Queue**에서 여러 사고를 조회하고, 그중 `INC-001`이나 다른 사고를 선택해 상세를 확인합니다.

### INC-001 시간차 재현

UPS 사례의 단계 변화를 재현하려면 저장소 루트에서 전용 UPS 시뮬레이션을 실행합니다. 이 환경의 목록에는 대표 사고 한 건이 표시됩니다.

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

새 Compose 프로젝트에서는 아래 명령을 한 번 실행해 최초 검증 실패와 작업지시를 반영합니다. [기본 Compose 화면](http://127.0.0.1:5176)에서는 사고 목록·상세·인수인계 흐름을 확인할 수 있습니다. README 캡처와 같은 자연어 답변은 [Codex 모드 재현 절차](docs/assets/README.md#재현-방법)를 따라 확인합니다.

```bash
curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' \
  http://127.0.0.1:18082/semantic/ups-simulation/advance
```

다음 시점으로 진행하려면 위 명령을 한 번 실행한 뒤 사고 상세를 새로고침합니다. Compose 프로젝트별 볼륨에 진행 위치가 저장됩니다. 첫 장면부터 보려면 새 프로젝트 이름을 사용합니다. 다른 실행과 포트가 겹치면 `UPS_API_PORT`와 프런트엔드 API 주소를 함께 변경합니다. **Case Study → Recovery Replay**에서 `INC-001`을 선택하면 다섯 시점의 판단을 독립적으로 재생할 수 있습니다. **Diagnostics**에는 그래프와 로컬 검토 화면이 있습니다.

### 시나리오 설정

UPS 전용 실행에서는 UPS A 출력 상실 사고의 기록을 수동으로 한 단계씩 반영합니다. 새 Compose 프로젝트를 시작할 때 아래 설정으로 진행 방식을 바꿀 수 있습니다.

| 설정 | 확인할 수 있는 상황 |
| --- | --- |
| 기본값 | 검증 실패에서 시작해 재검증, 서명, 전원 안정성 확인, 최종 승인까지 단계별로 확인 |
| `UPS_SCENARIO=validation-outage` | 검증 원천이 끊겼을 때 복구 판단을 유보하고, 연결이 돌아온 뒤 기록을 다시 확인 |
| `UPS_MODE=automatic` | 수동 진행 명령 없이 기록이 차례로 반영되는 과정 확인 |

별도 송신기로 UPS 경보를 보내는 시험과 냉각·검증 충돌을 포함한 혼합 데이터 실행은 각각의 재현 절차에서 확인할 수 있습니다. [외부 UPS 경보 수신](docs/06_verification_plan.md#외부-ups-경보-수신) · [혼합 데이터 실행](docs/10_operational_case_study.md#별도-합성-데이터-실행)

### Codex CLI로 Recovery Chat 실행하기

로그인된 Codex CLI를 사용할 수 있는 호스트에서 Kotlin API와 프런트엔드를 실행합니다. 합성 데이터가 적재된 Fuseki 주소를 사용합니다. Kotlin 서비스 빌드에는 JDK 17과 Gradle이 필요합니다.

```bash
codex login status
gradle -p semantic-service installDist
DCAI_RECOVERY_CODEX_CLI="$(command -v codex)" \
DCAI_FUSEKI_DATASET_URL=http://127.0.0.1:3030/infrastructure \
semantic-service/build/install/dcai-semantic-service/bin/dcai-semantic-service \
  --serve-private-query-endpoint --private-endpoint-port=18091
```

별도 터미널에서 다음을 실행합니다.

```bash
cd frontend
VITE_RECOVERY_CODEX_CHAT=true VITE_SEMANTIC_API_BASE_URL=http://127.0.0.1:18091 npm run dev
```

Recovery Chat에서 “INC-001 이거 복구된 거야?”라고 물은 뒤 “왜 1시간 지연됐어?”라고 이어서 묻습니다. Codex CLI는 질문의 의미를 해석하고 필요한 보조 근거를 선택합니다. Kotlin API는 복구 조건별 상태와 원본 기록을 근거로 판단·설명·다음 조치를 확정합니다. 재검증 실패와 단순 확인 대기를 구분하며, 모델이 생성한 문장은 업무 사실로 표시하지 않습니다. 인용을 열면 해당 응답에 사용한 기록을 볼 수 있습니다. 기존 Compose 데모는 규칙 기반 조회로 실행되며, Codex 모드는 위의 호스트 실행에서 명시적으로 켭니다.
