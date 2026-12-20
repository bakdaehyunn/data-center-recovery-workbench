# Data Center Recovery Workbench

데이터센터 장애 대응 중 **정상 운영으로 복귀할 수 있는지**를 사고 기록과 런북으로 확인하고, 남은 작업과 판단 근거를 다음 근무조에 인계하는 시스템입니다.

대표 합성 시나리오로 **UPS A 출력 상실**을 재현했습니다. GPU Hall A의 랙 4개가 B측 전원으로 계속 가동되는 상황에서, 운영자가 **랙 전원 재검증, 작업지시 서명, 경보 해소, 전원 안정성 확인**을 거쳐 언제 정상 운영 복귀를 승인할 수 있는지 검증했습니다.

## UPS 장애 대응 흐름

1. **Recovery Chat**에서 “INC-001 지금은 복구해도 돼?”라고 묻습니다. 첫 A/B 전원 검증이 실패한 시점에는 복구 차단과 시설 전기팀의 재검증이 표시됩니다.
2. 답변의 `VAL-001`을 누르면 오른쪽 패널에서 검증 기록과 원문을 확인할 수 있습니다. 경보 해소 기록은 UPS 상태를 보여줍니다. 랙 전원이 관찰 기간 동안 안정적이었는지는 별도 기록으로 확인하고, 그 기록이 들어올 때까지 복구 차단을 유지합니다.
3. **Open handoff**로 같은 판단 시점의 **Shift Handoff**를 엽니다. **Copy handoff**로 다음 확인, 담당 역할, 판단 시각과 근거 ID를 교대 일지에 복사합니다.

[![Shift Handoff의 복구 차단 상태와 오른쪽 검증 원문](docs/assets/follow-up-detail-preview.jpg)](docs/assets/follow-up-detail-preview.jpg)

[채팅과 근거 패널](docs/assets/recovery-chat-preview.jpg) · [복구 대기 목록](docs/assets/dashboard-preview.jpg) · [최종 승인 재생](docs/assets/recovery-replay-approved.jpg) · [캡처 재현 조건](docs/assets/README.md)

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

1. **Recovery Chat**에서 UPS 예시를 선택하거나 “INC-001 지금은 복구해도 돼?”를 입력합니다. 답변에서 기록 ID를 눌러 근거를 확인합니다.
2. **Open handoff**를 누르면 같은 시점의 **Shift Handoff**가 열립니다. **Copy handoff**로 상태·다음 확인·담당 역할·근거 ID를 교대 일지에 복사할 수 있습니다. **Recovery Queue**에서 사고를 열면 그 시점의 최신 판단을 볼 수 있습니다.
3. 아래 명령을 한 번씩 실행한 뒤 같은 질문을 다시 보내거나 사고 상세를 새로고침합니다. 검증 실패 → 재검증 통과 → Site Reliability 서명 → 경보 해소 및 안정성 확인 → 승인 기록을 확인할 수 있습니다.

```bash
curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' \
  http://127.0.0.1:18082/semantic/ups-simulation/advance
```

Compose 프로젝트별 볼륨에 진행 위치가 저장됩니다. 첫 장면부터 보려면 새 프로젝트 이름을 사용합니다. 다른 실행과 포트가 겹치면 `UPS_API_PORT`와 프런트엔드 API 주소를 함께 변경합니다. **Case Study → Recovery Replay**는 다섯 시점의 판단을 독립적으로 재생합니다. **Diagnostics**에는 그래프와 로컬 검토 화면이 있습니다.

## 기술 선택과 검증

Kotlin이 합성 운영 기록을 검증해 RDF로 변환하고, Fuseki/TDB2에 저장합니다. React 화면은 비공개 Kotlin API를 통해 사고와 런북을 조회합니다. 메뉴와 항목명은 영어로, 상태와 설명은 한국어로 표시하며 **Original text**로 출처 원문을 열 수 있습니다. [시스템 설계](docs/01_architecture.md)

- **Kubernetes**로 교대 관제 중 조회 API가 갑자기 종료되는 상황을 시험했습니다. Pod를 강제 종료했을 때 API 1개 구성은 60회 중 2회 실패했고, API 2개 구성은 60회 모두 성공했습니다. 두 API는 질문과 근거를 같은 리비전에서 읽습니다. [Pod 교체 측정](docs/06_verification_plan.md#pod-교체-측정-결과)
- **Fuseki 백업·복원**은 원본 볼륨을 잃은 상황을 재현했습니다. `INC-001`의 서명 직후 백업을 새 PVC에 복원한 재시험에서 두 API의 조회는 15.59초에 재개됐고, 누락된 두 이벤트를 재처리해 32.19초에 승인을 다시 확인했습니다. [새 PVC 복원 시험](docs/06_verification_plan.md#복원과-재처리-결과)
- **Redis**는 같은 사고의 상세·근거 조회가 두 API에 몰릴 때 쓰는 선택형 공유 캐시입니다. 합성 사고 13건을 섞은 시험에서 240건 중 206건이 캐시에 적중했습니다(85.8%). Redis 중단 중에는 Fuseki로 조회했고, 새 리비전에서는 새 재검증 근거를 확인했습니다. [앱 Redis 시험](docs/06_verification_plan.md#앱-redis-시험-결과)

측정은 단일 노드 kind에서 합성 데이터로 진행했습니다. 복구 판단과 근거의 기준 데이터는 Fuseki에 저장합니다.

### 추가 검증 환경

- **검증 원천 중단.** 새 Compose 프로젝트에서 `UPS_SCENARIO=validation-outage`로 시작합니다. `UPS_MODE=automatic`으로 자동 진행을 선택할 수 있습니다. [시뮬레이션 설계](docs/01_architecture.md#4-ups-사고의-시간차-수집)
- **외부 UPS 경보 수신.** 별도 테스트 송신기가 HTTP로 경보 활성·해소를 전달합니다. 경보 해소 후에도 전원 안정성이 확인될 때까지 복구 차단이 유지됩니다. [kind에서 재현하기](docs/06_verification_plan.md#외부-ups-경보-수신)
- **혼합 사고와 런북 시험.** 별도 Fuseki 데이터셋에 냉각·검증 누락·증거 충돌 합성 사례를 적재하고 검증합니다. [혼합 데이터 실행](docs/10_operational_case_study.md#별도-합성-데이터-실행)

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

- [시스템 설계](docs/01_architecture.md) · 수집·복구 판단·교대 인수인계 설계
- [API 계약](docs/04_api.md) · 실제 HTTP 경로와 쿼리 경계
- [검증과 운영 진단](docs/06_verification_plan.md) · 테스트 방법, 장애 재현, 로컬 부하 기준선
- [Kubernetes 시험](docs/06_verification_plan.md#공유-리비전과-kubernetes) · 두 조회 API의 리비전 일관성과 Pod 교체 측정
- [구현 근거](docs/capability_truth_ledger.md) · 기능별 코드와 검증 자료
