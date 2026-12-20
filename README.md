# Data Center Recovery Workbench

데이터센터 사고의 **복구가 왜 막혔는지, 지금 복구를 검토할 수 있는지, 누가 무엇을 확인해야 하는지** 원본 기록과 런북으로 보여주는 로컬 포트폴리오 프로젝트입니다.

대표 사례는 **UPS 고장으로 GPU 랙 이중 전원 상실**입니다. GPU Hall A에서 A측 UPS 출력이 끊기면서 랙 4개가 B측 전원에만 의존합니다. 서버는 계속 동작합니다. 이 합성 사례(`INC-001`)의 복구 재생에서는 수리 완료 → 랙의 A/B 전원 재검증 → 작업지시 서명 → 경보 해소와 안정성 확인 → 정상 운영 복귀 승인에 이르는 판단과 근거를 나란히 볼 수 있습니다.

![INC-001 재생 화면에서 서명이 완료됐지만 운영 차단 요인이 남아 있는 상태와 오른쪽 서명 근거](docs/assets/recovery-replay-preview.jpg)

복구 운영 채팅에서는 **검증 단계 경과 2시간, 데모 런북 기준 초과 1시간**을 확인할 수 있습니다. A측 입력이 공급되지 않아 검증이 보류됐습니다. 기준은 런북 `RB-UPS-RECOVERY-001` v1.0.0 §2에서, 실제 지연 사유는 검증 로그 `VAL-001`과 작업지시 `WO-001`에서 가져옵니다. [채팅과 런북 근거](docs/assets/recovery-chat-preview.jpg) · [최종 승인 단계](docs/assets/recovery-replay-approved.jpg)

| 복구 대기 목록 | INC-001 사고 상세 |
| --- | --- |
| [![한국어 상태와 차단 사유를 표시한 복구 대기 목록](docs/assets/dashboard-preview.jpg)](docs/assets/dashboard-preview.jpg) | [![한국어 판단과 검증 실패 근거를 표시한 사고 상세](docs/assets/follow-up-detail-preview.jpg)](docs/assets/follow-up-detail-preview.jpg) |

[모바일 대기 목록](docs/assets/dashboard-mobile-preview.jpg) · [캡처 재현 조건](docs/assets/README.md)

## 현재 구성

합성 운영 기록을 Kotlin에서 검증하고 RDF로 변환해 Fuseki/TDB2에 반영합니다. React 채팅과 사고 화면은 비공개 Kotlin API를 통해 기록과 런북을 조회합니다. 기본 조회에서 `INC-001`의 최초 검증 실패와 서명 대기를 확인할 수 있고, 별도 복구 재생에서 최종 승인까지 따라갈 수 있습니다.

별도 수집 시뮬레이터에서는 같은 사고의 합성 기록을 시간차로 받아 **채팅과 사고 상세의 판단이 실제 조회 경로에서 갱신되는 과정**을 확인합니다. 메뉴·버튼·항목명은 영어로 유지하고, 채팅·재생·사고 목록·상세의 상태와 근거 설명은 한국어로 표시합니다. 원문이 있는 근거는 **Original text**에서 확인할 수 있습니다. 등록된 번역이 없는 설명은 원문을 제공합니다. [통합 시스템 설계](docs/01_architecture.md)

## 운영 시나리오와 검증

