import { reviewPriorityLabels, type ReviewPriorityAssessment } from './reviewPriorityModel'

export function ReviewPriority({ assessment }: { assessment: ReviewPriorityAssessment }) {
  return <div className="review-priority" data-assessment={assessment.assessmentId}>
    <strong>{reviewPriorityLabels[assessment.status]}</strong>
    <span>{assessment.reason}</span>
    <small>{assessment.evidenceRefs.map(({ id }) => id).join(' · ')}</small>
    {assessment.missingEvidence ? <small>확인할 기록 · {assessment.missingEvidence}</small> : null}
  </div>
}
