# 검증과 운영 진단

저장소 루트에서 실행합니다. 설계와 구현 범위의 기준은 [시스템 설계](01_architecture.md)입니다.

## Frontend

```bash
cd frontend
npm test
npm run lint
npm run build
```

These checks cover current unit contracts, feature-boundary lint rules, and
TypeScript/Vite production compilation. They are not browser E2E tests or an
accessibility certification.

## Semantic service

```bash
docker run --rm \
  -v "$PWD":/workspace \
  -w /workspace/semantic-service \
  gradle:8.10.2-jdk17 \
  gradle --no-daemon test
```

The suite covers contract loading, query ownership, DTO shaping, private route
handling, source mapping, SHACL/provenance gates, deterministic scenario
generation, reasoning, governed local actions, and injected write rollback.
`RecordedSourceScenarioGeneratorTest.publicPortfolioScenariosExistAndReachTheirDocumentedReasoningFindings`
checks the three public scenario IDs through promotion and expected finding
types. `QueryContractRegistryTest` checks manifest/registry/frontend ownership
agreement.

## SPARQL parsing

아래 선택 검증에는 Python 환경에 `rdflib`가 필요합니다.

```bash
python3 queries/validate_sparql.py
```

This parses all executable `.rq` files and rejects update operations. It does
not benchmark Fuseki query latency.

## RDF parsing and SHACL

The Gradle suite is the authoritative executable SHACL check for representative
valid and invalid source, canonical, reasoning, action, and governance models.
저장소의 Turtle 파일도 아래 명령으로 파싱할 수 있습니다.

```bash
python3 - <<'PY'
from pathlib import Path
from rdflib import Graph

for path in sorted(Path('.').glob('**/*.ttl')):
    if '.git' not in path.parts:
        Graph().parse(path, format='turtle')
print('all Turtle artifacts parsed')
PY
```

## 시간차 수집 검증

| 시험 | 통과 조건 |
| --- | --- |
| 시간차 정상 입력 | 채팅과 사고 상세에서 같은 리비전의 판단이 표시되고 오른쪽 인용이 현재 검증·서명·운영 확인·승인을 가리킨다. |
| 검증 원천 중단·재개 | 수리 완료 기록을 유지하면서 최신 검증 상태를 확인 불가로 표시한다. 재개 후 새 질문에는 신규 근거가 표시되고, 이전 답변은 당시 결과를 유지한다. |
| 중복·역순·충돌 | 중복이 한 건으로 남고, 구버전은 최신 결과를 덮지 않는다. 동일 키 내용 충돌은 격리돼 판단을 보류한다. |
| 반영 실패·프로세스 재시작 | 조회 결과가 서로 다른 리비전을 섞지 않는다. 처리 위치와 게시 상태를 확인하고, 같은 이벤트를 다시 적용해도 단일 결과가 유지된다. |

브라우저에서 정상 수집의 재검증·서명·경보 해소·최종 승인과 오른쪽 인용을 확인했다. 검증 원천 중단 시에는 먼저 도착한 승인 기록을 유효한 승인으로 표시하지 않았고, 재개 뒤 수신 시각이 기록된 재검증 근거와 승인을 확인했다. 자동 진행도 마지막 승인에 도달했다. 격리된 Fuseki를 중단해 반영을 실패시킨 뒤 재시도했으며, Kotlin 프로세스를 재시작해 같은 단계에서 다음 단계로 이어지는 것을 확인했다.


## 교대 인수인계와 메뉴 검증

기본 UPS 시나리오와 기존 혼합 데이터 회귀를 별도로 검증한다.

