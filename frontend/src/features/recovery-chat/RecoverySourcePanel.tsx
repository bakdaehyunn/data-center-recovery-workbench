import { ExternalLink, X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { formatDateTime, formatHours, titleCase } from '../../utils/format'
import { getRunbookExcerpt, RecoveryCaseOverview, useRecoveryCase, type AvailableGuidance, type RequestDetail, type RequestSemanticContext, type RunbookCitation } from '../recovery-case'

export type RecoverySource =
  | { kind: 'case'; incidentId: string; tab: 'overview' }
  | { kind: 'validation' | 'work-order' | 'workflow'; incidentId: string; id: string }
  | ({ kind: 'runbook' } & RunbookCitation)

type Props = {
  source: RecoverySource
  detail: RequestDetail | null
  notice?: string
  semantic: Partial<RequestSemanticContext> | null
  guidance: AvailableGuidance | null
  focusOnOpen: boolean
  onClose: () => void
}

export function IncidentSourcePanel({ source, focusOnOpen, onClose }: { source: Exclude<RecoverySource, { kind: 'runbook' }>; focusOnOpen: boolean; onClose: () => void }) {
  const { detail, semantic, error } = useRecoveryCase(source.incidentId, 'evidence')
  return <RecoverySourcePanel source={source} detail={detail} semantic={semantic} guidance={null} notice={error ?? 'Loading recovery case…'} focusOnOpen={focusOnOpen} onClose={onClose} />
}

export function RecoverySourcePanel({ source, detail, notice, semantic, guidance, focusOnOpen, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0)
    if (focusOnOpen) heading.current?.focus({ preventScroll: true })
  }, [source, focusOnOpen])

  const title = source.kind === 'case' ? 'Recovery case'
    : source.kind === 'validation' ? 'Validation record'
      : source.kind === 'work-order' ? 'Work order' : source.kind === 'workflow' ? 'Workflow record' : 'Runbook section'
  const fullCaseUrl = source.kind === 'runbook' ? null
    : `/recovery-cases/${encodeURIComponent(source.incidentId)}${source.kind === 'case' ? '' : `?tab=${source.kind === 'validation' ? 'evidence' : 'recovery'}`}`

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
        {source.kind === 'runbook' ? <RunbookExcerpt source={source} /> : !detail ? <p role="status">{notice ?? 'Incident evidence is unavailable.'}</p> : source.kind === 'case' ? (
          <>
            <p className="source-identifier">{source.incidentId}</p>
            <p>{titleCase(detail.request.current_stage)} stage · {detail.restore_readiness.status === 'READY' ? 'Ready for review' : titleCase(detail.restore_readiness.status)}</p>
            <RecoveryCaseOverview detail={detail} semantic={semantic} />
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
  if (!record) return <p role="status">This workflow record is unavailable.</p>

  return (
    <>
      <p className="source-identifier">{record.event_id}</p>
      <dl className="recovery-source-facts">
        <div><dt>Stage</dt><dd>{titleCase(record.stage)}</dd></div>
        <div><dt>Status</dt><dd>{titleCase(record.event_status)}</dd></div>
        <div><dt>Entered</dt><dd>{formatDateTime(record.occurred_at)}</dd></div>
        {record.timing?.duration_hours != null ? <div><dt>Recorded time in stage</dt><dd>{formatHours(record.timing.duration_hours)}</dd></div> : null}
        <div><dt>Stage threshold</dt><dd>{record.timing?.threshold_hours == null ? 'Not recorded' : formatHours(record.timing.threshold_hours)}</dd></div>
        {record.timing?.delay_hours != null ? <div><dt>Recorded delay</dt><dd>{formatHours(record.timing.delay_hours)}</dd></div> : null}
        {record.source_record_uri ? <div><dt>Source record</dt><dd>{record.source_record_uri}</dd></div> : null}
      </dl>
    </>
  )
}

function RunbookExcerpt({ source }: { source: RunbookCitation }) {
  const excerpt = getRunbookExcerpt(source)
  if (!excerpt) return <p role="status">This runbook section could not be verified.</p>

  return (
    <>
      <p className="source-identifier">{source.documentId} v{source.version} §{source.sectionId}</p>
      <p>{excerpt.title}</p>
      <h3>{excerpt.heading}</h3>
      <blockquote className="runbook-excerpt">{excerpt.text}</blockquote>
      {excerpt.role ? <p>Responsible role: {excerpt.role}</p> : null}
    </>
  )
}

function IncidentRecord({ source, detail, guidance }: { source: Extract<RecoverySource, { id: string }>; detail: RequestDetail; guidance: AvailableGuidance | null }) {
  const validation = source.kind === 'validation' ? detail.validation_results.find((record) => record.validation_id === source.id) : undefined
  const workOrder = source.kind === 'work-order' ? detail.work_orders.find((record) => record.work_order_id === source.id) : undefined
  if (!validation && !workOrder) return <p role="status">This incident record is unavailable.</p>

  const role = guidance?.checks.find(({ recordId, recordKind }) => recordId === source.id && recordKind === source.kind)?.role
  const record = validation ?? workOrder
  return (
    <>
      <p className="source-identifier">{source.id}</p>
      <dl className="recovery-source-facts">
        <div><dt>Incident</dt><dd>{source.incidentId}</dd></div>
        {validation ? (
          <>
            <div><dt>Status</dt><dd>{titleCase(validation.validation_status)}</dd></div>
            <div><dt>Validator</dt><dd>{validation.validator_id ?? role ?? 'Unassigned'}</dd></div>
            <div><dt>Completed</dt><dd>{formatDateTime(validation.validation_completed_at)}</dd></div>
            {validation.failure_reason ? <div><dt>Recorded reason</dt><dd>{validation.failure_reason}</dd></div> : null}
          </>
        ) : null}
        {workOrder ? (
          <>
            <div><dt>Status</dt><dd>{titleCase(workOrder.work_order_status)}</dd></div>
            <div><dt>Assigned team</dt><dd>{workOrder.assigned_team}</dd></div>
            <div><dt>Assigned engineer</dt><dd>{workOrder.assigned_engineer_id ?? 'Unassigned'}</dd></div>
          </>
        ) : null}
        {record?.delay_event_id ? <div><dt>Related workflow event</dt><dd>{record.delay_event_id}</dd></div> : null}
        {record?.delay_reason ? <div><dt>Recorded delay reason</dt><dd><blockquote className="runbook-excerpt">{record.delay_reason}</blockquote></dd></div> : null}
        {record?.source_record_uri ? <div><dt>Source record</dt><dd>{record.source_record_uri}</dd></div> : null}
      </dl>
    </>
  )
}
