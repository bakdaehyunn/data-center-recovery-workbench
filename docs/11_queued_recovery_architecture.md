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
- 게시 호출 전 실패나 명시적 반송이 확인되면 해당 시도의 마커를 제거하고 `NOT_PUBLISHED`를 반환한다. 게시 결과가 불확실하면 시도별 마커를 남기고 `PUBLISH_UNCONFIRMED`를 반환한다. 같은 원문을 재전송하면 동일한 기록 해시와 새 시도 ID로 접수한다. 중복 수신은 허용하지만 Fuseki의 원천 식별자·버전·정규화된 내용 해시와 리비전 검사를 거쳐 동일한 근거를 중복 게시하지 않는다. 순서 역전으로 활성/해소 중간 버전이 없으면 현재 판단을 보류한다. 늦은 heartbeat가 처리 시점의 신규 확인처럼 보이지 않도록 실제 수신 시각을 사용한다.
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

## 접수 불확실성 해소와 판단 재개

이 절은 Mac 장애 시험에서 확인한 공백을 반영한 설계다. RabbitMQ는 접수된 원문을 보존하고, Fuseki는 처리된 원천 기록과 판단 리비전을 보존한다. 공유 접수 원장은 두 시스템 사이에서 아직 확인되지 않은 작업을 추적한다.

### 접수 결과와 저장 경계

| 상태 | 확인 기준 | 수신기와 처리기의 동작 |
| --- | --- | --- |
| `NOT_PUBLISHED` | 게시 호출 전에 실패했거나 브로커가 해당 게시를 수락하지 않았음이 확인됨 | 접수 실패를 반환하고 송신기가 같은 원천 기록을 재시도할 수 있게 한다. 접수 미확인 건수에는 포함하지 않으며, 원천 버전 누락은 별도로 추적한다. |
| `PUBLISH_UNCONFIRMED` | 게시 호출 이후 연결이 끊겼거나 confirm 결과를 확인할 수 없음 | 접수 실패를 반환하고 원장에 미확인 시도를 유지한다. 원천 이력에서 동일 버전을 대조하거나 같은 원문을 재전송한다. |
| `QUEUED` | 브로커가 라우팅된 메시지의 게시를 확인함 | 접수 성공을 반환한다. 처리기는 원천 기록 저장과 판단 리비전 반영을 확인한 뒤 해당 접수를 완료로 기록하고 ACK한다. |
| `QUARANTINED` | 원천 기록이 정책 위반, 버전 충돌 등으로 적용 불가 | 격리 큐의 영속 보존을 확인한 뒤 ACK한다. 판단에 영향을 주는 격리 건은 원천 정정이나 근거 대조 결과를 기록할 때까지 유지한다. |

원장은 원천 ID·버전·원문 해시, 접수 시도 ID, 최초·최근 시도 시각, 결과 상태와 확인 근거를 저장한다. 같은 원문을 재전송해도 업무 기록에는 한 번만 반영한다. 진행 중인 다른 시도나 버전에 대한 원장은 별도로 유지한다. 처리 완료가 확인된 동일 원문의 앞선 미확인 시도는 어떤 재전송으로 해소됐는지 처리 로그에 남긴다. 처리기가 먼저 완료한 시도를 뒤늦은 게시 확인이 다시 열지 않도록, 상태 갱신은 시도 ID와 현재 상태를 조건으로 수행한다. 영향 사고를 확정할 수 없는 미확인 메시지는 해당 원천의 판단 범위에 남긴다.

### 판단 재개 절차

