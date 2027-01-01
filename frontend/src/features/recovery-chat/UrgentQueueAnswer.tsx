import { Fragment, useEffect, useState } from 'react'
import { koreanValue } from '../recovery-case'
import { SemanticRequestError } from '../../semanticQueryClient'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'
import { EvidenceText } from './EvidenceText'
import { compareReviewPriority, ReviewPriority } from '../recovery-queue'
import { fetchFollowUpRecords, type FollowUpItem } from '../recovery-queue'

type Result = { state: 'loading' } | { state: 'failed'; failure: SemanticRequestError | null } | { state: 'ready'; rows: FollowUpItem[]; followUps: FollowUpItem[]; revision?: string }
type OpenCase = (button: HTMLButtonElement, incidentId: string, revision?: string) => void

export function UrgentQueueAnswer({ incidentId, interactionId, onOpen }: { incidentId?: string; interactionId: string; onOpen: OpenCase }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    void fetchFollowUpRecords({ signal: controller.signal, interactionId }).then(({ followUps, revision }) => {
      if (controller.signal.aborted) return
      const rows = [...followUps].sort(compareReviewPriority)
      setResult({ state: 'ready', rows, followUps, revision })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ state: 'failed', failure: error instanceof SemanticRequestError ? error : null })
    })
    return () => controller.abort()
  }, [attempt, interactionId])

  if (result.state === 'loading') return <p role="status">복구 대기 목록을 확인하고 있습니다…</p>
  if (result.state === 'failed') return <RecoveryRequestFailure message="복구 대기 목록을 조회할 수 없습니다." failure={result.failure} interactionId={interactionId} retry={() => {
    setResult({ state: 'loading' })
    setAttempt((value) => value + 1)
  }} />
  if (incidentId) {
    const row = result.followUps.find((item) => item.incident_id === incidentId)
    return row ? <IncidentUrgency row={row}
      onOpen={(button, id) => onOpen(button, id, result.revision)} />
      : <p>현재 복구 대기 목록에서 {incidentId} 사고를 찾을 수 없습니다.</p>
  }
  if (!result.rows.length) return <p>현재 목록에 확인할 사고가 없습니다.</p>

  const showPriority = result.rows.some((row) => row.review_priority)
  const deferred = result.rows.filter((row) => row.review_priority?.status === 'ASSESSMENT_DEFERRED').slice(0, 5)
  const rows = result.rows.filter((row) => row.review_priority?.status !== 'ASSESSMENT_DEFERRED').slice(0, 5)
  return (
    <>
      <p>{showPriority ? '대기 목록과 같은 검토 우선순위를 표시합니다. 판단 유보 사고는 별도로 표시합니다.' : '위험 추정 용량이 큰 사고부터 표시합니다.'}</p>
      <div className="chat-table-scroll" tabIndex={0} aria-label="Cases to review first table">
        <table className="chat-queue-table" aria-label="Cases to review first">
          <thead><tr><th scope="col">Incident</th>{showPriority ? <th scope="col">Review Priority</th> : null}<th scope="col">Stage</th><th scope="col">Recovery</th><th scope="col">Capacity at risk</th></tr></thead>
          <tbody>{[...rows, ...deferred].map((row, index) => (
            <Fragment key={row.incident_id}>
            {index === rows.length && deferred.length ? <tr><th colSpan={5} scope="rowgroup">Assessment Deferred</th></tr> : null}
            <tr>
              <th scope="row"><button className="chat-citation" type="button" onClick={(event) => onOpen(event.currentTarget, row.incident_id, result.revision)}>{row.incident_id}</button></th>
              {showPriority ? <td>{row.review_priority ? <ReviewPriority assessment={row.review_priority} /> : '산정 기록 없음'}</td> : null}
              <td>{koreanValue(row.current_stage)}</td>
              <td>{koreanValue(row.restore_readiness_status)}</td>
              <td>{row.estimated_capacity_risk_kw == null ? '—' : `${row.estimated_capacity_risk_kw.toLocaleString()} kW`}</td>
            </tr>
            </Fragment>
          ))}</tbody>
        </table>
      </div>
    </>
  )
}

function IncidentUrgency({ row, onOpen }: { row: FollowUpItem; onOpen: OpenCase }) {
  const impact = row.estimated_capacity_risk_kw == null ? null : `${row.estimated_capacity_risk_kw.toLocaleString()} kW`
  return (
    <>
      <p><button className="chat-citation" type="button" onClick={(event) => onOpen(event.currentTarget, row.incident_id)}>{row.incident_id}</button>
      </p>
      {row.review_priority ? <section aria-label="Review Priority"><strong>Review Priority</strong><ReviewPriority assessment={row.review_priority} /></section> : <p>검토 우선순위가 산정되지 않았습니다.</p>}
      <ul className="runbook-checks">
        <li>Stage: <strong>{koreanValue(row.current_stage)}</strong> · Recovery: <strong>{koreanValue(row.restore_readiness_status)}</strong></li>
        <li>Estimated capacity at risk: <strong>{impact ?? '확인 불가'}</strong></li>
      </ul>
      {row.restore_readiness_summary ? <div><strong>Recorded recovery finding</strong><EvidenceText source={row.restore_readiness_summary} /></div> : null}
    </>
  )
}
