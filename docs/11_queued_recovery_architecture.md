# 제한된 단일 노드의 수집·판단 분리

## 배경 및 운영 가정

24시간 교대 관제에서 두 근무조가 같은 사고 근거를 반복해 읽는 상황을 가정한다. 단일 Linux 서버 4 vCPU·8GB RAM·100GB SSD를 초기 예산으로 두고, 실제 관측된 고객 부하나 운영 최소 사양으로 주장하지 않는다. 이 Workbench는 정상 복귀 판단 근거를 제공하며 실제 설비를 제어하거나 승인하지 않는다.

기존 직접 수집 모델에서는 중요 UPS 경보의 영속 접수가 Fuseki에 의존한다. 원천에서 다시 조회할 수 없는 경보가 Fuseki 중단 중 도착하면 그 기록을 나중에 처리할 수 있는 독립 경계가 필요하다. 기존 합성 시나리오와 쿼리·검증 규칙을 유지하면서 실행 역할을 수신기, 처리기, 조회기로 분리한 새 배포를 추가한다. 기존 Compose 및 Kubernetes/Redis 배포는 비교 기준으로 보존한다.

```mermaid
flowchart LR
  S["합성 UPS 송신기 / 향후 원천별 어댑터"] -->|경보·heartbeat| R["Kotlin receiver"]
  R -->|durable publish + confirm| Q["RabbitMQ / 별도 PVC"]
  R --> P["미확인 접수 ID / 공유 PVC"]
  Q -->|manual ACK| W["Kotlin processor (writer)"]
  W -->|RDF · SHACL · 정책 · 리비전 게시| F["Fuseki / TDB2 PVC"]
  W -->|성공 후 제거| P
  U["운영자"] --> WEB["선택: TLS + 인증 Nginx"]
  WEB --> A["Reader 2 Pods / Service"]
  A --> F
  A -->|신선도 검사| P
  A <--> C["Redis 리비전별 캐시"]
```

## 접수와 처리 계약

- 별도 Receiver는 Fuseki 초기화나 연결 없이 `/ingest/ups-alarms` 및 `/heartbeat` 요청을 받는다. 기존 합성 JSON 및 Bearer 토큰, 4KiB 제한을 유지한다. 원문, 수신 시각, 종류 및 원문 해시 기반 접수 ID를 보존한다.
- 수신 메시지는 durable classic queue `ups-critical-v1`에 persistent delivery mode로 게시한다. Mandatory routing과 publisher confirm이 확인된 뒤만 접수 응답을 보낸다. 경보 HTTP 202, heartbeat HTTP 200은 모두 **queued**이며 판단 반영 또는 의미 검증을 보장하지 않는다. 접수 실패는 503이다. 기존 직접 수신의 200 duplicate, 409 conflict, 422 unmapped는 처리기 내부 의미 처리 결과로 유지되며 queued HTTP에는 동일하게 적용되지 않는다.
- 별도 공유 PVC의 파일에는 원문이 아닌 **미확인 접수 ID**만 기록한다. 게시 시도 전에 영속 마커를 생성한다. ACK 전에 원천 기록과 판단 게시가 확인되면 제거한다. 큐를 비었다고 관측하는 것만으로는 소비 중인 기록을 놓칠 수 있어 이 경계를 둔다. 이 메타데이터만으로 사건을 복구하지 않으며 RabbitMQ가 원문 버퍼다.
- 게시 결과가 불확실한 경우 마커를 남기고 실패를 알린다. 같은 원문 재전송은 동일 마커 ID를 사용한다. 중복 수신은 허용하지만 Fuseki의 원천 식별자·버전·정규화된 내용 해시와 리비전 검사를 거쳐 동일한 근거를 중복 게시하지 않는다. 순서 역전으로 활성/해소 중간 버전이 없으면 현재 판단을 보류한다. 늦은 heartbeat가 처리 시점의 신규 확인처럼 보이지 않도록 실제 수신 시각을 사용한다.
- Queue consumer는 한 번에 한 메시지를 처리한다. Fuseki 장애 또는 게시 실패 시 완료 ACK 없이 채널을 닫아 다시 전달되게 하고 1/2/4/8/15초 상한의 백오프를 적용한다. 처리 불가 입력은 durable quarantine queue에 confirm된 뒤에만 ACK한다. 해당 마커는 운영자 조사에 남긴다. 미확인 또는 격리 상태를 자동으로 삭제하지 않는다.
- Reader는 현재 리비전과 원천 상태를 확인하고, 미확인 마커 존재 또는 저장소 확인 불가 시 최신 판단을 UNKNOWN으로 표시한다. Redis는 승인된 동일 리비전 질의 결과만 캐시한다. 큐 상태, 리비전 및 최신성은 캐시된 성공 응답으로 대체하지 않는다. Fuseki 전체 중단 시 조회 API는 503으로 실패하며 과거 자료를 현재 판단처럼 표시하지 않는다.
- 큐가 살아 있고 용량이 남을 때만 수신을 독립적으로 지속한다. 두 큐는 각각 10,000건 및 64MiB 제한과 reject-publish를 적용한다. 메모리/디스크 경보 또는 확인 시간 초과가 수신 실패로 이어질 수 있다. 원천→수신기 구간, 브로커 자체 또는 물리 호스트의 장애에 대한 무손실·HA 보장이 아니다.

