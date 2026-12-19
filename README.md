# Data Center Recovery Workbench

데이터센터 사고의 **복구가 왜 막혔는지, 지금 복구를 검토할 수 있는지, 누가 무엇을 확인해야 하는지** 원본 기록과 런북으로 보여주는 로컬 포트폴리오 프로젝트입니다.

대표 사례는 **UPS 고장으로 GPU 랙 이중 전원 상실**입니다. GPU Hall A에서 A측 UPS 출력이 끊기면서 랙 4개가 B측 전원에만 의존합니다. 서버는 계속 동작합니다. 이 합성 사례(`INC-001`)의 복구 재생에서는 수리 완료 → 랙의 A/B 전원 재검증 → 작업지시 서명 → 경보 해소와 안정성 확인 → 정상 운영 복귀 승인에 이르는 판단과 근거를 나란히 볼 수 있습니다.

![INC-001 재생 화면에서 서명이 완료됐지만 운영 차단 요인이 남아 있는 상태와 오른쪽 서명 원문](docs/assets/recovery-replay-preview.jpg)

복구 운영 채팅에서는 **검증 단계 경과 2시간, 데모 런북 기준 초과 1시간**을 확인할 수 있습니다. A측 입력이 공급되지 않아 검증이 보류됐습니다. 기준은 런북 `RB-UPS-RECOVERY-001` v1.0.0 §2에서, 실제 지연 사유는 검증 로그 `VAL-001`과 작업지시 `WO-001`에서 가져옵니다. [채팅과 런북 근거](docs/assets/recovery-chat-preview.jpg) · [최종 승인 단계](docs/assets/recovery-replay-approved.jpg)

[복구 대기 목록](docs/assets/dashboard-preview.jpg) · [사고 상세](docs/assets/follow-up-detail-preview.jpg) · [모바일 대기 목록](docs/assets/dashboard-mobile-preview.jpg) · [캡처 재현 조건](docs/assets/README.md)

## 전체 흐름과 구현 상태

| 흐름 | 현재 로컬 데모 | 목표 설계 |
| --- | --- | --- |
| 사고 조회 | 대화와 복구 대기 목록에서 사고를 찾고 상세 화면을 엽니다. | 조회 중인 사고와 근거 상태를 같은 형식으로 표시합니다. |
| 차단·지연 확인 | 기록된 경과·지연, 적용 런북과 지연 사유를 따로 인용합니다. 오른쪽 패널에서 원문을 볼 수 있습니다. | 판단 시각과 정책 버전, 확인되지 않은 근거의 상태를 공통 조회 응답에 담습니다. |
| 재검증·서명 | 기본 조회에서 검증 결과와 작업지시 상태를 봅니다. `INC-001` 재생에서는 A측 무전원으로 실패한 검증, 통과한 재검증, 해당 결과에 대한 서명을 차례로 확인합니다. | 실제 조회 흐름에도 검증과 서명의 관계를 공통 모델로 적용합니다. |
| 복구 판단 | `INC-001` 재생에서 백엔드가 조건별 판단과 승인 기록을 구분해 반환합니다. | 기본 사고 조회와 대화도 재생과 동일한 구조의 판단 응답을 사용합니다. |

메뉴·버튼·항목명은 영어로 표시합니다. 채팅과 재생에 표시되는 질문, 상태 값, 대응 설명과 데모 근거는 한국어로 제공합니다. 오른쪽 근거 패널에서 **Original text**를 펼치면 출처 원문을 확인할 수 있습니다. 재검증·서명 전후 비교 기준은 [통합 설계서](docs/15_recovery_runbook_rag_design.md)에 있습니다.

## 로컬에서 실행하기

Docker와 Node.js/npm이 필요합니다. 저장소 루트에서 시작합니다.

### 1. Fuseki와 합성 데이터 준비

```bash
docker compose up fuseki
```

기본 MVP 사고 세 건을 생성하고 그래프에 반영합니다.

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

Kotlin 서비스는 컨테이너 내부의 `127.0.0.1:18080`에서 실행되고, 전달 컨테이너를 통해 호스트의 `127.0.0.1:18080`에서 접근할 수 있습니다. `503 graph-unavailable`이 표시되면 오류의 Fuseki URL과 실제 게시 포트를 확인하세요. 기본 포트는 `3030`이며 `FUSEKI_PORT`를 바꿨다면 `DCAI_FUSEKI_DATASET_URL`도 맞춰야 합니다.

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

## 사고 조회 장애 진단

Kotlin API 응답은 `/health/live`, Fuseki 조회 준비 상태는 `/health/ready`에서 확인합니다. 채팅의 **Request ID**로 API 완료 로그와 Fuseki 호출 로그를 찾을 수 있습니다. 상태 확인 경로, 부하 측정 명령과 로컬 기준선은 [장애 진단 설계서](docs/16_recovery_observability_design.md#7-로컬-실행과-검증-기록)에 있습니다.

## 데이터 흐름과 검증

```text
합성 운영 기록 → Kotlin 입력 모델 → RDF 정규화·출처 연결
  → SHACL 검증 → Fuseki/TDB2 관리 그래프
  → 복구 판단·직접 의존성 조회 → 제한된 Kotlin API → React 화면
```

기록에서 정규화한 설비·이벤트·증거와 원천 기록 ID를 연결합니다. SHACL과 출처 검증을 통과하면 Fuseki의 관리 그래프에 반영합니다. Kotlin API가 허용된 SPARQL 조회 결과를 전달하며, 현재 추론에서 다루는 의존성은 직접 연결입니다. 허용된 조치 요청은 로컬 감사 기록을 남깁니다. [구현 근거](docs/capability_truth_ledger.md) · [Semantic API](docs/04_api.md)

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

검증 범위에는 데이터 변환, 상태 규칙, RDF·SHACL·SPARQL, API, 프런트엔드 단위 테스트와 빌드가 포함됩니다. 실제 설비나 고객 데이터 연결, 운영 인증·권한, 외부 작업지시 변경 및 운영 배포는 별도 범위입니다. [검증 계획](docs/06_verification_plan.md) · [현재 제약](docs/current_limitations.md) · [운영 배포 과제](docs/09_production_rollout.md)

## 문서

- [통합 설계서](docs/15_recovery_runbook_rag_design.md)
- [사고 조회 관측·장애 진단 구현 설계서](docs/16_recovery_observability_design.md)
- [기존 아키텍처](docs/01_architecture.md) · [기존 UI 명세](docs/05_ui_spec.md)
- [합성 운영 가정](docs/00_project_brief.md) · [구현 이력](docs/ontology-native/README.md)
