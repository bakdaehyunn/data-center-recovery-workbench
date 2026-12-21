import { useEffect, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'
import { EvidenceText } from './EvidenceText'
import { koreanRecord, koreanHours, koreanValue } from '../recovery-case'
import { buildRunbookGuidance, getRunbookStagePolicy, handoffPath, SimulationDecision, useRecoveryCase, type RequestDetail, type SimulationReview } from '../recovery-case'
import { recoveryChatNextChecks } from './recoveryChatActions'
import type { RecoverySource } from './RecoverySourcePanel'

type OpenSource = (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void

export function IncidentRecoveryAnswer({ incidentId, topic, interactionId, revision, snapshotId, onOpen, onCaseSnapshot }: {
  incidentId: string
  interactionId: string
  revision?: string
  snapshotId?: string
  topic: 'recovery' | 'elapsed' | 'delay' | 'readiness'
  onOpen: OpenSource
  onCaseSnapshot: (interactionId: string, snapshot: CaseSnapshot) => void
}) {
  const { detail, simulation, semantic, loading, error, failure, resourceFailures, refresh } = useRecoveryCase(incidentId, 'evidence', interactionId, revision)
  const resourceFailure = topic === 'elapsed' ? resourceFailures.timeline
    : topic === 'delay' ? resourceFailures.evidence ?? resourceFailures.timeline : resourceFailures.evidence
  const snapshotUnavailable = !loading && !!snapshotId && simulation?.revision !== snapshotId
  useEffect(() => {
    if (!loading) onCaseSnapshot(interactionId, { detail: error || resourceFailure || snapshotUnavailable ? null : detail, simulation, semantic })
  }, [detail, error, interactionId, loading, onCaseSnapshot, resourceFailure, semantic, simulation, snapshotUnavailable])
  if (loading) return <p role="status">{incidentId}의 복구 기록을 확인하고 있습니다…</p>
  if (snapshotUnavailable) return <p>지정한 시점의 사고 기록을 확인할 수 없습니다.</p>
  if (!detail || error || resourceFailure) return (
    <RecoveryRequestFailure message={topic === 'readiness' ? '현재 복구 가능 여부를 확인할 수 없습니다.' : `${incidentId}의 복구 기록을 조회할 수 없습니다.`} failure={failure ?? resourceFailure} interactionId={interactionId} retry={refresh} />
  )
  const openCitation: OpenSource = (event, source) => onOpen(event, { ...source, revision: simulation?.sharedRevision ? simulation.revision : revision, snapshot: { detail, semantic, simulation } })
  const workflowStages = detail.timeline.filter((event) => event.event_type === 'WORKFLOW_STAGE')
  const currentWorkflow = workflowStages.findLast((event) => event.stage === detail.request.current_stage)
  const delayedStages = workflowStages.filter((event) => (event.timing?.delay_hours ?? 0) > 0)
  const workflow = topic === 'delay' && !(currentWorkflow?.timing?.delay_hours && currentWorkflow.timing.delay_hours > 0)
    ? (delayedStages.length === 1 ? delayedStages[0] : undefined)
    : currentWorkflow
  const stage = workflow?.stage ?? detail.request.current_stage
  const timing = workflow?.timing
  const recordedDelay = !resourceFailures.timeline && workflow && timing && timing.delay_hours != null && timing.delay_hours > 0 ? (
    <p>
      {koreanValue(stage)} 단계 기록 · {timing.duration_hours != null ? `경과 ${koreanHours(timing.duration_hours)} · ` : ''}
      <strong>지연 {koreanHours(timing.delay_hours)}</strong>{' '}
      <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'workflow', incidentId, id: workflow.event_id })}>{workflow.event_id}</button>
    </p>
  ) : null
  if (simulation && (topic === 'readiness' || topic === 'recovery')) {
    const next = recoveryChatNextChecks(detail, simulation)[0]
    return <>
      <SimulationDecision chatSummary review={simulation} onEvidence={(record, event) => onOpen(event, { kind: 'simulation-evidence', record })} />
      {next ? <p><strong>Next check</strong> · {next.owner ? `${koreanValue(next.owner)} · ` : ''}{next.label}</p> : null}
      {recordedDelay}
      <Link className="button secondary" to={handoffPath(simulation)}>Open handoff</Link>
    </>
  }

  const evidenceAvailable = semantic?.incidentEvidence?.found === true
  const workflowLink = workflow ? <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'workflow', incidentId, id: workflow.event_id })}>{workflow.event_id} · {koreanValue(workflow.event_status)}</button> : null

  if (topic === 'delay' || topic === 'elapsed') {
    const duration = workflow?.timing?.duration_hours
    const delay = workflow?.timing?.delay_hours
    const threshold = workflow?.timing?.threshold_hours
    const policy = topic === 'delay' ? getRunbookStagePolicy(incidentId, stage) : null
    return (
      <>
        <p>
          <strong>{koreanValue(stage)} 단계{delay != null && delay > 0 ? `에서 ${koreanHours(delay)} 지연됐습니다.` : ''}</strong>
          {' · '}{incidentId}
        </p>
        {topic === 'delay' && !workflow && delayedStages.length > 1 ? <p>지연된 단계가 여러 개입니다. 어느 단계인지 확인할 수 있도록 작업 이력에서 해당 지연 기록을 확인하세요.</p> : null}
        {topic === 'delay' ? (
          <DelayEvidence simulation={simulation} detail={detail} workflowId={workflow?.event_id} hasThreshold={policy != null || threshold != null} evidenceLoaded={evidenceAvailable} onOpen={openCitation} />
        ) : null}
        {duration == null ? <p>이 단계의 경과 시간은 기록돼 있지 않습니다.</p> : <p>단계 경과 시간은 <strong>{koreanHours(duration)}</strong>입니다.</p>}
        {topic === 'delay' ? (
          policy ? (
            <p>런북 기준 시간은 <strong>{koreanHours(policy.thresholdHours)}</strong> · <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'runbook', ...policy.citation })}>{policy.citation.documentId} v{policy.citation.version} §{policy.citation.sectionId}</button></p>
          ) : threshold == null ? <p>이 워크플로 단계의 기준 시간은 기록돼 있지 않습니다.</p> : <p>워크플로에 기록된 단계 기준은 <strong>{koreanHours(threshold)}</strong>입니다.</p>
        ) : null}
        {workflowLink}
      </>
    )
  }

  return (
    <>
      <p><strong>{incidentId} · {detail.restore_readiness.status === 'NOT_READY' ? '아직 정상 운영으로 복구되지 않았습니다.'
        : detail.restore_readiness.status === 'READY' ? '복구를 검토할 수 있습니다. 최종 승인 기록은 확인되지 않습니다.'
          : '현재 기록으로는 정상 운영 복귀 여부를 확인할 수 없습니다.'}</strong></p>
      {detail.restore_readiness.summary ? <EvidenceText source={detail.restore_readiness.summary} /> : null}
      <p className="runbook-record">Recovery status · {koreanValue(detail.restore_readiness.status)}</p>
      <button className="chat-citation" type="button" onClick={(event) => openCitation(event, { kind: 'case', incidentId, tab: 'overview' })}>Recorded readiness · {incidentId}</button>
      {evidenceAvailable ? <NextActions simulation={null} detail={detail} onOpen={openCitation} /> : <p>연결된 근거가 확인되지 않아 담당자와 다음 조치를 판단할 수 없습니다.</p>}
      {recordedDelay}
    </>
  )
}