구현된 외부 입력은 기존 INC-001 UPS 경보/heartbeat 계약이다. 검증·서명·승인 등 다른 입력은 기존 합성 fixture 단계에 남아 있다. 재조회 가능한 원천은 합성 append-only JSONL 이력 어댑터([poll_ups_alarm_history.py](../scripts/poll_ups_alarm_history.py))로 커서 기반 증분 접수 및 원천 이력 변경 감지를 구현했다. 실제 원천 어댑터는 이력 조회 가능·재전송 가능 여부를 제품별로 확인해야 한다. 무확인 푸시 구간에서 과거 누락을 복원할 수 있다고 가정하지 않는다. 미확인 마커 조사는 원천 재조회/재전송 또는 별도 검증을 요구한다. 자동 격리 해소, 제품별 어댑터, 운영 지표 수집/경보 및 외부 백업 정책은 추가 범위다.

이력 조회 합성 예시는 다음처럼 별도 source history 파일을 만든 뒤 실행한다. 실제 UPS 연결은 없다.

```bash
PYTHONPATH=scripts python3 -c 'from send_ups_alarms import alarm,encode; print(encode(alarm(1)).decode()); print(encode(alarm(2)).decode())' > /tmp/ups-source-history.jsonl
python3 scripts/poll_ups_alarm_history.py --history /tmp/ups-source-history.jsonl --cursor /tmp/ups-source-cursor.json --url http://127.0.0.1:18083 --limit 1
```

승인된 시험 Receiver의 port-forward와 환경변수로 전달한 합성 토큰을 사용한다. 같은 cursor로 다시 실행하면 확인된 위치 이후 기록을 처리한다. 이력 변경·축소가 감지되면 cursor를 임의로 초기화하지 않는다.

## 설계 판단 및 자원 예산

| 구성 | 가설 한도 | 이유 |
|---|---:|---|
| Fuseki | 1 CPU / 1536Mi | 업무 원장 및 리비전, JVM heap 768m |
| Receiver | 250m / 480Mi (+ 프록시 50m / 32Mi) | 독립 접수, heap 256m |
| RabbitMQ | 500m / 512Mi | 독립 메시지 버퍼, 별도 PVC |
| Processor | 750m / 1024Mi | 단일 게시자, heap 512m |
| Reader | 각 500m / 736Mi (+ 프록시 50m / 32Mi), 2개 | 조회 연속성 및 동일 예산 비교 |
| Redis | 100m / 128Mi | 교대 반복 조회, 64MB 캐시 |
| 선택 Web | 100m / 128Mi | TLS와 인증을 통한 읽기 전용 진입점 |

CPU·RAM 한도는 시작 가설이며 requests는 별도로 낮게 설정한다. 단일 서버 제약에 OS/K3s 및 롤링 surge 여유를 포함하고, 실제 CPU·메모리·큐 지연을 측정하기 전 8GB에서 안전하다고 단정하지 않는다. HPA는 먼저 API/DB 병목과 여유 자원을 확인한 다음 판단한다. 기존 Redis는 이미 revision/dataset generation을 키에 포함하므로 동일 조회 실험과 동시 cold miss를 비교한다.

직접 JVM+Nginx, Docker Compose도 가능한 대안이다. 여기서는 제한된 운영 인력과 한 서버에서 실행 역할별 health/재기동/배포 및 자원 정책을 비교한다. Kafka 장기 로그·독립 소비자·파티션 확장 요구는 없고, 업무 도메인을 여러 DB로 분리하는 MSA 역시 필요하지 않다. RabbitMQ는 큐, Redis는 조회 캐시로 목적이 다르다. 선택 AI 채팅은 별도 하나의 실행 스레드로 분리해 일반 API 작업 풀을 점유하지 않도록 하며, 현재 Kubernetes 프로파일에는 활성화하지 않는다.