- **Kubernetes**로 교대 관제 중 조회 API가 갑자기 종료되는 상황을 시험했습니다. Pod를 강제 종료했을 때 API 1개 구성은 60회 중 2회 실패했고, API 2개 구성은 60회 모두 성공했습니다. 두 API는 질문과 근거를 같은 리비전에서 읽습니다. [Pod 교체 측정](docs/06_verification_plan.md#pod-교체-측정-결과)
- **Fuseki 백업·복원**은 원본 볼륨을 잃은 상황을 재현했습니다. `INC-001`의 서명 직후 백업을 새 PVC에 복원한 재시험에서 두 API의 조회는 15.59초에 재개됐고, 누락된 두 이벤트를 재처리해 32.19초에 승인을 다시 확인했습니다. [새 PVC 복원 시험](docs/06_verification_plan.md#복원과-재처리-결과)
- **Redis**는 같은 사고의 상세·근거 조회가 두 API에 몰릴 때 쓰는 선택형 공유 캐시입니다. 합성 사고 13건을 섞은 시험에서 240건 중 206건이 캐시에 적중했습니다(85.8%). Redis 중단 중에는 Fuseki로 조회했고, 새 리비전에서는 새 재검증 근거를 확인했습니다. [앱 Redis 시험](docs/06_verification_plan.md#앱-redis-시험-결과)

측정은 단일 노드 kind에서 합성 데이터로 진행했습니다. 복구 판단과 근거의 기준 데이터는 Fuseki에 저장합니다.

## 로컬에서 실행하기

Docker와 Node.js/npm이 필요합니다. 저장소 루트에서 시작합니다.

### 1. Fuseki와 합성 데이터 준비

```bash
docker compose up fuseki
```

기본 MVP 합성 데이터 배치를 생성하고 그래프에 반영합니다. 이 배치에는 아래 데모에서 확인할 대표 시나리오 세 건이 포함됩니다.

```bash
docker run --rm \
  -v "$PWD":/workspace \
  -w /workspace/semantic-service \
  -e DCAI_FUSEKI_DATASET_URL=http://host.docker.internal:3030/infrastructure \
  gradle:8.10.2-jdk17 \
  gradle --no-daemon run --args="--repo-root=/workspace --generate-source-scenarios --generated-source-profile=mvp --generated-source-seed=20260610 --promote-source --source-release-id=generated-mvp-seed-20260610 --refresh-reasoning --reasoning-input-release-id=generated-mvp-seed-20260610 --reasoning-run-id=generated-mvp-seed-20260610-reasoning"
```

`INC-001` 지연·복구 판단 데모도 보려면 저장소 루트에서 해당 파일 기반 합성 기록을 반영합니다. 기존에 불러온 `INC-001` 데모가 있다면 이 명령으로 같은 데모 그래프를 갱신합니다.

```bash
docker run --rm \
  -v "$PWD":/workspace \
  -w /workspace/semantic-service \
  -e DCAI_FUSEKI_DATASET_URL=http://host.docker.internal:3030/infrastructure \
  gradle:8.10.2-jdk17 \
  gradle --no-daemon run --args="--repo-root=/workspace --promote-source --source-release-id=local-controlled-source-v1 --source-extract-file=fixtures/source-extracts/local-controlled-source-v1.properties --refresh-reasoning --reasoning-input-release-id=local-controlled-source-v1 --reasoning-run-id=local-controlled-reasoning-v1"
```

### 2. Kotlin 서비스 실행

```bash
docker run --rm --name dcai-semantic-demo -p 127.0.0.1:18080:18081 \
  -v "$PWD":/workspace \
  -w /workspace/semantic-service \
  -e DCAI_FUSEKI_DATASET_URL=http://host.docker.internal:3030/infrastructure \
  gradle:8.10.2-jdk17 \
  gradle --no-daemon run --args="--repo-root=/workspace --serve-private-query-endpoint"
```

다른 터미널에서 컨테이너 내부의 루프백 서비스에 연결하는 포트 전달을 시작합니다.

```bash
docker run --rm --name dcai-semantic-demo-forwarder \
  --network container:dcai-semantic-demo \
  alpine/socat TCP-LISTEN:18081,fork,reuseaddr TCP:127.0.0.1:18080
```

Kotlin 서비스는 컨테이너 내부의 `127.0.0.1:18080`에서 실행되고, 전달 컨테이너를 통해 호스트의 `127.0.0.1:18080`에서 접근할 수 있습니다. `503 graph-unavailable`이 표시되면 `/health/ready`와 설정된 Fuseki 주소·게시 포트를 확인하세요. 기본 포트는 `3030`이며 `FUSEKI_PORT`를 바꿨다면 `DCAI_FUSEKI_DATASET_URL`도 맞춰야 합니다.

### 3. 프런트엔드 실행

```bash
cd frontend
npm install
npm run dev
```

터미널에 표시된 로컬 주소로 접속합니다. `/`에서 복구 운영 채팅, `/recovery-queue`에서 사고 대기 목록을 사용할 수 있습니다.

### 4. 사고 흐름 확인

1. **“지금 시급한 케이스 뭐야?”**를 입력하고 표에서 사고 ID를 눌러 상세를 엽니다.
2. **“UPS 장애 사례에서 INC-001은 어디에서 막혔어?”**, **“왜 1시간 지연됐어?”**를 이어서 묻고 런북·검증·작업지시 인용을 각각 열어 봅니다.
3. **“지금은 복구해도 돼?”**를 입력해 복구 차단 판단, 검증 실패 기록, 서명 대기를 확인합니다. 최신 데모 데이터에서 통과한 재검증 결과와 완료된 서명은 확인할 수 없습니다.
4. **Recovery Replay** 또는 `/recovery-replay`에서 **Play full scenario**를 누릅니다. 수리 완료 당시 A/B 검증 실패 → 재검증 통과 → 서명 완료 → 경보 해소와 전원 안정성 확인 → 최종 승인 기록까지 재생됩니다. 각 단계의 한국어 판단과 근거 설명이 함께 바뀝니다. 시점별 스냅샷은 로컬 읽기 전용 API에서 오며 기존 사고 그래프에 기록을 쓰지 않습니다.

기본 MVP에는 최종 검증 누락 `INC-GEN-SCN-20260611`, 냉각 의존성 `INC-GEN-SCN-20260613`, 검증 증거 충돌 `INC-GEN-SCN-20260616`이 포함됩니다. [합성 시나리오와 검증 근거](docs/10_operational_case_study.md)

모델 답변도 비교하려면 화면에서 **Export Codex prompt**를 누른 뒤 로그인된 Codex CLI로 내보낸 파일을 실행합니다.

```bash
codex exec --ephemeral --sandbox read-only - < recovery-runbook-prompt.txt
```

## UPS 사고 수집 시뮬레이션

저장소 루트에서 시뮬레이터를 시작하고, 별도 터미널에서 같은 API를 바라보는 프런트엔드를 실행합니다. 기본 데모와 시뮬레이션은 서로 다른 Fuseki 데이터셋을 사용합니다.

```bash
docker compose -p dcai-ups-normal -f compose.ups-simulation.yml up -d

cd frontend
VITE_SEMANTIC_API_BASE_URL=http://127.0.0.1:18082 npm run dev -- --port 5176
```

첫 UPS 경보가 반영되면 채팅에 **“INC-001 지금은 복구해도 돼?”**를 입력합니다. 이후 다른 터미널에서 다음 명령을 한 번씩 실행하고, 매번 번호를 생략해 같은 질문을 다시 보냅니다. 답변의 기록 ID를 누르면 오른쪽 패널에서 출처와 기록 시각을 볼 수 있습니다.

```bash
curl -fsS http://127.0.0.1:18082/semantic/ups-simulation
curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' \
  http://127.0.0.1:18082/semantic/ups-simulation/advance
```

수집 중단을 보려면 정상 실행을 `docker compose -p dcai-ups-normal -f compose.ups-simulation.yml down`으로 종료하고, `UPS_SCENARIO=validation-outage docker compose -p dcai-ups-outage -f compose.ups-simulation.yml up -d`로 별도 실행합니다. 시설 검증 원천이 끊기면 수리 완료 기록은 남아 있고, 허용 시간이 지나면 최신 검증 상태를 확인할 수 없다고 표시합니다. 재개 단계에서는 대기 중인 재검증 결과가 반영됩니다. 자동 진행은 새 프로젝트를 시작할 때 `UPS_MODE=automatic`으로 선택할 수 있습니다.

Compose 프로젝트별 볼륨에 진행 위치를 저장하므로, 같은 프로젝트를 다시 시작하면 이전 단계에서 이어집니다. 처음부터 확인할 때는 새 프로젝트 이름을 사용합니다. [수집 시뮬레이션 설계](docs/01_architecture.md#4-ups-사고의-시간차-수집)

## 사고 조회 장애 진단

Kotlin API 응답은 `/health/live`, Fuseki 조회 준비 상태는 `/health/ready`에서 확인합니다. 채팅의 **Request ID**로 API 완료 로그와 Fuseki 호출 로그를 찾을 수 있습니다. 상태 확인 명령, 장애 재현 결과와 부하 기준선은 [검증과 운영 진단](docs/06_verification_plan.md#장애-진단과-부하-측정)에 있습니다.

## 검증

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

## 문서

- [시스템 설계](docs/01_architecture.md) · 현재 구성과 다음 수집 시뮬레이션의 기준
- [API 계약](docs/04_api.md) · 실제 HTTP 경로와 쿼리 경계
- [검증과 운영 진단](docs/06_verification_plan.md) · 테스트 방법, 장애 재현, 로컬 부하 기준선
- [Kubernetes 시험](docs/06_verification_plan.md#공유-리비전과-kubernetes) · 두 조회 API의 리비전 일관성과 Pod 교체 측정
- [구현 근거](docs/capability_truth_ledger.md) · 기능별 코드와 검증 자료
