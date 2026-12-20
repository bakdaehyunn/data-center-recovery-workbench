import { useEffect, useState } from 'react'
import { StatusBadge } from '../../components/ui'
import { koreanValue } from '../recovery-case'
import { SemanticRequestError } from '../../semanticQueryClient'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'
import { EvidenceText } from './EvidenceText'
import { priorityTone } from '../../utils/format'
import { fetchFollowUpRecords, type FollowUpItem } from '../recovery-queue'

type Result = { state: 'loading' } | { state: 'failed'; failure: SemanticRequestError | null } | { state: 'ready'; rows: FollowUpItem[]; followUps: FollowUpItem[]; revision?: string }
type OpenCase = (button: HTMLButtonElement, incidentId: string, revision?: string) => void

function priorityOrder(level: string) {
  return level === 'CRITICAL' ? 0 : level === 'HIGH' ? 1 : 2
}

export function UrgentQueueAnswer({ incidentId, interactionId, onOpen }: { incidentId?: string; interactionId: string; onOpen: OpenCase }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    void fetchFollowUpRecords({ signal: controller.signal, interactionId }).then(({ followUps, revision }) => {
      if (controller.signal.aborted) return
      const rows = followUps.filter((row) => row.restore_readiness_status === 'NOT_READY' || priorityOrder(row.priority_level) < 2)
        .sort((left, right) => priorityOrder(left.priority_level) - priorityOrder(right.priority_level)
          || (right.estimated_capacity_risk_kw ?? -1) - (left.estimated_capacity_risk_kw ?? -1)
          || left.incident_id.localeCompare(right.incident_id))
      setResult({ state: 'ready', rows: rows.slice(0, 5), followUps, revision })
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
    return row ? <IncidentUrgency row={row} rank={result.rows.findIndex((item) => item.incident_id === incidentId) + 1}
      onOpen={(button, id) => onOpen(button, id, result.revision)} />
      : <p>현재 복구 대기 목록에서 {incidentId} 사고를 찾을 수 없습니다.</p>
  }
  if (!result.rows.length) return <p>현재 목록에서 복구 차단 상태이거나 우선순위가 최우선·높음인 사고를 찾지 못했습니다.</p>

  return (
    <>
      <p>기록된 최우선·높음 우선순위를 먼저 표시하고, 같은 그룹에서는 위험에 노출된 추정 용량이 큰 순서로 정렬합니다. 대시는 용량 추정치가 없다는 뜻입니다.</p>
      <div className="chat-table-scroll" tabIndex={0} aria-label="Cases to review first table">
        <table className="chat-queue-table" aria-label="Cases to review first">
          <thead><tr><th scope="col">Incident</th><th scope="col">Priority</th><th scope="col">Stage</th><th scope="col">Recovery</th><th scope="col">Capacity at risk</th></tr></thead>
          <tbody>{result.rows.map((row) => (
            <tr key={row.incident_id}>
              <th scope="row"><button className="chat-citation" type="button" onClick={(event) => onOpen(event.currentTarget, row.incident_id, result.revision)}>{row.incident_id}</button></th>
              <td><StatusBadge label={koreanValue(row.priority_level)} tone={priorityTone(row.priority_level)} icon={false} /></td>
              <td>{koreanValue(row.current_stage)}</td>
              <td>{koreanValue(row.restore_readiness_status)}</td>
              <td>{row.estimated_capacity_risk_kw == null ? '—' : `${row.estimated_capacity_risk_kw.toLocaleString()} kW`}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  )
}

function IncidentUrgency({ row, rank, onOpen }: { row: FollowUpItem; rank: number; onOpen: OpenCase }) {
  const impact = row.estimated_capacity_risk_kw == null ? null : `${row.estimated_capacity_risk_kw.toLocaleString()} kW`
  return (
    <>
      <p><button className="chat-citation" type="button" onClick={(event) => onOpen(event.currentTarget, row.incident_id)}>{row.incident_id}</button>
        {rank ? `은 현재 검토 목록의 ${rank}번째입니다.` : '은 현재 우선 검토 목록의 상위 5건에 포함되지 않습니다.'}
        {' '}기록된 우선순위는 <strong>{koreanValue(row.priority_level)}</strong>.</p>
      <ul className="runbook-checks">
        <li>Stage: <strong>{koreanValue(row.current_stage)}</strong> · Recovery: <strong>{koreanValue(row.restore_readiness_status)}</strong></li>
        <li>Estimated capacity at risk: <strong>{impact ?? '확인 불가'}</strong></li>
      </ul>
      {rank ? <p>기록된 최우선·높음 우선순위를 먼저 고려하고, 같은 그룹에서는 용량 위험 추정치로 순서를 정합니다.</p> : null}
      {row.restore_readiness_summary ? <div><strong>Recorded recovery finding</strong><EvidenceText source={row.restore_readiness_summary} /></div> : null}
    </>
  )
}