## 실행과 검증

격리된 kind 클러스터에서만 시험한다. 기존 데이터셋/네임스페이스에 덮어쓰지 않는다. 컨테이너가 없는 환경에서는 단위 테스트와 manifest 렌더링까지만 확인하며 이후 실제 장애 시험의 성공을 주장하지 않는다.

```bash
docker build -f semantic-service/Dockerfile -t dcai-ups-semantic:local .
kind load docker-image dcai-ups-semantic:local --name YOUR_TEST_CLUSTER
python3 scripts/verify_ups_queued_ingress.py \
  --kubeconfig /path/to/isolated-kind-kubeconfig --namespace ups-queue-trial
```

시험은 새 네임스페이스, 임의 자격증명을 생성하고 Fuseki를 중단한 상태에서 경보 단일 송신, 브로커 재시작 후 영속 큐 확인, Fuseki 복구·게시·ACK·동일 경보 재전달을 확인한다. 외부 소스의 원천 재조회, broker capacity/return 경계, 처리기 종료 후 redelivery, TTL/PVC backup·restore까지 모든 통합 검증이 끝났다는 의미는 아니다. 실행 전 namespace와 kind context를 확인한다.

동일 리비전·동시 4명 합성 반복 조회의 1/2 reader 및 Redis off/on 비교:

```bash
python3 scripts/compare_ups_reader_resources.py \
  --kubeconfig /path/to/isolated-kind-kubeconfig --namespace ups-queue-trial
```

비교 도중 fixture를 진행하지 않고 송신기를 실행하지 않는다. 리더 API 컨테이너 합산 한도는 CPU 1개, RAM 1472Mi로 고정하고 프록시 오버헤드는 별도다. Redis on의 cold/warm p95 및 hit/miss, 실패 건수, 일치된 요청 로그의 승인 쿼리 의존 호출 수와 가능한 경우 API cgroup 사용량·throttle을 기록한다. 해당 로그는 모든 리비전/최신성 조회 호출을 포함하지 않는다. `--advance-revision`을 추가하면 고정 리비전 비교 이후 한 단계 게시하고 새 리비전의 동시 미스를 시험한다. 새로운 캐시 세대를 사용하여 다른 서비스의 키를 삭제하지 않는다. 원천 수신·판단 게시와 조회가 겹치는 조건의 실제 지연 및 롤링 비교는 추가 계측 대상이다. 측정값은 각각의 실험 조건과 함께 기록한다.

선택 웹 프로파일은 `deploy/ups-kubernetes-queued-web`에서 읽기 API만 프록시한다. 다음 이미지를 별도로 빌드/로드한다.

```bash
docker build -f frontend/Dockerfile --build-arg VITE_SEMANTIC_API_BASE_URL= -t dcai-ups-web:local frontend
kind load docker-image dcai-ups-web:local --name YOUR_TEST_CLUSTER
```

기존 trial namespace에 적용할 때는 **임의로 생성한 실제 TLS 인증서와 htpasswd**로 `ups-web-tls`(tls.crt/tls.key) 및 `ups-web-auth`(htpasswd) Secret을 먼저 준비하고 namespace 치환 후 적용한다. 코드에는 자격증명을 넣지 않는다. Service는 ClusterIP이며 port-forward 등 내부 접근만 사용한다. 별도 관리자 기능이나 실서비스용 RBAC/SSO·네트워크 분리까지 제공하는 배포는 아니다.

## 검증 상태

- 코드: UPS 경보 수신/처리 분리, RabbitMQ confirm/ACK 경계, 미확인 판단 유보, queue 상태 UI, 리소스 한도 및 별도 웹 프로파일.
- 단위 시험은 fake broker로 재현한 접수/실패/ACK 순서 검증이며 RabbitMQ 실제 전송 보장의 실측이 아니다.
- 2026-12-24 실행: Kotlin/Gradle 237개 통과(실패/오류/건너뜀 0), 프런트엔드 43개 통과 및 TypeScript/Vite 빌드·lint 성공, Python 원천 커서 2개 통과. 두 Kubernetes overlay는 `kubectl kustomize`로 렌더링 성공.
- RabbitMQ/Fuseki 실제 컨테이너 통합 장애 실험과 Redis/Kubernetes 자원 비교는 이 실행 환경에 컨테이너 런타임이 없어 미실행. 위 통합 스크립트의 결과를 실측했다고 주장하지 않는다. 실제 제품별 원천 연결, 운영 네트워크, backup/restore 및 4vCPU/8GB 실측은 별도 검증 대상이다.
