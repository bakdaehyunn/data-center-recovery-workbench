import { ExternalLink, X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { koreanDateTime } from '../../utils/recoveryContent'
import type { SemanticRequestError } from '../../semanticQueryClient'
import type { CodexSource } from './codexRecoveryChat'
import type { CaseSnapshot } from './IncidentRecoveryAnswer'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'
import { EvidenceText } from './EvidenceText'
import { koreanRecord, koreanHours, koreanValue } from '../recovery-case'
import { buildRunbookGuidance, getRunbookExcerpt, RecoveryCaseOverview, useRecoveryCase, SimulationDecision, SimulationEvidenceDetails, type SimulationEvidence, type AvailableGuidance, type RequestDetail, type RequestSemanticContext, type RunbookCitation } from '../recovery-case'

export type RecoverySource = (
  | { kind: 'case'; incidentId: string; tab: 'overview' }
  | { kind: 'validation' | 'work-order' | 'workflow'; incidentId: string; id: string }
  | { kind: 'simulation-evidence'; record: SimulationEvidence }
  | { kind: 'codex-evidence'; record: CodexSource }
  | ({ kind: 'runbook' } & RunbookCitation)
) & { interactionId?: string; revision?: string; snapshot?: CaseSnapshot }

type Props = {
  source: RecoverySource
  simulation?: ReturnType<typeof useRecoveryCase>['simulation']
  detail: RequestDetail | null
  notice?: string
  failure?: SemanticRequestError | null
  retry?: () => void
  semantic: Partial<RequestSemanticContext> | null
  guidance: AvailableGuidance | null
  focusOnOpen: boolean
  onClose: () => void
}

export function IncidentSourcePanel({ source, focusOnOpen, onClose }: { source: Exclude<RecoverySource, { kind: 'runbook' | 'simulation-evidence' | 'codex-evidence' }>; focusOnOpen: boolean; onClose: () => void }) {
  const { detail, simulation, semantic, error, loading, failure, resourceFailures, refresh } = useRecoveryCase(source.incidentId, 'evidence', source.interactionId, source.revision)
  const recordFailure = source.kind === 'workflow' ? resourceFailures.timeline : resourceFailures.evidence
  const requestFailure = failure ?? recordFailure
  return <RecoverySourcePanel source={source} simulation={simulation} detail={loading || error || recordFailure ? null : detail} semantic={semantic}
    guidance={detail ? getGuidance(detail) : null} notice={loading ? '사고를 불러오는 중입니다…' : undefined}
    failure={requestFailure} retry={!loading && (error || recordFailure) ? refresh : undefined}
    focusOnOpen={focusOnOpen} onClose={onClose} />
}

const codexRecordFields: Record<string, [label: string, ...keys: string[]][]> = {
  'Validation record': [['Incident', 'incidentId'], ['Status', 'validationStatus'], ['Recorded by', 'actor', 'validatorId'], ['Occurred at', 'evidenceTimestamp', 'at'], ['Related workflow event', 'delayEventId']],
  'Work order': [['Incident', 'incidentId'], ['Status', 'workOrderStatus'], ['Assigned team', 'assignedTeam', 'actor'], ['Occurred at', 'evidenceTimestamp', 'at'], ['Related workflow event', 'delayEventId']],
  'Workflow record': [['Incident', 'incidentId'], ['Stage', 'stageLabel'], ['Status', 'eventStatus'], ['Entered at', 'enteredAt'], ['Elapsed time', 'durationHours'], ['Threshold', 'thresholdHours'], ['Recorded delay', 'delayHours']],
  'Runbook section': [['Document', 'documentTitle'], ['Version', 'version'], ['Responsible role', 'role'], ['Stage', 'stage']],
  'Recovery case': [['Incident title', 'requestTitle'], ['Stage', 'stageLabel'], ['Recovery status', 'restoreReadinessStatus'], ['Asset', 'assetId'], ['Redundancy', 'redundancyState']],
  'Recovery decision': [['Status', 'status'], ['As of', 'asOf'], ['Approval record', 'approvalId'], ['Policy', 'policyId']],
  'Source evidence': [['Recorded by', 'actor'], ['Occurred at', 'at']],
  'Evidence': [['Incident', 'incidentId'], ['Observed at', 'evidenceTimestamp'], ['Metric', 'metricName'], ['Value', 'metricValue'], ['Unit', 'metricUnit'], ['Telemetry status', 'telemetryStatus']],
}

function CodexEvidenceRecord({ record }: { record: CodexSource }) {
  const { fields } = record
  const read = (...keys: string[]) => keys.map((key) => fields[key]).find((value) =>
    (typeof value === 'string' && value.trim() !== '') || typeof value === 'number')
  const format = (label: string, value: unknown) => {
    if (typeof value === 'number' && ['Elapsed time', 'Threshold', 'Recorded delay'].includes(label)) return koreanHours(value)
    if (typeof value === 'string' && ['Status', 'Stage', 'Recorded by', 'Recovery status', 'Assigned team', 'Responsible role', 'Redundancy', 'Telemetry status'].includes(label)) return koreanValue(value)
    return String(value)
  }
  const details = (codexRecordFields[record.label] ?? []).flatMap(([label, ...keys]) => {
    const value = read(...keys)
    return value == null || value === record.id ? [] : [{ label, value: format(label, value) }]
  })
  const title = read('title', 'heading')
  const body = read('delayReason', 'text', 'instruction', 'original', 'restoreReadinessSummary', 'trustSummary')
  const original = read('original')
  const sourceId = read('sourceRecordId', 'evidenceSourceRecordUri', 'sourceRecordUri')
  const version = read('recordVersion')
  const receivedAt = read('receivedAt')
  const occurredAt = read('evidenceTimestamp', 'at')
  const uri = read('evidenceUri', 'eventUri', 'incidentUri')
  const gateLabels: Record<string, string> = { validation: 'Revalidation', signoff: 'Work-order signoff', alarm: 'UPS alarm', operations: 'Operational check' }
  const gateStates: Record<string, string> = { BLOCKED: '차단', MISSING: '확인 대기', SATISFIED: '충족' }
  const gates = record.label === 'Recovery decision' && Array.isArray(fields.gates)
    ? fields.gates.flatMap((gate) => {
      if (!gate || typeof gate !== 'object' || typeof gate.key !== 'string' || typeof gate.state !== 'string') return []
      const value = [gateStates[gate.state] ?? koreanValue(gate.state), typeof gate.owner === 'string' ? koreanValue(gate.owner) : null,
        typeof gate.evidenceId === 'string' ? gate.evidenceId : null].filter(Boolean).join(' · ')
      return [{ label: gateLabels[gate.key] ?? gate.key, value }]
    })
    : []
  return <>
    <p className="source-identifier">{record.id}</p>
    {typeof title === 'string' ? <h3>{title}</h3> : null}
    {details.length || gates.length ? <dl className="recovery-source-facts">{[...details, ...gates].map(({ label, value }) => (
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
    ))}</dl> : null}
    {typeof body === 'string' ? <div><strong>{read('delayReason') ? 'Recorded delay reason' : 'Record text'}</strong><EvidenceText source={body} /></div> : null}
    {typeof original === 'string' && original.trim() !== String(body).trim()
      ? <details><summary>Original text</summary><blockquote className="runbook-excerpt">{original}</blockquote></details> : null}
    {sourceId || uri || (receivedAt && receivedAt !== occurredAt) ? <details>
      <summary>Source metadata</summary>
      <dl className="recovery-source-facts">
        {sourceId ? <div><dt>Source record</dt><dd>{String(sourceId)}{version ? ` · v${version}` : ''}</dd></div> : null}
        {uri ? <div><dt>Record URI</dt><dd>{String(uri)}</dd></div> : null}
        {receivedAt && receivedAt !== occurredAt ? <div><dt>Received at</dt><dd>{String(receivedAt)}</dd></div> : null}
      </dl>
    </details> : null}
  </>
}

export function RecoverySourcePanel({ source, simulation, detail, notice, failure, retry, semantic, guidance, focusOnOpen, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0)
    if (focusOnOpen) heading.current?.focus({ preventScroll: true })
  }, [source, focusOnOpen])

  const title = source.kind === 'codex-evidence' ? source.record.label : source.kind === 'simulation-evidence' ? 'Source evidence' : source.kind === 'case' ? 'Recovery case'
    : source.kind === 'validation' ? 'Validation record'
      : source.kind === 'work-order' ? 'Work order' : source.kind === 'workflow' ? 'Workflow record' : 'Runbook section'
  const params = new URLSearchParams()
  const revision = source.revision ?? (simulation?.sharedRevision ? simulation.revision : undefined)
  if (revision) params.set('revision', revision)
  if (source.kind === 'validation') params.set('tab', 'evidence')
  else if (source.kind === 'work-order' || source.kind === 'workflow') params.set('tab', 'recovery')
  const fullCaseUrl = source.kind === 'runbook' || source.kind === 'simulation-evidence' || source.kind === 'codex-evidence' ? null
    : `/recovery-cases/${encodeURIComponent(source.incidentId)}${params.size ? `?${params}` : ''}`

  return (
    <aside ref={panel} className="recovery-source-panel" aria-labelledby="recovery-source-title" onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    }}>
      <header className="recovery-source-header">
        <h2 ref={heading} id="recovery-source-title" tabIndex={-1}>{title}</h2>
        <div>
          {fullCaseUrl ? <Link className="button secondary" to={fullCaseUrl}><ExternalLink size={14} aria-hidden="true" /> Open full case</Link> : null}
          <button className="icon-button quiet" type="button" aria-label="Close source panel" onClick={onClose}><X size={19} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="recovery-source-content">
        {source.kind === 'codex-evidence' ? (
          <CodexEvidenceRecord record={source.record} />
        ) : source.kind === 'simulation-evidence' ? (
          <><p className="source-identifier">{source.record.id}</p><SimulationEvidenceDetails record={source.record} /></>
      ) : source.kind === 'runbook' ? <RunbookExcerpt source={source} /> : retry ? (
          <RecoveryRequestFailure message="사고 근거를 조회할 수 없습니다." failure={failure} interactionId={source.interactionId} retry={retry} />
        ) : !detail ? <p role="status">{notice ?? '사고 근거를 불러올 수 없습니다.'}</p> : source.kind === 'case' ? (
          <>
            <p className="source-identifier">{source.incidentId}</p>
            <dl className="recovery-source-facts">
              <div><dt>Stage</dt><dd>{koreanValue(detail.request.current_stage)}</dd></div>
              <div><dt>Recovery</dt><dd>{koreanValue(detail.restore_readiness.status)}</dd></div>
              {detail.restore_readiness.summary ? <div><dt>Recorded readiness</dt><dd><EvidenceText source={detail.restore_readiness.summary} /></dd></div> : null}
            </dl>
            {simulation ? <SimulationDecision review={simulation} /> : null}
            <details>
              <summary>Case details</summary>
              <RecoveryCaseOverview detail={detail} semantic={semantic} />
            </details>
          </>
        ) : source.kind === 'workflow' ? (
          <WorkflowRecord detail={detail} id={source.id} />
        ) : <IncidentRecord source={source} detail={detail} guidance={guidance} />}
      </div>
    </aside>
  )
}

