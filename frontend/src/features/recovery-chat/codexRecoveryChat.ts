import type { ReviewPriorityAssessment } from '../recovery-queue'
import { SEMANTIC_API_BASE_URL } from '../../semanticRuntimeConfig'

export type CodexSource = { id: string; label: string; fields: Record<string, unknown> }
export type CodexFacts = { readiness: string; asOf?: string; revision?: string; stageLabel?: string; delayHours?: number; delayStage?: string }
export type CodexAnswerRow = { text: string; citations: string[] }
export type CodexReply =
  | { status: 'review'; incidentId: string; reviewPriority?: ReviewPriorityAssessment }
  | { status: 'answered'; incidentId: string; facts: CodexFacts; headline: string; timeScope: string; evidence: CodexAnswerRow[]; exceptions: CodexAnswerRow[]; nextActions: CodexAnswerRow[]; sources: CodexSource[] }
  | { status: 'queue' | 'clarify' | 'busy' | 'event-unavailable' | 'unavailable'; incidentId?: string; facts?: CodexFacts; sources?: CodexSource[]; reason?: string; requestedIncidentId?: string; incidentIds?: string[]; contextIncidentId?: string; candidateIncidentId?: string }

export const codexChatEnabled = import.meta.env.VITE_RECOVERY_CODEX_CHAT === 'true'

export async function askCodexRecovery(input: {
  question: string
  incidentId?: string
  revision?: string
  snapshotId?: string
  priorRevision?: string
  history: string[]
}, signal: AbortSignal): Promise<CodexReply> {
  const response = await fetch(`${SEMANTIC_API_BASE_URL}/semantic/recovery-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  const result: CodexReply = await response.json()
  if (!response.ok && result.status !== 'busy' && result.status !== 'unavailable') return { status: 'unavailable' }
  return result
}

export function codexReadiness(status: string) {
  switch (status) {
    case 'APPROVAL_RECORDED': return '정상 운영 복귀 승인 기록이 확인됩니다.'
    case 'READY':
    case 'READY_FOR_REVIEW': return '복구를 검토할 수 있습니다.'
    case 'BLOCKED':
    case 'NOT_READY': return '현재 복구 조건이 충족되지 않았습니다.'
    case 'NEEDS_REVIEW': return '복구 조건 확인이 필요합니다.'
    default: return '현재 기록으로 정상 운영 복귀 여부를 확인할 수 없습니다.'
  }
}


export function codexDecisionLabel(status: string) {
  switch (status) {
    case 'APPROVAL_RECORDED': return '복구 승인 기록 확인'
    case 'READY':
    case 'READY_FOR_REVIEW': return '복구 검토 가능 · 최종 승인 확인 필요'
    case 'BLOCKED':
    case 'NOT_READY': return '복구 보류'
    case 'NEEDS_REVIEW': return '복구 조건 확인 대기'
    default: return '복구 판단 유보'
  }
}

// Clarification is not a recovery decision, and does not change the active case.
export function codexClarification(reply: {
  reason?: string
  requestedIncidentId?: string
  incidentIds?: string[]
  contextIncidentId?: string
  candidateIncidentId?: string
}) {
  if (reply.reason === 'incident-not-found' && reply.requestedIncidentId) {
    return `${reply.requestedIncidentId} 사고를 현재 조회 대상에서 확인할 수 없습니다. 사고 번호를 다시 확인해 주세요.`
  }
  if (reply.reason === 'multiple-incidents' && reply.incidentIds?.length) {
    return `${reply.incidentIds.join(', ')} 중 어느 사고를 조회할까요? 사고 번호 하나를 입력해 주세요.`
  }
  if (reply.reason === 'context-switch' && reply.contextIncidentId && reply.candidateIncidentId) {
    return `앞서 확인한 ${reply.contextIncidentId} 사고와 다른 ${reply.candidateIncidentId} 사고를 말씀하시는 건가요? 조회할 사고 번호를 입력해 주세요.`
  }
  if (reply.reason === 'confirm-incident' && reply.candidateIncidentId) {
    return `${reply.candidateIncidentId} 사고를 말씀하시는 건가요? 맞다면 사고 번호를 입력해 주세요.`
  }
  return '어떤 사고인지 확인할 수 없습니다. 사고 번호를 입력하거나 대기 목록에서 선택하세요.'
}
