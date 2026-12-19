import { SEMANTIC_API_BASE_URL } from '../../semanticRuntimeConfig'

export type SimulationEvidence = {
  id: string
  title: string
  original: string
  at: string
  actor: string
  sourceSystem?: string
  sourceRecordId?: string
  recordVersion?: number
  deliverAt?: string
  receivedAt?: string
}

export type SimulationReview = {
  revision: string
  incidentId: string
  asOf: string
  status: 'BLOCKED' | 'NEEDS_REVIEW' | 'READY_FOR_REVIEW' | 'UNKNOWN'
  approvalId?: string
  validationSource: { status: 'CURRENT' | 'DISCONNECTED' | 'STALE'; lastSuccessAt: string }
  gates: { key: 'validation' | 'signoff' | 'operations'; state: 'BLOCKED' | 'MISSING' | 'SATISFIED'; owner: string; evidenceId: string | null; openConditions: string[] }[]
  policyId: string
  evidence: SimulationEvidence[]
}

export class SimulationRevisionChanged extends Error {
  constructor() {
    super('사고 기록이 갱신됐습니다. 같은 시점의 근거를 다시 조회하세요.')
  }
}

export async function loadSimulationReview(revisions: ReadonlySet<string>, signal?: AbortSignal) {
  if (!revisions.size) return null
  if (revisions.size !== 1) throw new SimulationRevisionChanged()
  const response = await fetch(`${SEMANTIC_API_BASE_URL}/semantic/ups-simulation`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('현재 복구 가능 여부를 확인할 수 없습니다.')
  const review: SimulationReview = await response.json()
  if (!revisions.has(review.revision)) throw new SimulationRevisionChanged()
  if (review.incidentId !== 'INC-001' || !Array.isArray(review.gates) || !Array.isArray(review.evidence)) {
    throw new Error('복구 판단 기록을 확인할 수 없습니다.')
  }
  return review
}

export function simulationHeadline(review: SimulationReview) {
  if (review.status === 'UNKNOWN') return '최신 검증 상태를 확인할 수 없습니다.'
  if (review.approvalId) return '정상 운영 복귀 승인 기록이 확인됩니다.'
  if (review.status === 'READY_FOR_REVIEW') return '복구 검토가 가능합니다. 최종 승인 기록은 아직 없습니다.'
  if (review.status === 'BLOCKED') return '현재 복구는 차단 상태입니다.'
  return '복구 판단에 필요한 근거를 확인하고 있습니다.'
}
