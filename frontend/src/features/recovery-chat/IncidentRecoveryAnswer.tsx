import { useEffect, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'
import { EvidenceText } from './EvidenceText'
import { koreanContent, koreanHours, koreanValue } from '../recovery-case'
import { buildRunbookGuidance, getRunbookStagePolicy, handoffPath, SimulationDecision, useRecoveryCase, type RequestDetail } from '../recovery-case'
import type { RecoverySource } from './RecoverySourcePanel'

type OpenSource = (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void

export function IncidentRecoveryAnswer({ incidentId, topic, interactionId, onOpen, onCaseSnapshot }: {
  incidentId: string
  interactionId: string
  topic: 'recovery' | 'elapsed' | 'delay' | 'readiness'
  onOpen: OpenSource
  onCaseSnapshot: (interactionId: string, snapshot: CaseSnapshot) => void
}) {
  const { detail, simulation, semantic, loading, error, failure, resourceFailures, refresh } = useRecoveryCase(incidentId, 'evidence', interactionId)
  const resourceFailure = topic === 'readiness' ? resourceFailures.evidence
    : topic === 'elapsed' ? resourceFailures.timeline : resourceFailures.evidence ?? resourceFailures.timeline
  useEffect(() => {
    if (!loading) onCaseSnapshot(interactionId, { detail: error || resourceFailure ? null : detail, simulation, semantic })
  }, [detail, error, interactionId, loading, onCaseSnapshot, resourceFailure, semantic, simulation])
  if (loading) return <p role="status">{incidentId}의 복구 기록을 확인하고 있습니다…</p>
  if (!detail || error || resourceFailure) return (
    <RecoveryRequestFailure message={topic === 'readiness' ? '현재 복구 가능 여부를 확인할 수 없습니다.' : `${incidentId}의 복구 기록을 조회할 수 없습니다.`} failure={failure ?? resourceFailure} interactionId={interactionId} retry={refresh} />
  )
  const openCitation: OpenSource = (event, source) => onOpen(event, { ...source, revision: simulation?.sharedRevision ? simulation.revision : undefined })
  const stage = detail.request.current_stage
  const workflow = detail.timeline.findLast((event) => event.event_type === 'WORKFLOW_STAGE' && event.stage === stage)
  const timing = workflow?.timing
  const recordedDelay = !resourceFailures.timeline && workflow && timing && timing.delay_hours != null && timing.delay_hours > 0 ? (
    <p>
      {koreanValue(stage)} 단계 기록 · {timing.duration_hours != null ? `경과 ${koreanHours(timing.duration_hours)} · ` : ''}
      <strong>지연 {koreanHours(timing.delay_hours)}</strong>{' '}
      <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'workflow', incidentId, id: workflow.event_id })}>{workflow.event_id}</button>
    </p>
  ) : null
  if (simulation && (topic === 'readiness' || topic === 'recovery')) {
    return <>
      <SimulationDecision review={simulation} onEvidence={(record, event) => onOpen(event, { kind: 'simulation-evidence', record })} />
      {recordedDelay}
      <Link className="button secondary" to={handoffPath(simulation)}>Open handoff</Link>
    </>
  }
  if (topic === 'readiness') {
    if (!semantic?.incidentEvidence?.found) return <RecoveryRequestFailure message="현재 복구 가능 여부를 확인할 수 없습니다." interactionId={interactionId} retry={refresh} />
    return <><RecoveryReadiness detail={detail} onOpen={onOpen} />{recordedDelay}</>
  }

  const evidenceAvailable = semantic?.incidentEvidence?.found === true
  const workflowLink = workflow ? <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'workflow', incidentId, id: workflow.event_id })}>{workflow.event_id} · {koreanValue(workflow.event_status)}</button> : null

  if (topic !== 'recovery') {
    const duration = workflow?.timing?.duration_hours
    const delay = workflow?.timing?.delay_hours
    const threshold = workflow?.timing?.threshold_hours
    const policy = topic === 'delay' ? getRunbookStagePolicy(incidentId, stage) : null
    return (
      <>
        <p><strong>{incidentId}</strong> · {koreanValue(stage)} 단계</p>
        {duration == null ? <p>이 단계의 경과 시간은 기록돼 있지 않습니다.</p> : <p>이 단계에서 기록된 경과 시간은 <strong>{koreanHours(duration)}</strong>.</p>}
        {delay != null && delay > 0 ? <p>기록된 지연 시간은 <strong>{koreanHours(delay)}</strong>.</p> : null}
        {topic === 'delay' ? (
          <>
            {policy ? (
              <p>런북 기준 시간은 <strong>{koreanHours(policy.thresholdHours)}</strong> · <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'runbook', ...policy.citation })}>{policy.citation.documentId} v{policy.citation.version} §{policy.citation.sectionId}</button></p>
            ) : threshold == null ? <p>이 워크플로 단계의 기준 시간은 기록돼 있지 않습니다.</p> : <p>워크플로에 기록된 단계 기준은 <strong>{koreanHours(threshold)}</strong>.</p>}
            <DelayEvidence detail={detail} workflowId={workflow?.event_id} hasThreshold={policy != null || threshold != null} evidenceLoaded={semantic?.incidentEvidence != null} onOpen={openCitation} />
          </>
        ) : null}
        {workflowLink}
      </>
    )
  }

  return (
    <>
      <p><strong>{incidentId}</strong> · {koreanValue(stage)} 단계. {detail.restore_readiness.status === 'NOT_READY' ? '복구가 차단돼 있습니다.' : detail.restore_readiness.status === 'READY' ? '복구를 검토할 수 있습니다.' : '복구 가능 여부가 확인되지 않았습니다.'}</p>
      <div className="chat-citation-list">
        <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'case', incidentId, tab: 'overview' })}>Recorded readiness · {incidentId}</button>
        {workflowLink}
      </div>
      <p><strong>Who should do what?</strong></p>
      {!evidenceAvailable ? <p>연결된 근거를 조회하지 못해 담당자와 후속 조치를 확인할 수 없습니다.</p> : (
        <ul className="runbook-checks">
          {detail.validation_results.length ? detail.validation_results.map((record, index) => (
            <li key={`${record.validation_id}-${index}`}>
              <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
              {' · '}{record.validator_id ? `검증자 ${koreanValue(record.validator_id)}` : '검증자 미기록'} · {koreanValue(record.validation_status)}.
              {record.failure_reason || record.delay_reason ? <p>{note(record.failure_reason || record.delay_reason || '')}</p> : null}
            </li>
          )) : <li>연결된 검증 기록이 없습니다. 검증 담당자를 확인하고 해당 사고에 결과를 연결하세요.</li>}
          {detail.work_orders.length ? detail.work_orders.map((record, index) => (
            <li key={`${record.work_order_id}-${index}`}>
              <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'work-order', incidentId, id: record.work_order_id })}>{record.work_order_id}</button>
              {' · '}{record.assigned_engineer_id ?? (record.assigned_team === 'UNKNOWN' ? '작업지시 담당자 미기록' : koreanValue(record.assigned_team))} · {koreanValue(record.work_order_status)}.{record.delay_reason ? <p>{note(record.delay_reason)}</p> : null}
            </li>
          )) : <li>연결된 작업지시가 없습니다. 해당 작업지시와 담당자를 확인하세요.</li>}
        </ul>
      )}
      {detail.request.recommended_action !== 'No governed recommendation is available' ? <div><strong>Recorded next action</strong><EvidenceText source={detail.request.recommended_action} /></div> : null}
    </>
  )
}

