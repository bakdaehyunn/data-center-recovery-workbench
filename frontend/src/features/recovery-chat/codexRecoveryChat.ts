import { SEMANTIC_API_BASE_URL } from '../../semanticRuntimeConfig'

export type CodexSource = { id: string; label: string; fields: Record<string, unknown> }
export type CodexFacts = { readiness: string; asOf?: string; revision?: string; stageLabel?: string; delayHours?: number; delayStage?: string }
export type CodexAnswerRow = { text: string; citations: string[] }
export type CodexReply =
  | { status: 'answered'; incidentId: string; facts: CodexFacts; headline: string; timeScope: string; evidence: CodexAnswerRow[]; exceptions: CodexAnswerRow[]; nextActions: CodexAnswerRow[]; sources: CodexSource[] }
  | { status: 'queue' | 'clarify' | 'busy' | 'event-unavailable' | 'unavailable'; incidentId?: string; facts?: CodexFacts; sources?: CodexSource[] }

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
