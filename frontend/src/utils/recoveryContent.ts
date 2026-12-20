// Translations of the versioned demo records. Match source text so a changed
// record never inherits a translation of an earlier version.
const translations = new Map([
  ['Site Reliability가 서명했어. 이제 복구해도 돼?', '사이트 신뢰성팀이 서명했어. 이제 복구해도 돼?'],
  ['From 23:00 to 00:00 UTC, rack PDUs reported no input on feed A after UPS A lost output. All four racks remained online on feed B. The first A/B verification failed and a repeat check was queued after the repair.',
    '23:00~00:00 UTC에 UPS A 출력이 끊겨 랙 전원분배장치(PDU)의 A측 입력이 없었습니다. 랙 4개는 B측 전원으로 계속 가동됐습니다. 첫 A/B 전원 검증은 실패했고, 수리 후 재검증이 대기열에 등록됐습니다.'],
  ['UPS A repair was recorded complete at 00:00 UTC after the one-hour validation hold. Facilities must verify both inputs at the four affected racks. Site Reliability must review the result before signing off.',
    '검증이 1시간 보류된 뒤 00:00 UTC에 UPS A 수리 완료가 기록됐습니다. 시설 전기팀이 영향받은 랙 4개의 A/B 전원 입력을 확인하고, 사이트 신뢰성팀이 검증 결과를 검토한 뒤 서명해야 합니다.'],
  ['UPS recovery validation (synthetic)', 'UPS 복구 검증 런북 (합성)'],
  ['UPS recovery validation threshold', 'UPS 복구 검증 기준 시간'],
  ['Allow 60 minutes from entry into the Validation stage. Record any time beyond 60 minutes as stage delay. Use the incident’s validation and work-order records to identify the reason for any hold.',
    '검증 단계 진입 시각부터 60분을 기준으로 삼습니다. 60분을 넘긴 시간은 단계 지연으로 기록합니다. 보류 사유는 사고에 연결된 검증 기록과 작업지시에서 확인합니다.'],
  ['Recovery validation and signoff (synthetic)', '복구 검증 및 서명 런북 (합성)'],
  ['Final validation record', '최종 검증 기록'],
  ['Work-order signoff', '작업지시 서명'],
  ['Confirm that the final validation result is recorded against this incident before proceeding to signoff.', '서명을 진행하기 전에 이 사고에 최종 검증 결과가 기록됐는지 확인하세요.'],
  ['Review the final validation record, then confirm the signoff status on the assigned work order.', '최종 검증 기록을 검토한 뒤 배정된 작업지시의 서명 상태를 확인하세요.'],
  ['UPS recovery review and approval policy', 'UPS 복구 검토 및 승인 기준'],
  ['Confirm A and B inputs at every affected rack, sign off the specific passing check, and verify that UPS alarms are clear during the observation window. Record final recovery approval separately.',
    '영향받은 모든 랙의 A/B 전원 입력을 확인하고, 통과한 검증 건에 서명하세요. 관찰 기간 동안 UPS 경보가 해소된 상태인지 확인하고 최종 복구 승인을 별도로 기록하세요.'],
  ['UPS A failure leaves GPU racks on one power feed', 'UPS A 장애로 GPU 랙이 B측 전원으로만 가동'],
  ['UPS A lost output in GPU Hall A. All four affected racks stayed online on feed B, but lost power redundancy. The incident entered Validation at 22:00 UTC.',
    'GPU Hall A의 UPS A 출력이 끊겼습니다. 영향받은 랙 4개는 B측 전원으로 계속 가동됐고, 전원 이중화는 상실됐습니다. 22:00 UTC에 검증 단계로 진입했습니다.'],
  ['Initial A/B power validation failed', '첫 A/B 전원 검증 실패'],
  ['UPS A repair completed; signoff pending', 'UPS A 수리 완료, 서명 대기'],
  ['UPS A alarm and observation window pending', 'UPS A 경보 해소와 관찰 완료 확인 대기'],
  ['UPS A alarm clearance and completion of the post-repair observation window are not verified. Data Center Operations must record both before recovery review.',
    'UPS A 경보 해소와 수리 후 관찰 완료가 확인되지 않았습니다. 데이터센터 운영팀이 두 조건을 확인해 기록한 뒤 복구를 검토할 수 있습니다.'],
  ['A/B rack power revalidation passed', '랙 A/B 전원 재검증 통과'],
  ['Verified live A and B inputs at all four affected rack PDUs. This point-in-time check supersedes VAL-001.',
    '영향받은 랙 4개의 PDU에서 A/B 전원 입력을 확인했습니다. 이 시점의 재검증 결과가 기존 VAL-001을 대체합니다.'],
  ['Work order WO-001 signed off', '작업지시 WO-001 서명 완료'],
  ['Reviewed the passing VAL-001-RERUN result and signed off WO-001. This signoff applies to that revalidation result.',
    'VAL-001-RERUN의 통과 결과를 검토하고 WO-001에 서명했습니다. 이 서명은 해당 재검증 결과에 적용됩니다.'],
  ['UPS alarm cleared and observation complete', 'UPS 경보 해소 및 관찰 완료'],
  ['Confirmed the UPS A alarm cleared and both feeds remained available at all four racks throughout the post-repair observation window.',
    'UPS A 경보가 해소됐으며 수리 후 관찰 기간 동안 랙 4개에서 A/B 전원이 모두 유지됐음을 확인했습니다.'],
  ['UPS A alarm cleared', 'UPS A 출력 상실 경보 해소'],
  ['UPS A output loss alarm', 'UPS A 출력 상실 경보'],
  ['Post-repair power stability confirmed', '수리 후 전원 안정성 확인'],
  ['Both feeds remained available at all four racks throughout the post-repair observation window.',
    '수리 후 관찰 기간 동안 영향받은 랙 네 곳에서 A/B 전원이 모두 유지됐습니다.'],
  ['Approved recovery for INC-001 based on VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-STABLE and UPS-ALARM-001-CLEARED.',
    'VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-STABLE, UPS-ALARM-001-CLEARED를 근거로 INC-001의 정상 운영 복귀를 승인했습니다.'],
  ['Final recovery approval', '최종 복구 승인'],
  ['Approved recovery for the INC-001 scope based on VAL-001-RERUN, WO-001-SIGNOFF and EVIDENCE-001-CLEAR.',
    'VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-CLEAR를 근거로 INC-001의 정상 운영 복귀를 승인했습니다.'],
  ["Human approved AI proposal AI-PROP-LOCAL-001: Smoke test human approval for governed action-audit request creation.", "운영자가 조치 감사 요청 생성 시험을 위해 AI 제안 AI-PROP-LOCAL-001을 승인했습니다."],
  ["Operator reviewed the validation-stage restore blocker and scheduled the next review window.", "운영자가 검증 단계의 복구 차단 요인을 검토하고 다음 검토 시간을 정했습니다."],
  ["AI proposal recommends queueing a governed restore-blocker acknowledgement for human review.", "AI가 복구 차단 확인 요청을 등록해 운영자가 검토하도록 제안했습니다."],
  ["AI proposal passed local evidence, confidence, risk, and provenance policy.", "AI 제안이 로컬 근거·신뢰도·위험·출처 검증 기준을 통과했습니다."],
  ["Review promotion batch", "데이터 반영 배치 검토"],
  ["Review reasoning refresh need", "추론 재실행 필요 여부 검토"],
  ["Canonical/source/provenance graph batch is available for lifecycle review.", "표준·원천·출처 그래프 배치를 검토할 수 있습니다."],
  ["Canonical graph has no linked reasoning activity visible to this approved read model.", "이 조회에서 표준 그래프에 연결된 추론 활동을 확인할 수 없습니다."],
  ["Reasoning output is linked to canonical incidents by prov:used/prov:generated.", "추론 결과는 prov:used와 prov:generated를 통해 표준 사고 기록에 연결돼 있습니다."],
  ["Approval remains internal-only; no browser write endpoint, actor policy, or promotion-decision transaction is exposed.", "반영 승인은 내부에서 처리합니다. 브라우저용 승인 경로, 수행자 정책, 승인 트랜잭션은 제공되지 않습니다."],
  ["Reasoning refresh requests remain internal-only; no browser write endpoint, actor policy, or scheduler transaction is exposed.", "추론 재실행은 내부에서 요청합니다. 브라우저용 요청 경로, 수행자 정책, 스케줄러 트랜잭션은 제공되지 않습니다."],
  ['Repair reported', '수리 완료 기록'],
  ['Revalidation passed', '재검증 통과'],
  ['Work order signed off', '작업지시 서명 완료'],
  ['Power stability confirmed', '전원 안정성 확인'],
  ['Recovery approval recorded', '최종 복구 승인 기록'],
  ['Unknown incident title', '사고 제목 미기록'],
  ['No governed recommendation is available', '기록된 권장 조치가 없습니다.'],
  ['No authoritative reasoning summary is available', '확인된 판단 요약이 없습니다.'],
  ['not ready', '복구 차단'], ['ready for review', '복구 검토 가능'],
  ['no active blocker, stale evidence, telemetry alert, or unsupported impact claim detected', '현재 차단 사유, 최신성 기준을 넘긴 근거, 원격 측정 경보, 근거가 없는 영향 기록이 감지되지 않았습니다.'],
  ['required recovery evidence is pending or failed', '필수 복구 근거가 대기 중이거나 검증에 실패했습니다.'],
  ['latest validation source state is unavailable', '검증 원천의 최신 상태를 확인할 수 없습니다.'],
  ['final approval pending', '최종 승인 대기'],
  ['missing impact observation', '영향 관측 기록 누락'], ['missing validation evidence', '검증 근거 누락'],
  ['missing work-order evidence', '작업지시 근거 누락'], ['Telemetry evidence supports impact observation.', '원격 측정 근거가 영향 관측 기록을 뒷받침합니다.'],
  ['Semantic trust finding requires review', '근거 신뢰도 검토가 필요합니다.'],
  ['Some semantic graph resources are missing provenance links.', '일부 그래프 기록에 출처 연결이 없습니다.'],
  ['Acknowledge restore blocker', '복구 차단 확인 기록'],
  ['Assign evidence review', '근거 검토 담당자 지정'],
  ['Record validation review', '검증 근거 검토 기록'],
  ['Request reasoning refresh', '추론 갱신 요청'],
  ['Record that an operator reviewed the restore-readiness blocker without changing canonical or reasoning graph state.', '운영자가 복구 차단 요인을 검토했다는 사실을 기록합니다. 표준 그래프와 추론 그래프는 그대로 유지합니다.'],
  ['Assign a trust or evidence issue to a controlled review owner without editing source evidence.', '원천 근거를 보존하면서 신뢰도 또는 근거 문제를 승인된 검토 담당자에게 배정합니다.'],
  ['Record operator review of validation evidence without overwriting canonical validation evidence.', '표준 검증 근거를 보존하면서 운영자의 검토 결과를 기록합니다.'],
  ['Request an internal reasoning refresh for the selected incident or asset scope while preserving current approved graph state.', '현재 승인된 그래프를 보존하면서 선택한 사고 또는 자산의 내부 추론 갱신을 요청합니다.'],
  ['Creates an audited local request only; no operational system is mutated.', '감사 대상인 로컬 요청을 생성합니다. 운영 시스템에는 쓰지 않습니다.'],
  ['The backend action contract marks this action as disabled.', '백엔드 조치 규칙에서 이 작업을 비활성화했습니다.'],
  ['This action is informational in the current local workflow.', '현재 로컬 흐름에서 이 조치는 참고용입니다.'],
  ['Required incident provenance is missing.', '필수 사고 출처가 누락됐습니다.'],
  ['Restore-readiness evidence is missing.', '복구 준비 판단 근거가 누락됐습니다.'],
  ['Trust-finding evidence is missing.', '신뢰도 판단 근거가 누락됐습니다.'],
  ['Validation evidence is missing.', '검증 근거가 누락됐습니다.'],
])