1. 운영 화면에 미확인·격리 건수와 가장 오래된 건의 시각을 보여 준다. 확인 가능한 경우 원천의 최신 보고 버전과 Fuseki에 반영된 버전도 표시한다.
2. 이력 조회가 가능한 원천은 누락 구간을 다시 읽는다. 동일 ID·버전·해시가 이미 게시된 리비전에 반영됐다면 해당 접수를 해소하고, 반영되지 않았다면 원문을 재전송한다. 같은 버전의 해시가 다르면 충돌로 남겨 정정 근거를 확인한다.
3. 원천 이력을 조회할 수 없으면 송신 측 재전송 또는 운영자의 대조 기록을 기다린다. 대조로 해소할 때는 담당자, 원천 확인 자료, 대상 버전 및 관련 리비전을 감사 기록에 남긴다.
4. 현재 판단 범위의 미확인·충돌이 해소되고, 최신 원천 상태와 필요한 버전의 반영을 확인한 뒤 복구 판단을 다시 계산한다. 빈 큐나 경과 시간만으로 원장을 닫거나 복구 승인을 부여하지 않는다.

### 적체와 복구 검증

2026-12-26 Mac JVM과 Docker RabbitMQ·Fuseki 시험에서 브로커 연결 실패가 `NOT_PUBLISHED`를 반환하고 미확인 마커를 남기지 않는 것을 확인했다. 게시 확인 프레임을 끊으면 `PUBLISH_UNCONFIRMED`로 응답하고 판단은 `UNKNOWN`으로 유지됐다. Fuseki 게시 이후 RabbitMQ가 소비 ACK를 받기 전에 처리기를 강제 종료했으며, 재전달 이후 같은 리비전과 근거 한 건이 유지됐다. 원천이 보고한 다음 버전은 반영될 때까지 판단을 유보했다.

적체 시험에는 INC-001 경보 활성 메시지 30건(같은 원천 버전의 JSON 공백만 다르게 전송), 해소 메시지 1건, heartbeat 1건을 사용했다. Fuseki 중단 중 32건 접수를 0.42초에 완료했으며 두 조회 API는 503을 반환했다. Fuseki 재시작 명령부터 0.89초에 첫 조회가 성공했고, 접수 원장에 32건이 남아 판단은 `UNKNOWN`이었다. 처리 중간에 Fuseki 응답 시간 초과와 처리기 재시도가 관찰됐다. 재시작부터 120초의 관찰 구간 내에 17건이 미처리로 남아 적체 해소 시간과 두 API의 최종 근거 일치는 확인하지 못했다.

같은 32건을 새 Docker 볼륨에서 재시험했다. 조회 폴링 간격을 2초로 늘렸다. Fuseki 재시작 직후 첫 정상 조회는 2.14초였고, 남은 접수가 있는 동안 판단은 `UNKNOWN`이었다. 이후 원래 접수 원장이 모두 비고 원천 버전 2가 게시됐으나 기존 heartbeat가 만료돼 원천 상태는 `STALE`이었다. 새 heartbeat까지 반영해 양쪽에서 최신 근거를 확인한 시점은 재시작 명령부터 123.10초였다. 두 조회 API가 같은 리비전과 근거 목록을 반환했으며 활성 경보 근거는 한 건이었다. 시험 중 Fuseki 리비전 조회가 18.43초 걸린 기록과 Docker VM의 메모리 압박을 관찰했다. 지연 원인은 분리 검증하지 않았다.

후속 비교에서는 같은 이미지, 32건 입력, 2초 조회 간격, 새 Docker 볼륨을 사용하고 Fuseki 컨테이너 메모리 한도만 768 MiB와 1,536 MiB로 바꿨다. 두 조건을 같은 Mac에서 한 번씩 순차 실행했으며 컨테이너의 추가 스왑은 허용하지 않았다. 시간은 Fuseki 재시작 요청을 기준으로 각 상태를 처음 관측한 값이다.

| Fuseki 메모리 한도 | 원래 접수 원장 0건 | 원천 버전 2 확인 | 새 heartbeat 반영 | 두 API의 리비전·근거 일치 |
| --- | --- | --- | --- | --- |
| 768 MiB | 미완료, 11건 남음 | 미도달 | 미도달 | 미도달 |
| 1,536 MiB | 52.32초 | 52.34초 (`STALE`) | 54.41초 (`CURRENT`) | 54.44초 (복구 판단 `BLOCKED`) |