export type CaseSnapshot = Pick<ReturnType<typeof useRecoveryCase>, 'detail' | 'simulation' | 'semantic'>

function RecoveryReadiness({ detail, onOpen }: { detail: RequestDetail; onOpen: OpenSource }) {
  const incidentId = detail.request.incident_id
  const status = detail.restore_readiness.status
  const hasPassingValidation = detail.validation_results.some((record) => record.validation_status.trim().toLowerCase() === 'passed')

  return (
    <>
      <p><strong>{incidentId}</strong> · {status === 'NOT_READY' ? '현재 복구는 차단 상태입니다.' : status === 'READY' ? '복구 검토가 가능합니다. 실제 복구 승인 기록은 별도로 확인해야 합니다.' : '현재 기록만으로는 복구 가능 여부를 확인할 수 없습니다.'}</p>
      <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'case', incidentId, tab: 'overview' })}>Recorded readiness · {incidentId}</button>
        <dl className="recovery-source-facts">
          <div>
            <dt>Revalidation result</dt>
            <dd>{hasPassingValidation ? '통과 기록이 있습니다. 어느 실행 결과인지 확인해야 재검증 결과로 사용할 수 있습니다.' : '재검증 통과 결과가 확인되지 않습니다. 재검증 담당자를 확인하고 결과를 기록해야 합니다.'}</dd>
            {detail.validation_results.map((record, index) => (
              <p key={`${record.validation_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
                {' · '}{koreanValue(record.validation_status)} · {record.validator_id ? `기록된 검증자 ${record.validator_id}` : '검증 담당자 미기록'}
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
                  {' · '}{koreanValue(record.work_order_status)} · {record.assigned_engineer_id ?? (record.assigned_team.toUpperCase() === 'UNKNOWN' ? '담당자 미기록' : koreanValue(record.assigned_team))}
                </p>
                {record.delay_reason ? <p><strong>Work-order note</strong> · {note(record.delay_reason)}</p> : null}
              </div>
            ))}
          </div>
        </dl>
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
        {!evidenceLoaded ? <li>검증 기록과 작업지시를 조회하지 못했습니다.</li> : (
          <>
            {detail.validation_results.length ? detail.validation_results.map((record, index) => (
              <li key={`${record.validation_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
                {matchesWorkflow(record) ? ` · ${note(record.delay_reason ?? '')}` : record.failure_reason ? ` · 검증 실패 기록 ${note(record.failure_reason)}` : ' · 이 단계에 연결된 지연 사유가 없습니다.'}
              </li>
            )) : <li>연결된 검증 기록이 없습니다.</li>}
            {detail.work_orders.length ? detail.work_orders.map((record, index) => (
              <li key={`${record.work_order_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'work-order', incidentId, id: record.work_order_id })}>{record.work_order_id}</button>
                {' · '}{koreanValue(record.work_order_status)}. {matchesWorkflow(record) ? note(record.delay_reason ?? '') : '이 단계에 연결된 지연 사유가 없습니다.'}
              </li>
            )) : <li>연결된 작업지시가 없습니다.</li>}
          </>
        )}
        {runbook.state === 'unassigned' ? <li>이 사고에 연결된 런북이 없습니다.</li> : runbook.state === 'document-unavailable'
          ? <li>연결된 런북 {runbook.assignment.id} v{runbook.assignment.version}을 확인할 수 없습니다.</li>
          : !hasThreshold ? <li>런북 {runbook.document.id} v{runbook.document.version}에 적용 가능한 기준 시간이 없습니다.</li> : null}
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

function note(source: string) {
  return koreanContent(source) ?? '자세한 내용은 연결된 원문에서 확인할 수 있습니다.'
}