export function koreanContent(source: string) {
  return translations.get(source) ?? findingContent(source) ?? (/[가-힣]/.test(source) ? source : null)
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

const signalLabels: [string, string][] = [
  ['workflow status', '작업 흐름 상태'], ['work order status', '작업지시 상태'],
  ['work-order status', '작업지시 상태'], ['validation status', '검증 상태'],
  ['telemetry status', '원격 측정 상태'], ['evidence confidence', '근거 신뢰도'],
  ['mitigation state', '완화 조치 상태'], ['redundancy state', '이중화 상태'], ['vendor state', '공급업체 상태'],
]

function findingClause(source: string): string | null {
  const exact = translations.get(source)
  if (exact) return exact
  const blocker = /^active recovery blocker: (.+)$/.exec(source)
  if (blocker) {
    const reason = findingClause(blocker[1])
    return reason && `현재 복구 차단 · ${reason}`
  }
  for (const [prefix, label] of signalLabels) {
    if (source.startsWith(prefix + ' ')) {
      const value = displayValues.get(valueKey(source.slice(prefix.length + 1)))
      return value ? `${label} · ${value}` : null
    }
  }

  const downstream = /^downstream dependency remains exposed via (\S+)$/.exec(source)
  if (downstream) return `하위 의존 경로에 영향 위험이 남아 있습니다 (${downstream[1]})`
  const stale = /^stale evidence timestamp (\S+)$/.exec(source)
  if (stale) return `최신성 기준을 넘긴 근거 시각 · ${stale[1]}`
  const approval = /^ready for review; final approval (\S+) recorded$/.exec(source)
  if (approval) return `복구 검토 가능 · 최종 승인 기록 ${approval[1]}`
  const delay = /^(\d+(?:\.\d+)?)h over threshold$/.exec(source)
  if (delay) return `기준보다 ${koreanHours(Number(delay[1]))} 지연`
  const finding = /^(Dependency exposure|Blast radius) (?:from )?(\S+) (through|to) (\S+)$/.exec(source)
  if (finding) return finding[3] === 'through'
    ? `${finding[2]}의 의존 경로 노출 · ${finding[4]}`
    : `${finding[2]}에서 ${finding[4]}까지 영향 범위`
  const conflict = /^Validation evidence for (\S+) contains both passing and failing statuses: (.+)$/.exec(source)
  if (conflict) {
    const states = conflict[2].split(', ').map((state) => displayValues.get(valueKey(state)))
    return states.every(Boolean) ? `${conflict[1]}의 검증 근거에 통과와 실패 상태가 함께 기록돼 있습니다 (${states.join(', ')}).` : null
  }
  const review = /^Validation evidence (\S+) requires review because status is (.+)$/.exec(source)
  if (review) {
    const status = displayValues.get(valueKey(review[2]))
    return status ? `${review[1]} 검증 근거를 검토해야 합니다 (기록된 상태 · ${status}).` : null
  }
  const gap = /^Telemetry evidence (\S+) has gap status (.+)$/.exec(source)
  if (gap) {
    const status = displayValues.get(valueKey(gap[2]))
    return status ? `원격 측정 근거 ${gap[1]}에 데이터 공백이 기록됐습니다 (상태 · ${status}).` : null
  }
  const confidence = /^Low-confidence evidence (\S+) reports confidence state (.+)$/.exec(source)
  if (confidence) {
    const status = displayValues.get(valueKey(confidence[2]))
    return status ? `신뢰도가 낮은 근거 ${confidence[1]}의 기록된 상태는 ‘${status}’입니다.` : null
  }
  return null
}

function findingContent(source: string): string | null {
  const sentence = source.replace(/\.$/, '')
  const finding = /^(Recovery blocker|Restore readiness) for (\S+): (.+)$/.exec(sentence)
  if (!finding) return findingClause(sentence)
  const whole = findingClause(finding[3])
  const clauses = whole ? [whole] : finding[3].split('; ').map(findingClause)
  if (clauses.some((clause) => clause == null)) return null
  const label = finding[1] === 'Recovery blocker' ? '복구 차단 사유' : '복구 준비 상태'
  return `${finding[2]} ${label} · ${[...new Set(clauses)].join(' / ')}`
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
