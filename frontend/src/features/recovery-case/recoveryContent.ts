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
  ['Final recovery approval', '최종 복구 승인'],
  ['Approved recovery for the INC-001 scope based on VAL-001-RERUN, WO-001-SIGNOFF and EVIDENCE-001-CLEAR.',
    'VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-CLEAR를 근거로 INC-001의 정상 운영 복귀를 승인했습니다.'],
])

export function koreanContent(source: string) {
  return translations.get(source) ?? (/[가-힣]/.test(source) ? source : null)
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
])

export function koreanValue(value: string) {
  return displayValues.get(value.trim().toUpperCase().replace(/[_-]+/g, ' ')) ?? value
}

export function koreanHours(hours: number) {
  return `${hours.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}시간`
}
