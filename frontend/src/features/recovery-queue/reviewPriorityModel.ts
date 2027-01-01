import type { FollowUpItem } from './recoveryQueueModel'

export type ReviewPriorityStatus = 'IMMEDIATE_REVIEW' | 'PRIORITY_REVIEW' | 'ROUTINE_REVIEW' | 'ASSESSMENT_DEFERRED'
export type ReviewPriorityAssessment = {
  assessmentId: string
  status: ReviewPriorityStatus
  ruleId: string
  reason: string
  policyId: string
  policyVersion: string
  asOf: string
  revision: string
  delayHours?: number
  evidenceRefs: { id: string; uri: string }[]
  missingEvidence?: string | null
}

export const reviewPriorityLabels: Record<ReviewPriorityStatus, string> = {
  IMMEDIATE_REVIEW: '즉시 확인',
  PRIORITY_REVIEW: '우선 확인',
  ROUTINE_REVIEW: '정기 확인',
  ASSESSMENT_DEFERRED: '판단 유보',
}

const order = Object.keys(reviewPriorityLabels)

export function compareReviewPriority(left: FollowUpItem, right: FollowUpItem) {
  const rank = (row: FollowUpItem) => row.review_priority ? order.indexOf(row.review_priority.status) : order.length
  return rank(left) - rank(right)
    || (right.estimated_capacity_risk_kw ?? -1) - (left.estimated_capacity_risk_kw ?? -1)
    || (right.review_priority?.delayHours ?? -1) - (left.review_priority?.delayHours ?? -1)
    || left.incident_id.localeCompare(right.incident_id)
}
