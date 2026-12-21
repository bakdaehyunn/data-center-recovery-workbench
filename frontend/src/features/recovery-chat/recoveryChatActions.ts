import { buildRunbookGuidance, handoffNextChecks, type RequestDetail, type SimulationReview } from '../recovery-case'
import type { RecoverySource } from './RecoverySourcePanel'

type NextCheck = {
  label: string
  owner: string | null
  source?: RecoverySource
  policy?: RecoverySource
  supportingSource?: RecoverySource
  after?: string
}

const normalizeStatus = (value: string) => value.toLowerCase().replaceAll('_', '-')
const validationActions: Record<string, string> = {
  failed: '검증 실패 사유를 확인하고 재검증 결과를 기록해야 합니다.',
  'missing-final-validation': '최종 검증 결과가 기록됐는지 확인해야 합니다.',
  'awaiting-transfer-test': '전원 전환 시험 결과를 확인해야 합니다.',
  'awaiting-temperature-stabilization': '온도 안정화 관찰 결과를 확인해야 합니다.',
  'secondary-validation-conflict': '서로 다른 검증 결과 중 현재 적용할 결과를 확인해야 합니다.',
  'restore-readiness-blocked': '복구 검증의 미충족 조건을 확인해야 합니다.',
  'manual-confirmation-required': '수동 확인 결과를 기록해야 합니다.',
  'pending-verification': '대기 중인 검증 결과를 확인해야 합니다.',
  'repeat-failure-observed': '반복 실패가 기록된 검증의 재확인 결과를 확인해야 합니다.',
}
const workInProgress = new Set(['blocked', 'awaiting-assignment', 'awaiting-dispatch', 'dispatched', 'in-progress', 'delayed', 'repair-window-delayed', 'field-dispatch-needed', 'conflict-review', 'manual-review', 'capacity-review'])

export function recoveryChatNextChecks(detail: RequestDetail, simulation: SimulationReview | null): NextCheck[] {
  if (simulation) {
    return handoffNextChecks(simulation).map((check) => {
      const record = simulation.evidence.find(({ id }) => id === check.evidenceId)
      return { label: check.label, owner: check.owner, source: record ? { kind: 'simulation-evidence', record } : undefined }
    })
  }

  const incidentId = detail.request.incident_id
  const guidance = buildRunbookGuidance(detail)
  const policyCheck = (kind: 'validation' | 'work-order', id: string) => guidance.state === 'available'
    ? guidance.checks.find((check) => check.recordKind === kind && check.recordId === id) : undefined
  const validations = detail.validation_results.filter((record) => Object.hasOwn(validationActions, normalizeStatus(record.validation_status)))
  const passingRecord = detail.validation_results.find((record) => ['passed', 'primary-validation-pass'].includes(normalizeStatus(record.validation_status)))
  const checks: NextCheck[] = validations.map((record) => {
    const policy = policyCheck('validation', record.validation_id)
    const conflicting = normalizeStatus(record.validation_status) === 'secondary-validation-conflict'
    return {
      label: conflicting && passingRecord ? '통과와 충돌 검증 기록이 함께 있습니다. 현재 적용할 결과를 확인하세요.'
        : policy?.instruction ?? validationActions[normalizeStatus(record.validation_status)],
      owner: record.validator_id ?? policy?.role ?? null,
      source: { kind: 'validation', incidentId, id: record.validation_id },
      policy: policy && { kind: 'runbook', ...policy.citation },
      supportingSource: conflicting && passingRecord ? { kind: 'validation', incidentId, id: passingRecord.validation_id } : undefined,
    }
  })

  for (const record of detail.work_orders) {
    const status = normalizeStatus(record.work_order_status)
    if (status !== 'awaiting-signoff' && !workInProgress.has(status)) continue
    const policy = policyCheck('work-order', record.work_order_id)
    checks.push({
      label: status === 'awaiting-signoff' ? '작업지시 서명 대기 중입니다. 적용할 검증 결과와 서명을 확인해야 합니다.'
        : status === 'blocked' ? '작업지시가 차단돼 있습니다. 담당 팀이 보류 사유와 재개 조건을 확인해야 합니다.'
          : status === 'delayed' || status === 'repair-window-delayed' ? '작업지시가 지연됐습니다. 담당 팀이 지연 사유와 다시 배정된 작업 시간을 확인해야 합니다.'
            : '작업지시가 완료되기 전입니다. 담당 팀이 진행 상황과 완료 기록을 확인해야 합니다.',
      owner: record.assigned_engineer_id ?? (record.assigned_team.toUpperCase() === 'UNKNOWN' ? policy?.role ?? null : record.assigned_team),
      source: { kind: 'work-order', incidentId, id: record.work_order_id },
      policy: policy && { kind: 'runbook', ...policy.citation },
      after: validations.length && status === 'awaiting-signoff' ? '검증 결과 확인 후' : undefined,
    })
  }
  return checks
}