768 MiB 조건에서 Docker가 `OOMKilled=true`를 보고했다. 1,536 MiB 조건의 컨테이너 메모리 피크는 약 1,162 MiB였으며 OOM은 없었다. 두 조회 API에서 활성·해소 근거가 각각 한 건인지 확인했다. 이 비교에서 768 MiB의 메모리 한도 초과는 확인했으며, 이전 시험의 18.43초 지연 원인과 운영 환경의 적정 메모리 한도는 미확정이다.

자동 재전송과 원천 이력 대조 경로를 사용한다. 운영자 대조 결과 입력과 수동 격리 해제는 후속 범위다. 운영 환경의 처리량을 평가할 때는 서로 다른 원천 레코드로 부하를 구성하고 큐 깊이, 가장 오래된 미처리 건의 나이, 적체 해소 시간, 접수 지연, 판단 유보 지속 시간을 함께 측정한다. 처리량을 변경할 때도 원천 버전 순서, 근거 중복 방지, 판단 게시 이후 ACK 조건을 검증한다.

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

## 조회 Pod 교체 전 운영 판단

조회 Deployment는 2개 replica, `maxUnavailable: 0`, `maxSurge: 1`을 유지한다. 선택 웹 구성을 포함한 CPU 상한 합계는 평상시 3.85 vCPU, 조회 Pod 1개 추가 시 4.40 vCPU로 계산되지만, limit 합계는 실제 소비량이나 스케줄링 예약량이 아니다. 복구 판단과 접수를 보호하기 위해 정기 배포는 아래 관측에 근거해 보류 또는 수동 진행 후보로 분류한다. 조회 Pod 장애 복구는 정기 배포와 별도 판단한다.

| 판단 축 | 확인하는 근거 | 보류 조건 |
| --- | --- | --- |
| 자원 여유 | 노드 실측 CPU 사용량의 구간 최대값, 주요 컨테이너별 CPU throttled period 비율의 최대값, 노드 메모리 사용량 | 신규 조회 Pod 상한(0.55 CPU/768 MiB)과 초기 보호 여유(0.4 CPU/512 MiB)를 더하면 용량 초과, 또는 throttle 비율 5% 초과 |
| 경보 처리 | 동일 큐의 유입 건수·ACK 건수와 시작/종료 ready+unacked 깊이 | 유입이 ACK보다 많음, 큐 또는 접수 원장이 남음, 미확인·격리 존재 |
| 최신성 | 접수 원장의 가장 오래된 미해소 접수 시각을 관측 시각과 비교 | 30초 초과, 관측 누락·불일치·시각 오류 |

위 수치는 초기 **시험용 기준**이며 운영 SLA나 최소 사양이 아니다. 현재 단일 노드에서 신규 조회 Pod의 전체 한도를 여유로 확보하는 보수적인 정책이다. 30초 연속 관측 구간 3개가 모두 기준을 만족하고 마지막 관측이 30초 이내이며 조회 Pod 2개가 정상일 때만 수동 배포 후보가 된다. 유입량과 ACK는 경보/heartbeat 메시지 전달 기준으로, 중복 전송을 포함하며 업무 리비전 생성량과 동일하지 않다. 격리 ACK를 정상적인 판단 반영으로 간주하지 않으며 접수 원장을 별도 확인한다. 빈 큐만으로 진행하지 않는다.

CPU가 부족하고 적체도 증가하면 노드 용량과 컨테이너 한도, 처리기·Fuseki 병목을 검토한다. CPU 여유가 있는데 적체가 증가한다면 DB/Fuseki/브로커/처리기 지연부터 조사한다. CPU 증설, 자동 확장, Pod 삭제 또는 배포를 자동 실행하지 않는다. 단일 노드 장애나 기존 조회 Pod 장애는 별도 장애 복구 절차가 필요하다.

### 판단 정책 실행

`scripts/assess_reader_rollout.py`는 Python 표준 라이브러리로 작성된 읽기 전용 사전 판단 도구다. 실측 관측창을 정규화한 JSON을 입력받으며 배포 명령은 실행하지 않는다. 실제 모니터링 데이터 수집기와 CD 연결은 현재 범위에 없다. 다음은 합성 예시(실제 클러스터의 측정값 아님)다.

