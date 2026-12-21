import type { OntologyActionAffordance } from './recoveryCaseModel'
import type { OntologyActionSubmission } from '../../ontologyActionApi'

const supportedActions = new Set(['AcknowledgeRestoreBlocker', 'AssignEvidenceReview', 'RecordValidationReview'])

export type ActionInputValues = {
  actorId: string
  actionReason: string
  assignedTeam?: string
  assigneeId?: string
  reviewedStatus?: string
  reviewSummary?: string
}

function target(action: OntologyActionAffordance, role: string) {
  return action.target_objects.find((item) => item.role === role && item.resource_uri.startsWith('urn:dcai:'))
}

export function actionAvailability(action: OntologyActionAffordance) {
  if (action.status !== 'AVAILABLE_FOR_LOCAL_AUDIT') {
    return { available: false, reason: action.disabled_reasons[0] ?? '백엔드 조치 규칙에서 이 작업을 비활성화했습니다.' }
  }
  if (!supportedActions.has(action.action_id)) return { available: false, reason: '현재 로컬 흐름에서 이 조치는 참고용입니다.' }
  if (!action.incident_uri || !action.source_record_uri) return { available: false, reason: '필수 사고 출처가 누락됐습니다.' }
  if (action.action_id === 'AcknowledgeRestoreBlocker' && !target(action, 'RestoreReadinessFinding')) return { available: false, reason: '복구 준비 판단 근거가 누락됐습니다.' }
  if (action.action_id === 'AssignEvidenceReview' && !target(action, 'TrustFinding')) return { available: false, reason: '신뢰도 판단 근거가 누락됐습니다.' }
  if (action.action_id === 'RecordValidationReview' && !target(action, 'ValidationEvidence')) return { available: false, reason: '검증 근거가 누락됐습니다.' }
  return { available: true, reason: '감사 대상인 로컬 요청을 생성합니다. 운영 시스템에는 쓰지 않습니다.' }
}

export function buildActionSubmission(action: OntologyActionAffordance, values: ActionInputValues): OntologyActionSubmission | null {
  if (!values.actorId.trim() || !values.actionReason.trim()) return null
  const base = {
    action_id: action.action_id,
    actor_id: values.actorId.trim(),
    action_reason: values.actionReason.trim(),
    incident_uri: action.incident_uri,
    source_record_uri: action.source_record_uri,
  }
  if (action.action_id === 'AcknowledgeRestoreBlocker') {
    const readiness = target(action, 'RestoreReadinessFinding')
    if (!readiness) return null
    return { ...base, restore_readiness_finding_uri: readiness.resource_uri, recovery_blocker_uri: target(action, 'RecoveryBlocker')?.resource_uri }
  }
  if (action.action_id === 'AssignEvidenceReview') {
    const trust = target(action, 'TrustFinding')
    if (!trust) return null
    if (!values.assignedTeam?.trim()) return null
    return { ...base, trust_finding_uri: trust.resource_uri, assigned_team: values.assignedTeam.trim(), assignee_id: values.assigneeId?.trim() || undefined }
  }
  if (action.action_id === 'RecordValidationReview') {
    const validation = target(action, 'ValidationEvidence')
    if (!validation) return null
    if (!values.reviewedStatus?.trim() || !values.reviewSummary?.trim()) return null
    return {
      ...base,
      validation_evidence_uri: validation.resource_uri,
      reviewed_status: values.reviewedStatus.trim(),
      review_summary: values.reviewSummary.trim(),
      supporting_evidence_uri: validation.resource_uri,
    }
  }
  return null
}
