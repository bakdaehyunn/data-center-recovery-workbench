# 과거 설계와 전환 기록

이 폴더의 문서는 당시 결정과 맥락을 보존합니다. 지금 읽을 문서는 [시스템 설계](../01_architecture.md), [API 계약](../04_api.md), [검증과 운영 진단](../06_verification_plan.md)입니다.

| 기록 | 범위 |
| --- | --- |
| [초기 운영 가정](00_project_brief.md), [관계형 데이터 모델](02_data_model.md), [초기 UI](05_ui_spec.md) | 이전 프로젝트 범위와 화면 |
| [그래프 파이프라인](03_pipeline_and_quality.md), [워크플로](07_workflow_ontology.md), [분석 제어](08_analytics_control_layer.md), [운영 배포](09_production_rollout.md), [연동·토폴로지](11_topology_semantic_connectors.md) | 당시 기술 선택과 도입 가정 |
| [런타임 전환 계획](12_ontology_native_rewrite_execplan.md), [당시 목표 아키텍처](13_ontology_native_target_architecture.md), [전환 검증 계획](14_ontology_native_verification_plan.md) | 관계형 모델에서 그래프 런타임으로 전환한 계획 |
| [온톨로지 단계별 기록](../ontology-native/README.md), [Kotlin 서비스 전환 기록](semantic_service_phase_history.md) | 릴리스별 체크포인트와 서비스 도입 이력 |

과거 문서에 남아 있는 명령과 경로는 당시 기록입니다. 현재 실행은 [루트 README](../../README.md#로컬에서-실행하기)를 따릅니다.

| 데이터와 쿼리 | 용도 |
| --- | --- |
| [초기 demo 생성 데이터](generated-demo-seed-20260610/manifest.properties) | 생성기 초판 릴리스의 기록. 현재 기본 데모는 `INC-001`과 MVP 입력으로 실행합니다. |
| [초기 영향 집계 쿼리](retired-semantic-impact-summary.select.rq) | 이전 상태 어휘 릴리스가 참조하는 기록입니다. 실행 승인 목록에서 제외했습니다. |
