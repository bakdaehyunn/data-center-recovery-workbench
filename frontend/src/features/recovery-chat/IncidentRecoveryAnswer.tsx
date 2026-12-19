import type { MouseEvent } from 'react'
import { formatHours, titleCase } from '../../utils/format'
import { buildRunbookGuidance, getRunbookStagePolicy, useRecoveryCase, type RequestDetail } from '../recovery-case'
import type { RecoverySource } from './RecoverySourcePanel'

type OpenSource = (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void

export function IncidentRecoveryAnswer({ incidentId, topic, onOpen }: {
  incidentId: string
  topic: 'recovery' | 'elapsed' | 'delay' | 'readiness'
  onOpen: OpenSource
}) {
  const { detail, semantic, loading, error } = useRecoveryCase(incidentId, 'evidence')
  if (loading) return <p role="status">{incidentId}의 복구 기록을 확인하고 있습니다…</p>
  if (!detail || error) return <p role="status">{incidentId}의 복구 기록을 조회할 수 없습니다.</p>
  if (topic === 'readiness') return <RecoveryReadiness detail={detail} evidenceLoaded={semantic?.incidentEvidence != null} onOpen={onOpen} />

  const stage = detail.request.current_stage
  const workflow = detail.timeline.findLast((event) => event.event_type === 'WORKFLOW_STAGE' && event.stage === stage)
  const evidenceAvailable = semantic?.incidentEvidence?.found === true
  const workflowLink = workflow ? <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'workflow', incidentId, id: workflow.event_id })}>{workflow.event_id} · {titleCase(workflow.event_status)}</button> : null

  if (topic !== 'recovery') {
    const duration = workflow?.timing?.duration_hours
    const delay = workflow?.timing?.delay_hours
    const threshold = workflow?.timing?.threshold_hours
    const policy = topic === 'delay' ? getRunbookStagePolicy(incidentId, stage) : null
    return (
      <>
        <p><strong>{incidentId}</strong> · {titleCase(stage)} stage</p>
        {duration == null ? <p>이 단계의 경과 시간은 기록돼 있지 않습니다.</p> : <p>이 단계에서 기록된 경과 시간은 <strong>{formatHours(duration)}</strong>.</p>}
        {delay != null && delay > 0 ? <p>기록된 지연 시간은 <strong>{formatHours(delay)}</strong>.</p> : null}
        {topic === 'delay' ? (
          <>
            {policy ? (
              <p>런북 기준 시간은 <strong>{formatHours(policy.thresholdHours)}</strong> · <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'runbook', ...policy.citation })}>{policy.citation.documentId} v{policy.citation.version} §{policy.citation.sectionId}</button></p>
            ) : threshold == null ? <p>이 워크플로 단계의 기준 시간은 기록돼 있지 않습니다.</p> : <p>워크플로에 기록된 단계 기준은 <strong>{formatHours(threshold)}</strong>.</p>}
            <DelayEvidence detail={detail} workflowId={workflow?.event_id} hasThreshold={policy != null || threshold != null} evidenceLoaded={semantic?.incidentEvidence != null} onOpen={onOpen} />
          </>
        ) : null}
        {workflowLink}
      </>
    )
  }

  return (
    <>
      <p><strong>{incidentId}</strong> is in <strong>{titleCase(stage)}</strong>. {detail.restore_readiness.status === 'NOT_READY' ? 'Recovery is blocked.' : `Readiness: ${detail.restore_readiness.status === 'READY' ? 'Ready for review' : titleCase(detail.restore_readiness.status)}.`}</p>
      {detail.restore_readiness.summary ? <p>{detail.restore_readiness.summary}</p> : null}
      <div className="chat-citation-list">
        <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'case', incidentId, tab: 'overview' })}>Recorded readiness · {incidentId}</button>
        {workflowLink}
      </div>
      <p><strong>Who should do what?</strong></p>
      {!evidenceAvailable ? <p>The linked evidence could not be verified, so the responsible person and next action cannot be confirmed.</p> : (
        <ul className="runbook-checks">
          {detail.validation_results.length ? detail.validation_results.map((record, index) => (
            <li key={`${record.validation_id}-${index}`}>
              <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
              {' · '}{record.validator_id ? `기록된 검증자 ${record.validator_id}` : 'Validator is not recorded'}. Status: {titleCase(record.validation_status)}.{record.failure_reason ? ` Recorded reason: ${record.failure_reason}` : ''}
            </li>
          )) : <li>No validation record is linked. Confirm who owns validation and attach the result to this incident.</li>}
          {detail.work_orders.length ? detail.work_orders.map((record, index) => (
            <li key={`${record.work_order_id}-${index}`}>
              <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'work-order', incidentId, id: record.work_order_id })}>{record.work_order_id}</button>
              {' · '}{record.assigned_engineer_id ?? (record.assigned_team === 'UNKNOWN' ? 'Work-order owner is not recorded' : record.assigned_team)}. Status: {titleCase(record.work_order_status)}.
            </li>
          )) : <li>No work order is linked. Find or link the associated work order and verify its owner before assigning a follow-up.</li>}
        </ul>
      )}
      {detail.request.recommended_action !== 'No governed recommendation is available' ? <p>Recorded next action: {detail.request.recommended_action}</p> : null}
    </>
  )
}