export type CaseSnapshot = Pick<ReturnType<typeof useRecoveryCase>, 'detail' | 'simulation' | 'semantic'>

function DelayEvidence({ simulation, detail, workflowId, hasThreshold, evidenceLoaded, onOpen }: {
  simulation: SimulationReview | null
  detail: RequestDetail
  workflowId?: string
  hasThreshold: boolean
  evidenceLoaded: boolean
  onOpen: (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void
}) {
  const incidentId = detail.request.incident_id
  const runbook = buildRunbookGuidance(detail)
  const matchesWorkflow = (record: { delay_event_id?: string; delay_reason?: string }) => Boolean(workflowId && record.delay_event_id === workflowId && record.delay_reason?.trim())
  const validationCause = evidenceLoaded ? detail.validation_results.find(matchesWorkflow) : undefined
  const workOrderCause = evidenceLoaded ? detail.work_orders.find(matchesWorkflow) : undefined
  const primary = validationCause ? { kind: 'validation' as const, id: validationCause.validation_id, text: validationCause.delay_reason } : workOrderCause ? { kind: 'work-order' as const, id: workOrderCause.work_order_id, text: workOrderCause.delay_reason } : undefined

  return (
    <>
      {primary ? (
        <p>
          {note(primary.text ?? '')}{' '}
          <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: primary.kind, incidentId, id: primary.id })}>{primary.id}</button>
        </p>
      ) : <p>현재 기록만으로는 지연 원인을 확인할 수 없습니다.</p>}
      <NextActions simulation={simulation} detail={detail} onOpen={onOpen} />
      <p><strong>{primary ? 'Supporting records' : 'Linked records checked'}</strong></p>
      <ul className="runbook-checks">
        {!evidenceLoaded ? <li>검증 기록과 작업지시를 조회하지 못했습니다.</li> : (
          <>
            {detail.validation_results.length ? detail.validation_results.filter((record) => record !== validationCause).map((record, index) => (
              <li key={`${record.validation_id}-${index}`}>
                <button className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'validation', incidentId, id: record.validation_id })}>{record.validation_id}</button>
                {matchesWorkflow(record) ? ` · ${note(record.delay_reason ?? '')}` : record.failure_reason ? ` · 검증 실패 기록 ${note(record.failure_reason)}` : ' · 이 단계에 연결된 지연 사유가 없습니다.'}
              </li>
            )) : <li>연결된 검증 기록이 없습니다.</li>}
            {detail.work_orders.length ? detail.work_orders.filter((record) => primary?.kind !== 'work-order' || record !== workOrderCause).map((record, index) => (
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
      {!primary || !hasThreshold ? (
        <>
          <p><strong>What to check next</strong></p>
          <ul className="runbook-checks">
            {!hasThreshold ? <li>단계 진입 시점에 적용된 런북이나 정책에서 기준 시간과 버전을 확인하세요.</li> : null}
            {!primary ? <><li>이 단계의 검증 로그에서 보류, 실패, 재검증의 시각과 사유를 확인하세요.</li><li>연결된 작업지시의 보류 이력과 교대 인수인계 기록에서 해당 지연 구간의 사유를 확인하세요.</li></> : null}
          </ul>
        </>
      ) : null}
    </>
  )
}

function NextActions({ simulation, detail, onOpen }: {
  simulation: SimulationReview | null
  detail: RequestDetail
  onOpen: OpenSource
}) {
  const checks = recoveryChatNextChecks(detail, simulation)
  const signoff = simulation?.gates.find((gate) => gate.key === 'signoff')
  const signoffPending = signoff && signoff.state !== 'SATISFIED' && simulation?.status !== 'UNKNOWN'
    && (!simulation?.alarmSource || simulation.alarmSource.status === 'CURRENT')
  const cite = (source: RecoverySource) => {
    const label = source.kind === 'simulation-evidence' || source.kind === 'codex-evidence' ? source.record.id : source.kind === 'runbook'
      ? `${source.documentId} v${source.version} §${source.sectionId}` : 'id' in source ? source.id : source.incidentId
    return <button className="chat-citation" type="button" onClick={(event) => onOpen(event, source)}>{label}</button>
  }

  if (!checks.length) return simulation?.approvalId ? null : <p>다음 담당 조치는 현재 기록에 명시돼 있지 않습니다. 최신 검증 결과와 작업지시를 확인하세요.</p>
  return (
    <section aria-label="Next actions">
      <p><strong>Next actions</strong>{signoffPending ? ' · 작업지시 서명 대기 중' : null}</p>
      <ul className="runbook-checks">
        {checks.map((check, index) => (
          <li key={index}>
            {check.after ? <strong>{check.after} · </strong> : null}
            {check.owner ? `${koreanValue(check.owner)} · ` : '담당자 미기록 · '}{check.label}
            {check.source ? <> {cite(check.source)}</> : null}
            {check.supportingSource ? <> {cite(check.supportingSource)}</> : null}
            {check.policy ? <> {cite(check.policy)}</> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

function note(source: string) {
  return koreanRecord(source) ?? '자세한 내용은 연결된 원문에서 확인할 수 있습니다.'
}