```bash
python3 scripts/assess_reader_rollout.py fixtures/ups-rollout/healthy.json --at 2027-01-02T03:00:00Z
# SIMULATED_ELIGIBLE, 종료 코드 3 (실제 배포 판단에 사용 금지)
python3 scripts/assess_reader_rollout.py fixtures/ups-rollout/backlog.json --at 2027-01-02T03:00:00Z
# DEFER, 종료 코드 2
python3 -m unittest discover -s scripts -p 'test_*.py'
```

실제 관측 연결 시 입력 형식은 예시 JSON을 따르되 `source: observed`, `nodeCapacity`에는 해당 노드 실측 용량을 제공한다. 반드시 동일 노드/큐/배포 구성에서 연속된 구간을 구성한다.

- `peakNodeCpuCores`, `peakNodeMemoryMiB`: 노드 전체 실측값(다른 workload와 시스템 사용량 포함)의 관측 구간 최대값. 용량은 CPU limit 합계가 아닌 노드의 유효 CPU·메모리 용량을 사용한다.
- `maxWorkloadThrottledPeriodFraction`: 기존 조회 시험의 cgroup `cpu.stat`과 같은 계측 경로에서 주요 workload마다 구간 증가량 `nr_throttled / nr_periods`를 계산해 최대값을 사용한다. 카운터 리셋, 누락 또는 유효한 분모가 없으면 관측 불가로 전달한다.
- `published`, `acknowledged`: 동일 RabbitMQ 큐의 구간별 게시·ACK 카운터 증가량. 시작·종료 큐 깊이는 ready+unacked를 합산한다. 메시지 손실·카운터 리셋·집계 시점 불일치로 수지가 맞지 않으면 판단을 보류한다.
- `queuedReceiptsEnd`, `unconfirmedReceiptsEnd`, `quarantinedReceiptsEnd`, `oldestPendingSecondsEnd`: UPS 접수 원장 요약(`alarmSource.queueReceiptSummary`, `oldestAt`)과 동일한 의미의 최신 측정값. 원장이 비었다는 확인이 있어야 0을 입력한다. 조회 실패 또는 요약 미확인은 0으로 대체하지 않는다. 가장 오래된 대기시간은 구간 종료 시점 기준이며, 구간 중 최대 지연의 보장값은 아니다.
- `readyReadersEnd`: 해당 Deployment의 실제 ready replica 수. 조회가 불가능하거나 replica가 부족하면 정기 배포 판단에서 제외한다.

실제 연결에서는 관측 시각·원천·구간을 보존하고, 현재 manifest의 surge 한도와 노드 용량을 재확인한 뒤 도구 결과를 사용한다. `--at`을 생략하면 현재 시각으로 신선도를 확인한다. 관측이 완전하고 신선할 때만 `ELIGIBLE_FOR_MANUAL_ROLLOUT`(종료 코드 0)을 반환한다. 그러더라도 스케줄러 배치 가능 여부와 메모리, 실제 조회·수신 상태를 배포 직전 다시 확인해야 한다. `DEFER`(2)는 보류, 과거/합성 재생의 통과 `SIMULATED_ELIGIBLE`(3)는 실제 배포 근거가 아니다.

**검증 범위:** 정책과 CLI는 합성 입력으로 정상·CPU 부족·CPU 여유 상태 적체·throttling·메모리 압박·적체 해소 중·미확인 접수·조회 장애·관측 누락/오래된 자료를 검증한다. 실제 4 vCPU 노드에서 부하를 동시에 발생시키거나 운영 계측기를 연결한 검증은 별도로 수행해야 한다.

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
- 2026-12-26 Mac 장애 시험은 위 적체와 복구 검증 절에 기록했다. 격리 kind 클러스터는 API 서버의 RBAC 초기화 실패와 응답 시간 초과로 장애 주입 단계에 도달하지 못했다. 큐 배포 manifest의 렌더링은 성공했다.