function WorkflowRecord({ detail, id }: { detail: RequestDetail; id: string }) {
  const record = detail.timeline.find((event) => event.event_type === 'WORKFLOW_STAGE' && event.event_id === id)
  if (!record) return <p role="status">워크플로 기록을 조회할 수 없습니다.</p>

  return (
    <>
      <p className="source-identifier">{record.event_id}</p>
      <dl className="recovery-source-facts">
        <div><dt>Stage</dt><dd>{koreanValue(record.stage)}</dd></div>
        <div><dt>Status</dt><dd>{koreanValue(record.event_status)}</dd></div>
        <div><dt>Entered</dt><dd>{koreanDateTime(record.occurred_at)}</dd></div>
        {record.timing?.duration_hours != null ? <div><dt>Recorded time in stage</dt><dd>{koreanHours(record.timing.duration_hours)}</dd></div> : null}
        <div><dt>Stage threshold</dt><dd>{record.timing?.threshold_hours == null ? '기록 없음' : koreanHours(record.timing.threshold_hours)}</dd></div>
        {record.timing?.delay_hours != null ? <div><dt>Recorded delay</dt><dd>{koreanHours(record.timing.delay_hours)}</dd></div> : null}
        {record.source_record_uri ? <div><dt>Source record</dt><dd>{record.source_record_uri}</dd></div> : null}
      </dl>
    </>
  )
}