function RecoveryReadiness({ detail, evidenceLoaded, onOpen }: { detail: RequestDetail; evidenceLoaded: boolean; onOpen: OpenSource }) {
  const incidentId = detail.request.incident_id
  const status = detail.restore_readiness.status
  const hasPassingValidation = detail.validation_results.some((record) => record.validation_status.trim().toLowerCase() === 'passed')

  return (
    <>
      <p><strong>{incidentId}</strong> · {status === 'NOT_READY' ? '현재 복구는 차단 상태입니다.' : status === 'READY' ? '복구 검토가 가능합니다. 실제 복구 승인 기록은 별도로 확인해야 합니다.' : '현재 기록만으로는 복구 가능 여부를 확인할 수 없습니다.'}</p>
      <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'case', incidentId, tab: 'overview' })}>Recorded readiness · {incidentId}</button>
      {evidenceLoaded ? (
        <dl className="recovery-source-facts">
          <div>
            <dt>Revalidation result</dt>
            <dd>{hasPassingValidation ? '통과 기록이 있습니다. 어느 실행 결과인지 확인해야 재검증 결과로 사용할 수 있습니다.' : '재검증 통과 결과가 확인되지 않습니다. 재검증 담당자를 확인하고 결과를 기록해야 합니다.'}</dd>
            {detail.validation_results.map((record, index) => (
              <p key={`${record.validation_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
                {' · '}{titleCase(record.validation_status)} · {record.validator_id ? `기록된 검증자 ${record.validator_id}` : '검증 담당자 미기록'}
              </p>
            ))}
          </div>
          <div>
            <dt>Work-order signoff</dt>
            <dd>{detail.work_orders.length ? '기록된 서명 상태와 담당자를 확인하세요.' : '연결된 작업지시가 없습니다. 작업지시 시스템에서 서명 상태와 담당자를 확인해야 합니다.'}</dd>
            {detail.work_orders.map((record, index) => (
              <div key={`${record.work_order_id}-${index}`}>
                <p>
                  <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'work-order', incidentId, id: record.work_order_id })}>{record.work_order_id}</button>
                  {' · '}{titleCase(record.work_order_status)} · {record.assigned_engineer_id ?? (record.assigned_team.toUpperCase() === 'UNKNOWN' ? 'Owner is not recorded' : record.assigned_team)}
                </p>
                {record.delay_reason ? <p>Recorded work-order note: <q>{record.delay_reason}</q></p> : null}
              </div>
            ))}
          </div>
        </dl>
      ) : <p>근거를 조회하지 못했습니다. 재검증 결과, 서명 상태, 담당자를 확인할 수 없습니다.</p>}
    </>
  )
}

function DelayEvidence({ detail, workflowId, hasThreshold, evidenceLoaded, onOpen }: {
  detail: RequestDetail
  workflowId?: string
  hasThreshold: boolean
  evidenceLoaded: boolean
  onOpen: (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void
}) {
  const incidentId = detail.request.incident_id
  const runbook = buildRunbookGuidance(detail)
  const matchesWorkflow = (record: { delay_event_id?: string; delay_reason?: string }) => Boolean(workflowId && record.delay_event_id === workflowId && record.delay_reason?.trim())
  const hasCause = evidenceLoaded && [...detail.validation_results, ...detail.work_orders].some(matchesWorkflow)

  return (
    <>
      <p><strong>{hasCause ? 'Recorded delay cause' : 'Linked records checked'}</strong></p>
      <ul className="runbook-checks">
        {!evidenceLoaded ? <li>The validation and work-order records could not be checked.</li> : (
          <>
            {detail.validation_results.length ? detail.validation_results.map((record, index) => (
              <li key={`${record.validation_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
                {matchesWorkflow(record) ? ` · ${record.delay_reason}` : record.failure_reason ? ` · Recorded validation failure: ${record.failure_reason}` : ' · No delay reason linked to this workflow event.'}
              </li>
            )) : <li>No validation record is linked to this incident.</li>}
            {detail.work_orders.length ? detail.work_orders.map((record, index) => (
              <li key={`${record.work_order_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'work-order', incidentId, id: record.work_order_id })}>{record.work_order_id}</button>
                {' · '}{titleCase(record.work_order_status)}. {matchesWorkflow(record) ? record.delay_reason : 'No delay reason linked to this workflow event.'}
              </li>
            )) : <li>No work order is linked to this incident.</li>}
          </>
        )}
        {runbook.state === 'unassigned' ? <li>No runbook is assigned to this incident.</li> : runbook.state === 'document-unavailable'
          ? <li>The assigned runbook {runbook.assignment.id} v{runbook.assignment.version} could not be checked.</li>
          : !hasThreshold ? <li>Assigned runbook: {runbook.document.id} v{runbook.document.version}. No applicable stage threshold was found.</li> : null}
      </ul>
      {!hasCause ? <p>현재 기록만으로는 지연 원인을 확인할 수 없습니다.</p> : null}
      {!hasCause || !hasThreshold ? (
        <>
          <p><strong>What to check next</strong></p>
          <ul className="runbook-checks">
            {!hasThreshold ? <li>단계 진입 시점에 적용된 런북이나 정책에서 기준 시간과 버전을 확인하세요.</li> : null}
            {!hasCause ? <><li>이 단계의 검증 로그에서 보류, 실패, 재검증의 시각과 사유를 확인하세요.</li><li>연결된 작업지시의 보류 이력과 교대 인수인계 기록에서 해당 지연 구간의 사유를 확인하세요.</li></> : null}
          </ul>
        </>
      ) : null}
    </>
  )
}
