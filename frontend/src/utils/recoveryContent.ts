// Translations of the versioned demo records. Match source text so a changed
// record never inherits a translation of an earlier version.
// Records written in Korean are displayed verbatim. Other originals remain available as evidence.
export function koreanRecord(source: string) {
  return /[가-힣]/.test(source) ? source : null
}

const displayValues = new Map([
  ['VALIDATION', '검증'], ['RECOVERY', '복구'], ['DETECTION', '탐지'], ['MITIGATION', '완화'],
  ['FAILED', '실패'], ['PASSED', '통과'], ['MISSING FINAL VALIDATION', '최종 검증 누락'],
  ['AWAITING SIGNOFF', '서명 대기'], ['BLOCKED', '차단'], ['RESTORE READINESS BLOCKED', '복구 준비 차단'],
  ['COMPLETED', '완료'], ['OPEN', '진행 중'], ['IN PROGRESS', '진행 중'], ['CLOSED', '종료'],
  ['NOT READY', '복구 차단'], ['READY', '복구 검토 가능'], ['UNKNOWN', '미확인'],
  ['CRITICAL', '최우선'], ['HIGH', '높음'], ['MEDIUM', '보통'], ['LOW', '낮음'],
  ['SITE RELIABILITY', '사이트 신뢰성팀'], ['FACILITIES ELECTRICAL', '시설 전기팀'],
  ['DATA CENTER OPERATIONS', '데이터센터 운영팀'], ['VALIDATION OWNER', '검증 담당자'],
  ['YEONSU KIM, FACILITIES ELECTRICAL (SYNTHETIC)', '김연수 · 시설 전기팀 (합성)'],
  ['JIHOON LEE, SITE RELIABILITY (SYNTHETIC)', '이지훈 · 사이트 신뢰성팀 (합성)'],
  ['SEOYEON PARK, RECOVERY APPROVER (SYNTHETIC)', '박서연 · 복구 승인 담당자 (합성)'],
  ["REPAIR IN PROGRESS", "수리 중"],
  ["ASSESSMENT", "평가"],
  ["REPAIR", "수리"],
  ["RECOVERY REVIEW", "복구 검토"],
  ["RESTORE", "복구"],
  ["POWER SUPPLY", "전원 공급"],
  ["COOLING SUPPLY", "냉각 공급"],
  ["TELEMETRY SOURCE", "원격 측정 원천"],
  ["REDUNDANCY BACKUP", "이중화 예비 경로"],
  ["TRUSTED", "신뢰 확인"],
  ["UNVERIFIED", "미검증"],
  ["REVIEW REQUIRED", "검토 필요"],
  ["NEEDS REVIEW", "검토 필요"],
  ["CONFORMS", "검증 기준 충족"],
  ["RUNNING DEGRADED", "성능 저하 상태로 가동"],
  ["DEGRADED", "성능 저하"],
  ["ETA MISSED", "도착 예정 시각 초과"],
  ["ETA PENDING", "도착 예정 시각 대기"],
  ["ETA MET", "예정 시각 준수"],
  ["N 1", "N-1"],
  ["NOMINAL", "정상"],
  ["NORMAL", "정상"],
  ["REDUNDANCY LOST", "이중화 상실"],
  ["LOST", "상실"],
  ["AVAILABLE", "사용 가능"],
  ["NOT APPLICABLE", "해당 없음"],
  ["ALERTING", "경보 발생"],
  ["GAP", "데이터 공백"],
  ["CONFLICTED", "근거 충돌"],
  ["CONFLICTING", "충돌"],
  ["LOW CONFIDENCE", "신뢰도 낮음"],
  ["WARNING", "주의"],
  ["AWAITING ASSIGNMENT", "담당자 배정 대기"],
  ["AWAITING TEMPERATURE STABILIZATION", "온도 안정화 대기"],
  ["AWAITING TRANSFER TEST", "전원 전환 시험 대기"],
  ["REPAIR WINDOW DELAYED", "수리 일정 지연"],
  ["SECONDARY VALIDATION CONFLICT", "추가 검증 결과 충돌"],
  ["PRIMARY VALIDATION PASS", "최초 검증 통과"],
  ["CONFLICT REVIEW", "충돌 검토"],
  ["DELAYED", "지연"],
  ["MANUAL REVIEW", "수동 검토"],
  ["MITIGATED", "완화 완료"],
  ["PENDING VERIFICATION", "확인 대기"],
  ["BLAST RADIUS REVIEW REQUIRED", "영향 범위 검토 필요"],
  ["DISPATCH PENDING", "출동 대기"],
  ["REPEAT FAILURE OBSERVED", "반복 장애 관측"],
  ["TELEMETRY REPLAY PENDING", "원격 측정 재생 대기"],
  ["WORKFLOW STAGE", "작업 흐름 단계"],
  ["WORK ORDER", "작업지시"],
  ["TELEMETRY", "원격 측정"],
  ["VALIDATION EVIDENCE", "검증 근거"],
  ["RECORD", "기록"],
  ["SYSTEM", "시스템"],
  ["ENGINEER", "엔지니어"],
  ["OPERATOR", "운영자"],
  ["IN STOCK", "재고 있음"],
  ["OUT OF STOCK", "재고 없음"],
  ["CRITICAL", "심각"],
  ["SUCCESS", "성공"],
  ["OBSERVED", "확인됨"],
  ["PROMOTED", "반영 완료"],
  ["OPERATIONAL", "정상"],
  ["PLATFORM EVIDENCE CURRENT", "최신 플랫폼 근거 확인"],
  ["RECONCILIATION INCOMPLETE", "출처 대조 미완료"],
  ["SOURCE FRESHNESS UNKNOWN", "원천 최신성 미확인"],
  ["PROMOTION NOT OBSERVED", "반영 기록 미확인"],
  ["ANALYSIS NOT OBSERVED", "추론 기록 미확인"],
  ["APPROVED QUERY API", "승인된 조회 API"],
  ["SEMANTIC EVIDENCE ISSUE", "사고 근거 품질"],
  ["READ ONLY REVIEW", "읽기 전용 검토"],
  ["PENDING REFRESH REVIEW", "재실행 검토 대기"],
  ["REFRESHED", "재실행 완료"],
  ["ACKNOWLEDGE RESTORE BLOCKER", "복구 차단 확인 기록"],
  ["GOVERNED ACTION", "정책 적용 조치"],
  ["AI PROPOSAL", "AI 제안"],
  ["PROMOTION", "데이터 반영"],
  ["REASONING", "추론"],
  ["CASE SIGNAL", "사고 검토 신호"],
  ["APPROVED", "승인 완료"],
  ["REJECTED", "반려"],
  ["CURRENT", "최신"],
  ["DISCONNECTED", "연결 중단"],
  ["STALE", "최신성 기준 초과"],
  ["CATCHING UP", "새 버전 게시 대기"],
  ["CONFLICT", "버전 충돌"],
  ["FACILITY MONITORING", "설비감시"],
  ["VALIDATION OWNER NOT RECORDED", "미기록"],
  ["LINKED", "연결됨"],
  ["MISSING", "누락"],
  ["INITIAL", "최초"],
  ["STALE EVIDENCE", "최신성 기준 초과 근거"],
  ["CONFLICTING VALIDATION", "검증 결과 충돌"],
  ["UNSUPPORTED IMPACT", "근거 없는 영향 기록"],
  ["SOURCE QUALITY", "원천 품질"],
  ["TELEMETRY GAP", "원격 측정 공백"],
  ["DEPENDENCY", "선행 자산"],
  ["DEPENDENT", "의존 자산"],
  ["SEMANTIC SERVICE", "시맨틱 서비스"],
  ["POWER", "전원"],
  ["COOLING", "냉각"],
  ["CONTAINED", "통제됨"],
  ["QUEUED", "대기열 등록"],
  ["PENDING", "대기"],
  ["DISPATCHED", "출동 완료"],
  ["REQUESTED", "요청됨"],
  ["UNASSIGNED", "미배정"],
  ['RESTORE READY', '복구 준비 완료'], ['VENDOR WAIT', '공급업체 대기'],
  ['OPS VALIDATION', '운영 검증팀'], ['SERVICE OPERATOR', '서비스 운영자'],
  ['AFFECTED', '영향받음'], ['DIRECT', '직접'], ['DOWNSTREAM', '하위 경로'],
  ['SEMANTIC TRUST FINDING', '근거 신뢰도 판단'],
  ['COOLING LOOP', '냉각 순환 계통'], ['POWER FEED', '전원 공급 경로'],
  ['UPSTREAM GPU FABRIC', '상위 GPU 패브릭'],
  ['GPU POD', 'GPU 팟'], ['POD', '팟'], ['RACK ROW', '랙 열'],
  ['DOWNSTREAM RACK ROW', '하위 랙 열'], ['ROW', '열'],
])