function RunbookExcerpt({ source }: { source: RunbookCitation }) {
  const excerpt = getRunbookExcerpt(source)
  if (!excerpt) return <p role="status">런북의 해당 절을 확인할 수 없습니다.</p>

  return (
    <>
      <p className="source-identifier">{source.documentId} v{source.version} §{source.sectionId}</p>
      <p>{koreanRecord(excerpt.title) ?? excerpt.title}</p>
      <h3>{koreanRecord(excerpt.heading) ?? excerpt.heading}</h3>
      <EvidenceText source={excerpt.text} />
      {excerpt.role ? <p>Responsible role · {koreanValue(excerpt.role)}</p> : null}
    </>
  )
}

function IncidentRecord({ source, detail, guidance }: { source: Extract<RecoverySource, { id: string }>; detail: RequestDetail; guidance: AvailableGuidance | null }) {
  const validation = source.kind === 'validation' ? detail.validation_results.find((record) => record.validation_id === source.id) : undefined
  const workOrder = source.kind === 'work-order' ? detail.work_orders.find((record) => record.work_order_id === source.id) : undefined
  if (!validation && !workOrder) return <p role="status">해당 사고 기록을 조회할 수 없습니다.</p>

  const role = guidance?.checks.find(({ recordId, recordKind }) => recordId === source.id && recordKind === source.kind)?.role
  const record = validation ?? workOrder
  return (
    <>
      <p className="source-identifier">{source.id}</p>
      <dl className="recovery-source-facts">
        <div><dt>Incident</dt><dd>{source.incidentId}</dd></div>
        {validation ? (
          <>
            <div><dt>Status</dt><dd>{koreanValue(validation.validation_status)}</dd></div>
            <div><dt>Validator</dt><dd>{validation.validator_id ?? role ?? '미배정'}</dd></div>
            <div><dt>Completed</dt><dd>{validation.validation_completed_at ? koreanDateTime(validation.validation_completed_at) : '미기록'}</dd></div>
            {validation.failure_reason ? <div><dt>Recorded reason</dt><dd><EvidenceText source={validation.failure_reason} /></dd></div> : null}
          </>
        ) : null}
        {workOrder ? (
          <>
            <div><dt>Status</dt><dd>{koreanValue(workOrder.work_order_status)}</dd></div>
            <div><dt>Assigned team</dt><dd>{koreanValue(workOrder.assigned_team)}</dd></div>
            <div><dt>Assigned engineer</dt><dd>{workOrder.assigned_engineer_id ?? '미배정'}</dd></div>
          </>
        ) : null}
        {record?.delay_event_id ? <div><dt>Related workflow event</dt><dd>{record.delay_event_id}</dd></div> : null}
        {record?.delay_reason ? <div><dt>Recorded delay reason</dt><dd><EvidenceText source={record.delay_reason} /></dd></div> : null}
        {record?.source_record_uri ? <div><dt>Source record</dt><dd>{record.source_record_uri}</dd></div> : null}
      </dl>
    </>
  )
}

function getGuidance(detail: RequestDetail) {
  const guidance = buildRunbookGuidance(detail)
  return guidance.state === 'available' ? guidance : null
}