| 검증 | 통과 기준 |
| --- | --- |
| 진입과 메뉴 | 시작 화면은 Recovery Chat이다. 사고 목록에서 UPS 사례의 제목과 상태를 읽고 상세 **Shift Handoff**를 열 수 있다. Replay는 Case Study, Review Inbox와 Platform Status는 Diagnostics에서 접근 가능하다. 기존 직접 링크도 작동한다. 모바일 메뉴와 키보드에서도 같은 경로를 사용할 수 있다. |
| 단계별 인계 | 실패 → 재검증 통과 → 서명 완료 → 경보 해소 → 안정성 확인 → 최종 승인 순서로 재생한다. 실제 미결 항목과 기록에 있는 담당 역할만 표시하고, 완료한 조건은 다음 할 일에서 빠진다. 경보 해소만 게시된 구간에서 복구 차단이 유지된다. |
| 근거와 복사 | 채팅과 상세에서 같은 리비전의 판단을 읽고 오른쪽 패널에서 기록·문서 버전·원문을 확인한다. 패널을 닫아도 대화가 유지된다. 복사한 텍스트에서 사고·리비전·시각·미결 사항·담당 역할·근거 ID를 대조한다. 과거 링크 만료 시 현재 판단과 예전 인계가 섞이지 않는다. |
| 원천 중단과 미확인 | 정상 승인 뒤 경보 원천을 끊거나 충돌시킨다. 같은 리비전이어도 현재 판단과 복사 텍스트에 유보 상태를 표시한다. 담당, 차단 원인, 원천 시간, 위험 추정치가 빠진 사례를 함께 확인한다. 화면 출력으로 값을 만들어 채우지 않는다. |
| 목록 지표와 데이터 범위 | 필터 적용 시 표시 건수와 실제 활성 상태를 구분한다. 차단과 판단 유보를 섞지 않고, 우선순위 미기록을 0건의 확정 판단처럼 표시하지 않는다. 포트폴리오 기본 실행에서는 UPS 사고를 보여 주고, 별도 혼합 데이터 실행에서는 기존 냉각·검증 충돌·부하용 사고를 조회할 수 있다. |
| README | 새 로컬 환경에서 첫 실행 안내대로 사고 상세를 열고 **Shift Handoff**까지 도달한다. 최종 캡처의 메뉴와 내용이 현재 빌드와 일치한다. |

### 교대 인수인계 시험 결과

- 별도 Compose의 `INC-001`에서 검증 실패부터 최종 승인까지 진행했다. 채팅의 **Open handoff**로 같은 시점의 인수인계를 열고 오른쪽에서 `VAL-001` 원문을 확인했다. 클립보드에 시각·리비전·담당 역할·근거 ID를 확인했고, 새 단계를 게시한 후 이전 로컬 링크를 열면 기준 시점 조회 불가와 최신 사고 진입 링크가 표시됐다.
- kind의 실제 HTTP 경보 시험에서 `CLEARED` 뒤에도 전원 안정성 확인이 남았다. 승인 게시 이후 15초 넘게 heartbeat를 끊고 **Copy handoff**를 사용하자 같은 리비전에서도 화면과 복사 텍스트가 복구 판단 유보로 바뀌었다.
- UPS 기본 목록에는 1건, 별도 혼합 데이터에는 52건이 표시됐다. 혼합 데이터에서 냉각 사고 상세와 작업지시 두 건, **Review Inbox**와 **Platform Status** 진입 경로를 확인했다. 혼합 환경의 `semanticPlatformStatus`는 처음에 약 5초 후 `503`을 반환했다. 사고·자산·출처 집계의 독립 패턴을 `UNION`으로 분리해 중간 결과의 곱집합을 제거했다. 같은 데이터셋에서 새 API로 3회 조회해 모두 `200`과 동일한 집계(사고 52건, 자산 54건)를 확인했다. 응답 시간은 약 21~128ms였다. `semanticPromotionReviewQueue`는 동시 조회에서 일시적으로 제한을 넘긴 뒤 단독 조회에서 `200`을 반환했다.
- 데스크톱과 모바일에서 메뉴를 확인하고 README 연결 캡처를 갱신했다. 프런트엔드 테스트 34개, 린트와 프로덕션 빌드가 통과했다.


## 장애 진단과 부하 측정