function valueKey(value: string) {
  return value.trim().replace(/^urn:dcai:[^:]+:/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase().replace(/[_-]+/g, ' ')
}

export function koreanValue(value?: string | null) {
  return value ? displayValues.get(valueKey(value)) ?? value : '미확인'
}

export function koreanHours(hours: number) {
  return `${hours.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}시간`
}

export function koreanAsset(value: string) {
  const words = valueKey(value).replace(/^ASSET /, '')
  const rack = /^(?:DYN )?GPU(?: RACK)? ROW (\w+)$/.exec(words)
  if (rack) return `GPU 랙 열 ${rack[1]}`
  const power = /^UPS (\w+)$/.exec(words)
  if (power) return `UPS ${power[1]}`
  const zone = /^ZONE (\w+)$/.exec(words)
  if (zone) return `구역 ${zone[1]}`
  const dynamicZone = /^ZONE DYN (\w+)$/.exec(words)
  if (dynamicZone) return `동적 시나리오 구역 ${dynamicZone[1]}`
  const generatedGpu = /^GEN GPU SCN (\d+)$/.exec(words)
  if (generatedGpu) return `합성 GPU 자산 ${generatedGpu[1]}`
  if (words === 'ZONE GEN COMPUTE') return '합성 컴퓨팅 구역'
  return koreanValue(value)
}

export function koreanDuration(value?: number | null) {
  return value == null ? '미확인' : koreanHours(value)
}

export function koreanDateTime(value?: string | null) {
  if (!value) return '미기록'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : dateTime.format(parsed)
}

const dateTime = new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function koreanEvidence(status: string, issues = 0) {
  if (status === 'TRUSTED' && !issues) return '근거 신뢰 확인'
  if (status === 'UNVERIFIED') return '근거 미검증'
  return issues ? `근거 문제 ${issues}건` : '근거 검토 필요'
}
