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
