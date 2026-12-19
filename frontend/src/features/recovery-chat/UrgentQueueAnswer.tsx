import { useEffect, useState } from 'react'
import { StatusBadge } from '../../components/ui'
import { priorityTone, readinessLabel, titleCase } from '../../utils/format'
import { fetchFollowUpRecords, type FollowUpItem } from '../recovery-queue'

type Result = { state: 'loading' | 'failed' } | { state: 'ready'; rows: FollowUpItem[]; followUps: FollowUpItem[] }
type OpenCase = (button: HTMLButtonElement, incidentId: string) => void

function priorityOrder(level: string) {
  return level === 'CRITICAL' ? 0 : level === 'HIGH' ? 1 : 2
}

export function UrgentQueueAnswer({ incidentId, onOpen }: { incidentId?: string; onOpen: OpenCase }) {
  const [result, setResult] = useState<Result>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    void fetchFollowUpRecords({ signal: controller.signal }).then(({ followUps }) => {
      if (controller.signal.aborted) return
      const rows = followUps.filter((row) => row.restore_readiness_status === 'NOT_READY' || priorityOrder(row.priority_level) < 2)
        .sort((left, right) => priorityOrder(left.priority_level) - priorityOrder(right.priority_level)
          || (right.estimated_capacity_risk_kw ?? -1) - (left.estimated_capacity_risk_kw ?? -1)
          || left.incident_id.localeCompare(right.incident_id))
      setResult({ state: 'ready', rows: rows.slice(0, 5), followUps })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ state: 'failed' })
    })
    return () => controller.abort()
  }, [])

  if (result.state !== 'ready') return <p role="status">{result.state === 'loading' ? '복구 대기 목록을 확인하고 있습니다…' : '복구 대기 목록을 조회할 수 없습니다.'}</p>
  if (incidentId) {
    const row = result.followUps.find((item) => item.incident_id === incidentId)
    return row ? <IncidentUrgency row={row} rank={result.rows.findIndex((item) => item.incident_id === incidentId) + 1} onOpen={onOpen} />
      : <p>{incidentId} is unavailable in the current recovery queue.</p>
  }
  if (!result.rows.length) return <p>현재 목록에서 복구 차단 상태이거나 우선순위가 Critical·High인 사고를 찾지 못했습니다.</p>

  return (
    <>
      <p>기록된 Critical·High 우선순위를 먼저 표시하고, 같은 그룹에서는 위험에 노출된 추정 용량이 큰 순서로 정렬합니다. 대시는 용량 추정치가 없다는 뜻입니다.</p>
      <div className="chat-table-scroll" tabIndex={0} aria-label="Cases to review first table">
        <table className="chat-queue-table" aria-label="Cases to review first">
          <thead><tr><th scope="col">Incident</th><th scope="col">Priority</th><th scope="col">Stage</th><th scope="col">Recovery</th><th scope="col">Capacity at risk</th></tr></thead>
          <tbody>{result.rows.map((row) => (
            <tr key={row.incident_id}>
              <th scope="row"><button className="chat-citation" type="button" onClick={(event) => onOpen(event.currentTarget, row.incident_id)}>{row.incident_id}</button></th>
              <td><StatusBadge label={titleCase(row.priority_level)} tone={priorityTone(row.priority_level)} icon={false} /></td>
              <td>{titleCase(row.current_stage)}</td>
              <td>{row.restore_readiness_status === 'READY' ? 'Ready for review' : readinessLabel(row.restore_readiness_status)}</td>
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
        {' '}기록된 우선순위는 <strong>{titleCase(row.priority_level)}</strong>.</p>
      <ul className="runbook-checks">
        <li>Stage: <strong>{titleCase(row.current_stage)}</strong> · Recovery: <strong>{row.restore_readiness_status === 'READY' ? 'Ready for review' : readinessLabel(row.restore_readiness_status)}</strong></li>
        <li>Estimated capacity at risk: <strong>{impact ?? 'Unavailable'}</strong></li>
      </ul>
      {rank ? <p>기록된 Critical·High 우선순위를 먼저 고려하고, 같은 그룹에서는 용량 위험 추정치로 순서를 정합니다.</p> : null}
      {row.restore_readiness_summary ? <details><summary>Recorded recovery finding</summary><p>{row.restore_readiness_summary}</p></details> : null}
    </>
  )
}