Kotlin API와 Fuseki를 [README의 로컬 실행 절차](../README.md#로컬에서-실행하기)대로 실행한 뒤, 서비스 외부에서 아래 두 주소를 확인한다. 로컬 API 포트를 바꿨다면 URL을 맞춘다.

```bash
curl -i --max-time 3 http://127.0.0.1:18080/health/live
curl -i --max-time 3 http://127.0.0.1:18080/health/ready
```

트래픽 측정은 한 번의 예열 후 동시성별로 세 라운드를 수행한다. 스크립트는 채팅의 읽기 순서에 맞춰 대기 목록·상세를 병렬 조회한 뒤 타임라인·근거를 병렬 조회한다. 각 질문의 상호작용 ID를 저장해 API 로그와 결합한다. 결과에서 `interactionP95Ms`는 이 읽기 흐름의 시간이며, 브라우저 렌더링과 오른쪽 패널의 별도 요청 시간은 포함하지 않는다.

```bash
python3 scripts/measure_recovery_reads.py --save /tmp/recovery-samples.json
docker logs dcai-semantic-demo > /tmp/recovery-api.log 2>&1
python3 scripts/measure_recovery_reads.py \
  --samples /tmp/recovery-samples.json --logs /tmp/recovery-api.log
```

`docker logs`에는 실제 API 컨테이너 이름을 사용한다. `matchedHttpLogs`가 발행된 HTTP 요청 수보다 적으면 Kotlin에서 완료 로그를 찾지 못한 요청을 분리해 살펴본다. 이 차이만으로 어느 전달 구간이 문제인지 확정할 수는 없다.

### 장애 재현 결과

- Kotlin API를 중단하자 외부 상태 확인의 연결이 실패했다. 채팅은 상호작용 ID와 확인 불가 안내를 표시했고, API 재시작 뒤 같은 질문의 **Retry**에서 복구 상태와 검증 근거를 다시 조회했다.
- Fuseki를 중단한 동안 `live`는 성공했고, `ready`는 연결 실패로 응답했다. 채팅과 오른쪽 패널은 실패한 조회를 안내했고, Fuseki가 돌아온 뒤 각각 재시도에 성공했다.
- 테스트 HTTP 서버가 응답 헤더와 본문의 일부만 보내고 지연되면 조회가 제한 시간에 종료됨을 자동 검증했다. 별도의 격리된 Fuseki에 통과 검증 기록을 추가했을 때 새 질문에서 신규 기록을 인용했고, 이전 답변은 당시 상태로 남았다.

### 로컬 기준선

React 개발 서버와 같은 환경에서 연결한 Kotlin·Fuseki Docker 구성, 로컬 포트 전달, 합성 `INC-001`을 사용한 한 차례 측정이다.

| 동시 조회 | 질문 표본 | HTTP 발행 / 실패 | 읽기 흐름 p95 | HTTP p95 | Fuseki p95 | 질문당 Fuseki 호출 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 12 / 0 | 392 ms | 329 ms | 325 ms | 4.00 |
| 10 | 30 | 120 / 0 | 1,054 ms | 736 ms | 663 ms | 4.00 |
| 30 | 90 | 358 / 1 | 2,876 ms | 2,260 ms | 632 ms | 3.97 |

동시 30개에서 실패한 한 요청은 HTTP 응답과 Kotlin 완료 로그가 없었다. 측정된 Fuseki 시간 초과는 0건이다. 표본과 환경이 제한된 기준선이므로 실제 운영 목표와 용량을 정할 때는 반복 실행이 필요하다.

## 검증 결과 해석

이 문서의 자동화와 브라우저 실험은 로컬 합성 입력 기준입니다. 브라우저에서 장애 시나리오를 확인했으며, 자동으로 실행되는 전체 브라우저 E2E 묶음과 실제 운영 환경 검증은 별도 범위입니다. 설비 연동, 도메인 정책 검증, 운영 SLO와 업무 효과는 현장 검증으로 판단합니다.

## 공유 리비전과 Kubernetes

로컬 kind 시험은 24시간 관제에서 조회 API가 교체되는 동안 `INC-001`의 판단과 근거가 계속 같은 리비전에서 제공되는지 확인한다. 단일 노드 시험이며 Fuseki는 한 Pod와 하나의 볼륨을 사용한다. 배포는 Kubernetes 1.29 이상의 네이티브 사이드카와 기본 StorageClass를 사용한다. Fuseki Basic 인증은 격리된 로컬 시험 환경에 적용한다. [시스템 설계](01_architecture.md#다중-api의-공유-리비전-설계)

저장소 루트에서 별도 kind 클러스터를 준비하고 이미지와 자격 증명을 넣는다.

```bash
kind create cluster --name dcai-ups
kubectl config use-context kind-dcai-ups
kubectl create namespace dcai-ups-revisions
docker build -t dcai-ups-semantic:local -f semantic-service/Dockerfile .
kind load docker-image --name dcai-ups dcai-ups-semantic:local

ups_credentials=$(mktemp -d)
chmod 700 "$ups_credentials"
for role in reader writer; do
  openssl rand -hex 24 | tr -d '\n' > "$ups_credentials/$role"
  printf '%s: %s\n' "$role" "$(cat "$ups_credentials/$role")" >> "$ups_credentials/users"
  kubectl -n dcai-ups-revisions create secret generic "ups-fuseki-$role" \
    --from-file="password=$ups_credentials/$role"
done
kubectl -n dcai-ups-revisions create secret generic ups-fuseki-users \
  --from-file="users=$ups_credentials/users"
rm "$ups_credentials/reader" "$ups_credentials/writer" "$ups_credentials/users"
rmdir "$ups_credentials"

kubectl apply -k deploy/ups-kubernetes
kubectl -n dcai-ups-revisions rollout status deployment/ups-api --timeout=120s
```

브라우저 시험에서 조회 Service와 수집기에 연결하는 포트 포워드는 별도 터미널에서 각각 실행한다. UI는 `frontend`에서 `VITE_SEMANTIC_API_BASE_URL=http://127.0.0.1:18082 npm run dev`로 실행한다. 수집 단계는 **Recovery Chat**에서 “INC-001 지금 복구해도 돼?”를 다시 물어 확인한다. 이전 답변에서 근거를 열어 그 시점의 기록이 표시되는지 비교한다.

```bash
kubectl -n dcai-ups-revisions port-forward svc/ups-api 18082:18081
kubectl -n dcai-ups-revisions port-forward pod/ups-writer-0 18083:18080
curl -fsS -X POST -H 'X-UPS-Simulation-Control: advance' \
  http://127.0.0.1:18083/semantic/ups-simulation/advance
```

정상 흐름을 자동 검증하려면 새 데이터셋에서 두 조회 Pod 각각에 포트 포워드를 열고 `python3 scripts/check_ups_shared_revisions.py verify WRITER_URL API_POD_1_URL API_POD_2_URL`를 실행한다. 중단 흐름은 별도의 빈 데이터셋에 수집기 `DCAI_UPS_SIMULATION=validation-outage`를 적용하고 `--scenario validation-outage`로 확인한다. 활성 체크포인트는 시나리오와 입력 버전에 묶인다.

교체 중 측정에는 클러스터 내부 Service 주소를 사용한다. 로컬 포트 포워드는 특정 Pod 연결을 유지하므로 Service의 Pod 전환을 측정할 때는 클러스터 안에서 다음 명령을 실행한다.

```bash
kubectl -n dcai-ups-revisions run ups-probe --image=python:3.12-slim --restart=Never --command -- sleep 3600
kubectl -n dcai-ups-revisions wait --for=condition=Ready pod/ups-probe --timeout=90s
kubectl -n dcai-ups-revisions exec -i ups-probe -- \
  python - probe http://ups-api:18081 --seconds 60 < scripts/check_ups_shared_revisions.py
```

측정 시작 30초 뒤 다른 터미널에서 시험용 API Pod 한 개를 `kubectl -n dcai-ups-revisions delete pod <api-pod> --grace-period=0 --force`로 삭제하거나 `kubectl -n dcai-ups-revisions rollout restart deployment/ups-api`를 실행한다. 조회 1개와 2개 구성에 같은 절차를 적용하고 다음 시험 전에는 모든 Pod의 준비 상태를 확인한다. 출력에는 표본별 리비전과 Pod, HTTP 실패·타임아웃 건수, 마지막까지 복구되지 않은 구간이 포함된다.

정상 6개, 검증 원천 중단 8개 리비전을 두 API Pod에서 각각 비교했다. 원천이 끊긴 동안에는 승인 기록이 먼저 도착해도 판단을 유보했고 재연결 후 유효한 재검증을 받자 승인 기록을 표시했다. 브라우저에서 답변과 자동으로 열린 패널의 리비전이 일치했고, 새 답변이 나온 뒤에도 이전 재검증 원문을 열 수 있었다. 패널을 닫은 뒤 대화가 유지됐다.

게시 실패 시 활성 리비전과 체크포인트가 유지되고 재시도에서 근거가 중복되지 않았다. 게시 성공 응답을 유실시켰을 때는 수집기가 활성 리비전을 다시 확인한 뒤 다음 단계로 진행했다. 수집기 교체 후 미게시 그래프가 정리됐고, 만료된 리비전은 `409`를 반환했다. Fuseki 중단 중 API는 생존 상태를 유지하면서 조회 불가를 반환했고, Fuseki 재기동 후 같은 볼륨에서 게시 상태를 읽었다.

### Pod 교체 측정 결과

단일 노드 kind에서 승인까지 진행한 `INC-001`의 판단과 근거를 내부 Service로 초당 한 번씩 조회했다. 구성과 교체 방법별로 60회씩 측정했다.

| 조회 API Pod 수 | 교체 방식 | 조회 성공 | 실패 | 관측 중단 |
| ---: | --- | ---: | ---: | ---: |
| 1 | 강제 종료 | 58 / 60 | 연결 오류 2건 | 2초 |
| 2 | 강제 종료 | 60 / 60 | 0건 | 0초 |
| 1 | 롤링 교체 | 60 / 60 | 0건 | 0초 |
| 2 | 롤링 교체 | 60 / 60 | 0건 | 0초 |

네 시험에서 리비전 불일치와 타임아웃은 0건이었다. 롤링 교체에서는 `maxSurge: 1`이 새 Pod를 먼저 띄웠고, 예고 없는 종료에서는 두 번째 Pod가 조회를 이어갔다. 중단 시간은 1초 간격 표본에서 관측한 값이다.

## Fuseki 새 PVC 복원 시험

전용 kind 클러스터에 `dcai-ups-semantic:local` 이미지를 로드한 뒤 저장소 루트에서 실행한다. 시험은 지정한 접두어로 두 새 네임스페이스를 만든다. 원본 PVC는 격리해 남기고 백업과 측정 결과는 호스트의 새 디렉터리에 보관한다. 기존 네임스페이스나 백업 디렉터리를 사용하려 하면 실행이 중단된다. [백업·복원 설계](01_architecture.md#fuseki-백업과-새-볼륨-복원)

```bash
python3 scripts/verify_fuseki_restore.py \
  --kubeconfig /path/to/kind-kubeconfig \
  --prefix dcai-ups-restore \
  --output /tmp/dcai-ups-restore-artifacts
```

`signed.nq.gz`는 서명 직후 데이터셋 백업이다. `backup.json`에는 체크섬, 입력 지문, 이미지 식별자, 활성 리비전과 체크포인트를 남긴다. `result.json`에는 두 볼륨 식별자, 적재 시간, 조회 재개 시간과 승인 재처리 시간을 남긴다. 복원된 Fuseki의 메타데이터와 필수 그래프를 직접 검증한 뒤 조회 API와 수집기를 띄운다.

### 복원과 재처리 결과

서로 다른 PVC와 PV를 사용해 복원했다. 복원 직후 두 API Pod가 원본의 서명 직후 리비전에서 `VAL-001-RERUN`과 `WO-001-SIGNOFF`를 반환했고, 운영 확인 대기로 복구 차단을 유지했다. 빠진 이벤트는 백업 이후의 두 건이었다. `EVIDENCE-001-CLEAR` 재처리 후에는 검토 가능·승인 대기였고, 그 지점에 수집기를 재시작해 단계가 유지되는지 확인했다. `APPROVAL-001` 재처리 후에는 두 Pod의 승인과 근거가 장애 직전 기준과 일치했고, 누락과 중복은 0건이었다. 브라우저에서 승인 원문을 열어 세 근거 ID를 확인했다.

백업과 원천 파일의 변경된 복사본은 체크섬 검사에서 거부됐다. 조회·승인 시간의 시작점은 원본 수집기와 Fuseki가 중지되어 원본 조회를 사용할 수 없게 된 시각이다. 조회 시간에는 새 PVC 준비, 적재, Fuseki 및 API 기동, 두 Pod 검증이 포함된다. 승인 시간에는 그 이후의 두 이벤트 재처리와 중간 수집기 재시작 검증도 포함된다.

| 단일 노드 kind 시험 | N-Quads 적재 | 두 API에서 조회 재개 | 승인 재처리 완료 |
| --- | ---: | ---: | ---: |
| 첫 복원 · 적재 작업 Pod의 기본 종료 유예 | 0.73초 | 42.65초 | 60.34초 |
| 재시험 · 적재 프로세스 완료 후 작업 Pod 종료 유예 1초 | 0.73초 | 15.59초 | 32.19초 |

재시험에는 현재 스크립트 설정을 사용했다. 시나리오가 작아 적재 시간보다 Pod 준비와 교체 대기가 길었다. 두 측정은 합성 데이터로 수행했으며 운영 복원 목표를 의미하지 않는다.

### Redis 반복 조회 실험

교대조 여러 명이 같은 `INC-001` 상세와 근거를 여는 상황을 재현한다. 스크립트는 두 API Pod의 포트 포워드를 번갈아 사용한다. 매 표본에서 현재 리비전은 API로 확인하고, 해당 리비전의 대기 목록·상세·타임라인·근거 조회만 Redis 실험 대상으로 잡는다. 비교 실행 전용 캐시이며 앱이나 배포 설정에서 Redis 연결은 설정하지 않는다.

```bash
python3 -m venv /tmp/dcai-ups-redis-venv
/tmp/dcai-ups-redis-venv/bin/pip install redis
docker run --rm -d --name dcai-ups-redis-probe \
  -p 127.0.0.1:16379:6379 redis:7.4-alpine redis-server --save '' --appendonly no
/tmp/dcai-ups-redis-venv/bin/python scripts/probe_ups_redis_cache.py \
  http://127.0.0.1:18491 http://127.0.0.1:18492 --redis-url redis://127.0.0.1:16379
docker stop dcai-ups-redis-probe
```

위 URL은 복원 네임스페이스의 조회 Pod 두 개에 각각 `kubectl port-forward pod/<api-pod> <local-port>:18081`을 실행한 예다. 스크립트는 미적용·초기 캐시·예열 캐시에 같은 요청을 보내고, 기준 응답과 근거가 일치하는지 확인한다. 출력의 `queryRequests`는 API의 승인 질의 엔드포인트에 전달된 요청 수다. 리비전 확인에 쓰는 `snapshotRequests`는 별도로 집계한다.

복원한 `INC-001`의 승인 리비전 하나를 유지한 채, 동시성 8에서 조건별 대화 조회 40회를 실행했다. 각 조회는 같은 질의 네 개를 실행한다.

| 조건 | 조회 흐름 p95 | 승인 질의 API 호출 | Redis 적중 | 현재 리비전 확인 |
| --- | ---: | ---: | ---: | ---: |
| 캐시 미적용 | 519.6 ms | 160 | 0 | 40 |
| 빈 캐시에서 시작 | 237.9 ms | 31 | 129 | 40 |
| 예열된 캐시 | 52.6 ms | 0 | 160 | 40 |

두 API Pod의 판단과 조회 근거가 기준 응답과 일치했다. 빈 캐시 구간에는 같은 키에 동시 미스가 발생해 네 종류의 질의가 총 31회 실행됐다. 한 리비전에 같은 조회를 집중시킨 로컬 실험이므로 서로 다른 사고가 섞이거나 리비전이 자주 바뀌면 적중률도 달라진다. 앱에 통합하기 전에는 Redis 중단 시 Fuseki로 돌아가는 경로와 리비전 전환·복원 후 캐시 격리를 검증한다.

## 앱에서 Redis 검증

선택형 배포는 `deploy/ups-kubernetes-redis`에 있다. 기본 Kubernetes 배포의 조회 API에는 Redis 설정이 없다. Redis를 활성화할 때 조회 Pod의 `DCAI_REDIS_URL`과 `DCAI_REDIS_DATASET_GENERATION`을 지정한다. 같은 Fuseki를 읽는 Pod는 같은 세대를 사용하고, 새 볼륨에 복원했을 때에는 새 세대로 시작한다. 시험용 배포는 네임스페이스 이름을 세대로 사용한다. 같은 네임스페이스에서 복원하는 경우 별도 값을 지정한다.

kind에 최신 `dcai-ups-semantic:local` 이미지를 로드한 뒤 실행한다. 검증 스크립트는 새 네임스페이스에 기본 UPS 사고와 배경 사고 12건이 있는 합성 데이터셋을 만들고, 조회 Pod 두 개를 번갈아 사용한다.

```bash
python3 scripts/verify_ups_redis_cache.py \
  --kubeconfig /path/to/kind-kubeconfig \
  --namespace dcai-ups-cache-verify
```

검증은 사고별 상세·근거 조회의 `X-Query-Cache`를 집계한다. 배경 사고 12건은 고정이고 `INC-001`만 재검증 단계로 전환한다. 새 리비전에서는 먼저 Fuseki에서 새 검증 기록을 읽고, 두 번째 Pod가 그 리비전의 캐시를 공유하는지 확인한다. 이전 리비전을 명시적으로 요청하면 보존 기간 동안 이전 근거가 반환돼야 한다. Redis Pod를 내린 상태의 직접 조회와 재기동 후 적중을 검사한다. Redis가 예열된 상태에서 Fuseki를 내리면 보호된 조회가 `503`을 반환하는지도 확인한다.

### 앱 Redis 시험 결과

kind의 조회 API 두 Pod에서 합성 사고 13건을 섞었다. 동시성 6에서 사고 조회 120회를 보내고 회당 상세·근거 질의를 한 번씩 실행했다. 요청은 주로 세 사고에 집중했고 나머지 열 건도 포함했다. 캐시는 빈 상태에서 시작했다.

| 캐시 대상 질의 | 적중 | 미스 | 적중률 | 사고 조회 p95 |
| ---: | ---: | ---: | ---: | ---: |
| 240 | 206 | 34 | 85.8% | 474.9 ms |

- **Redis 중단과 재기동.** Redis를 0개로 축소한 동안 두 API 모두 `fallback`으로 동일한 근거를 반환했고 준비 검사도 통과했다. Redis를 다시 띄운 뒤 두 Pod가 캐시를 다시 공유했다.
- **리비전 교체.** 재검증을 게시한 직후 무지정 조회는 새 리비전에서 미스 후 `VAL-001-RERUN`을 반환했다. 다른 Pod는 동일한 결과에 적중했다. 이전 리비전을 명시하면 이전 근거만 반환했다.
- **Fuseki 중단.** Redis에 예열된 결과가 남아 있어도 두 API가 활성 리비전을 확인할 수 없자 조회에 `503`을 반환했다.

적중률은 이 시험의 사고 분포와 한 리비전을 유지한 시간에 따른 관측값이다. 위 p95는 앞 절의 단일 사고·클라이언트 측 비교 실험과 비교하는 값이 아니다. 앱 로그의 `dependencyCalls`는 개별 승인 질의의 Fuseki 실행 수이며, 별도의 리비전 확인은 이 수에 포함되지 않는다.


## 외부 UPS 경보 수신

GPU Hall A에서 UPS A 출력이 끊겨 영향받은 랙이 B측 전원만 쓰는 `INC-001`을 시험한다. 합성 시설감시 송신기가 JSON으로 경보 활성과 해소를 전송한다. 수리·A/B 재검증·Site Reliability 서명·전원 안정성 확인·승인은 기존 합성 일정으로 재생한다.

최신 의미 API 이미지를 kind에 로드한 뒤 새 네임스페이스에서 실행한다. 스크립트는 두 조회 API, Redis, 전용 Fuseki 볼륨을 만들고 수집기와 조회 Pod에 각각 루프백 포트 포워드를 연다.

```bash
docker build -t dcai-ups-semantic:local -f semantic-service/Dockerfile .
kind load docker-image dcai-ups-semantic:local --name <kind-cluster>
python3 scripts/verify_ups_alarm_ingress.py --kubeconfig <kind-kubeconfig> --namespace dcai-ups-alarm-trial
```

별도로 조작할 때에는 공유 수집기와 송신기에 동일한 `DCAI_UPS_ALARM_TOKEN`을 설정한다. 수집기에는 Secret으로 주입하고, 송신기는 기존 포트 포워드 주소를 사용한다. 다음 단계에 같은 상태 파일을 전달하면 이미 접수된 버전과 재전송할 원문이 유지된다. `--follow`는 명령을 실행한 뒤 5초마다 상태 확인을 전송하며, 후속 경보를 보낼 때에는 기존 송신 프로세스를 종료한 뒤 실행한다.

```bash
python3 scripts/send_ups_alarms.py active --url "$WRITER_URL" --state /tmp/ups-sender.json
python3 scripts/send_ups_alarms.py clear --url "$WRITER_URL" --state /tmp/ups-sender.json --follow
```

수동 모드는 `POST /semantic/ups-simulation/publish`에 `X-UPS-Simulation-Control: publish`를 보내 접수된 경보를 게시한다. 나머지 합성 기록은 기존 `/advance` 제어를 사용한다. 자동 모드는 수집기가 두 작업을 수행한다.

| 보낸 기록 또는 장애 | 확인 기준 |
| --- | --- |
| 활성 경보 접수 직후 응답 유실 | 재전송은 동일 접수 ID를 반환한다. 게시 전 수집기 재시작 뒤에도 근거는 한 건이다. |
| 버전 2 광고 후 송신 중단 | 두 API 모두 15초 뒤 판단을 유보한다. 상태 확인이 돌아와도 버전 2를 게시하기 전까지 유보한다. |
| 경보 해소와 안정성 확인 | 경보만 해소되면 차단, 안정성까지 확인하면 최종 승인 대기다. 승인 기록이 모든 근거를 참조할 때 양쪽 API가 같은 리비전과 승인 ID를 반환한다. |
| 늦은 중복 및 최신 버전 내용 충돌 | 하위 버전 재전송은 최신 경보를 변경하지 않는다. 내용 충돌은 `409`와 판단 유보로 이어진다. Redis가 같은 리비전의 결과를 적중시켜도 현재 판단은 유보된다. |

### 외부 경보 시험 결과

- 격리된 kind에서 조회 API 두 개가 같은 근거와 `APPROVAL-001`을 반환했다. 수집기를 재시작한 뒤 수동 게시 요청부터 두 API의 확인이 끝날 때까지 **350ms**가 걸렸다. 한 번 측정한 로컬 시험값이다.
- 최초 HTTP `202` 응답을 중간에서 끊었다. 재전송은 같은 접수 ID와 `200`을 받았고 중복 게시 근거는 **0건**이었다. 별도 시험에서는 버전 2를 먼저 게시한 뒤 처음 도착한 버전 1을 이력에 넣어도 최신 상태는 경보 해소로 유지됐다.
- 상태 확인이 15초 이상 끊겼을 때와 새 버전이 미게시 상태일 때 두 API가 현재 판단을 유보했다. 미등록 장비는 `422`로, 최신 버전 내용 충돌은 `409`로 격리됐다. 충돌 시 Redis 조회가 적중한 두 API 모두 판단을 유보했다.
- 경보 해소가 반영된 직후에는 복구가 차단됐다. 이후 전원 안정성 기록이 반영되면서 최종 승인 대기로 바뀌었고, 승인 기록이 게시된 후 `APPROVAL-001`을 표시했다.
- Playwright에서 Recovery Queue와 사고 상세, Recovery Chat을 열었다. 채팅에서 `INC-001 지금은 복구해도 돼?`를 입력해 승인 답변을 받고, 경보 인용을 눌러 오른쪽 패널에서 장비 ID·원천 버전·발생 시각·수신 시각·JSON 원문을 확인했다. 패널을 닫은 뒤에도 질문과 답변이 유지됐다.

## Recovery Chat의 운영 사실 검증

현재 UPS 복구 판정과 조건별 상태는 Kotlin이 확정한다. 모델이 유효한 인용 ID를 반환하더라도 자유 생성 문장은 출력하지 않는다.

| 입력 | 기대 결과 |
| --- | --- |
| 재검증 실패 + 실제 VAL-001 | 백엔드가 실패 및 기록된 사유를 표시 |
| 재검증 통과, 다른 복구 조건 미충족 | 전체 복구 차단과 재검증 통과를 구분 |
| 재검증 기록 대기 / 최신 원천 확인 불가 | 실패가 아닌 확인 대기 / UNKNOWN, 과거 통과를 현재 사실로 미표시 |
| 모델이 유효한 인용과 사실에 반하는 자유 문장을 반환 | 백엔드가 조립한 기록만 표시 |
| 지연 이벤트·이전 시점 비교 | 연결된 지연 기록과 실제 리비전 상태만 표시 |
| 명시한 INC-001과 모델이 반환한 INC-002가 모두 존재 | INC-001만 조회하고 이전 사고의 리비전·스냅샷을 전달하지 않음 |
| 조회 목록의 101번째 사고 ID를 명시 | 목록 대신 해당 ID 직접 조회 후 고정. 모델이 다른 ID를 선택해도 바뀌지 않음 |
| 목록 밖 사고를 이어서 질문 | 직전 문맥의 사고 ID를 직접 조회해 모델의 확인된 후보에 포함 |
| 명시한 사고 ID를 직접 조회해도 확인되지 않음 / 서로 다른 ID 두 개 | 모델 호출 없이 확인 질문. 다중 ID는 그래프 조회도 하지 않음. 다른 사고로 대체하지 않음 |
| 명시한 사고의 직접 조회 실패 | 미존재와 구분하여 unavailable 반환, 복구 판단 미표시 |
| 문맥상 사고 전환 또는 여러 후보 중 미확정 대상 | 사용자에게 대상 확인을 요청하고 복구 판단을 표시하지 않음 |
| 동일 문맥 또는 유일한 명시적 제목 | 대상과 리비전 기준을 유지하고 해당 사고만 조회 |

`CodexRecoveryChatTest`는 모델 출력을 대체하는 테스트 생성기를 사용한다. 실제 모델의 응답 품질이나 운영 데이터 통합 검증을 의미하지 않는다.
