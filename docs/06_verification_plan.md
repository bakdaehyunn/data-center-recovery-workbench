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
