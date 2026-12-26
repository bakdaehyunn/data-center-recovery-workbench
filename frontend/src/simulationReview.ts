import { readSimulation, SimulationRevisionChanged } from './semanticSimulationClient'

export type SimulationEvidence = {
  id: string
  title: string
  original: string
  at: string
  actor: string
  sourceSystem?: string
  sourceRecordId?: string
  recordVersion?: number
  assetId?: string
  alarmState?: 'ACTIVE' | 'CLEARED'
  deliverAt?: string
  receivedAt?: string
}

export type SimulationReview = {
  revision: string
  incidentId: string
  asOf: string
  completed?: boolean
  sharedRevision?: boolean
  status: 'BLOCKED' | 'NEEDS_REVIEW' | 'READY_FOR_REVIEW' | 'UNKNOWN'
  approvalId?: string
  validationSource: { status: 'CURRENT' | 'DISCONNECTED' | 'STALE'; lastSuccessAt: string }
  alarmSource?: {
    status: 'CURRENT' | 'DISCONNECTED' | 'STALE' | 'CATCHING_UP' | 'CONFLICT'
    lastSuccessAt: string | null
    advertisedVersion: number
    publishedVersion: number
    queueStatus?: 'PENDING_OR_UNAVAILABLE'
    queueReceiptSummary?: { unconfirmed: number; queued: number; quarantined: number; oldestAt?: string | null } | null
  }
  gates: { key: 'validation' | 'signoff' | 'operations' | 'alarm'; state: 'BLOCKED' | 'MISSING' | 'SATISFIED'; owner: string; evidenceId: string | null; openConditions: string[] }[]
  policyId: string
  evidence: SimulationEvidence[]
}

export async function loadSimulationReview(revisions: ReadonlySet<string>, signal?: AbortSignal, historicalRevision?: string) {
  if (!revisions.size) return null
  if (revisions.size !== 1) throw new SimulationRevisionChanged()
  const response = await readSimulation(signal, historicalRevision)
  if (!response.ok) throw new Error('현재 복구 가능 여부를 확인할 수 없습니다.')
  const review: SimulationReview = await response.json()
  if (!revisions.has(review.revision)) throw new SimulationRevisionChanged()
  if (review.incidentId !== 'INC-001' || !Array.isArray(review.gates) || !Array.isArray(review.evidence)) {
    throw new Error('복구 판단 기록을 확인할 수 없습니다.')
  }
  return { ...review, sharedRevision: response.headers.get('X-Simulation-Revision') === review.revision }
}

export function simulationHeadline(review: SimulationReview) {
  if (review.alarmSource?.queueStatus === 'PENDING_OR_UNAVAILABLE') return '경보 접수와 판단 반영 사이에 미확인 기록이 있어 현재 판단을 유보합니다.'
  if (review.alarmSource && review.alarmSource.status !== 'CURRENT') return 'UPS 경보 원천을 확인할 수 없어 현재 복구 판단을 유보합니다.'
  if (review.status === 'UNKNOWN') return '최신 검증 상태를 확인할 수 없습니다.'
  if (review.approvalId) return '정상 운영 복귀 승인 기록이 확인됩니다.'
  if (review.status === 'READY_FOR_REVIEW') return '복구 검토가 가능합니다. 최종 승인 기록은 아직 없습니다.'
  if (review.status === 'BLOCKED') return '현재 복구는 차단 상태입니다.'
  return '복구 판단에 필요한 근거를 확인하고 있습니다.'
}

export function simulationReadinessStatus(review: SimulationReview) {
  if (review.status === 'READY_FOR_REVIEW') return 'READY'
  if (review.status === 'BLOCKED') return 'NOT_READY'
  return 'UNKNOWN'
}

export function handoffPath(review: SimulationReview) {
  const key = review.sharedRevision ? 'revision' : 'snapshot'
  return `/recovery-cases/${encodeURIComponent(review.incidentId)}?${new URLSearchParams({ [key]: review.revision })}#shift-handoff`
}

const nextChecks = {
  validation: '영향받은 랙의 A/B 전원을 재검증합니다.',
  signoff: '현재 통과한 재검증에 대한 서명을 확인합니다.',
  alarm: 'UPS A 경보 해소 기록을 확인합니다.',
  operations: '수리 후 전원 안정성 기록을 확인합니다.',
}

export function handoffNextChecks(review: SimulationReview) {
  if (review.status === 'UNKNOWN' || (review.alarmSource && review.alarmSource.status !== 'CURRENT')) {
    return [{ label: '원천 연결과 최신 근거의 반영 여부를 확인합니다.', owner: null, evidenceId: null }]
  }
  if (review.approvalId) return []
  const order = ['validation', 'signoff', 'alarm', 'operations']
  const pending = review.gates.filter((gate) => gate.state !== 'SATISFIED')
    .sort((left, right) => order.indexOf(left.key) - order.indexOf(right.key))
  if (!pending.length) return [{ label: '최종 승인 기록을 확인합니다.', owner: null, evidenceId: null }]
  const needsValidation = pending.some((gate) => gate.key === 'validation')
  return pending.map((gate) => ({
    label: gate.key === 'signoff' && needsValidation ? '재검증을 통과한 뒤 해당 기록의 서명을 확인합니다.' : gate.key === 'operations' && !review.alarmSource
      ? '경보 해소와 수리 후 전원 안정성 기록을 확인합니다.' : nextChecks[gate.key],
    owner: gate.evidenceId || gate.key !== 'validation' ? gate.owner : null,
    evidenceId: gate.evidenceId,
  }))
}
