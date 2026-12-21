import { HandoffEvidencePanel, ShiftHandoff } from './ShiftHandoff'
import type { SimulationEvidence } from '../../simulationReview'
import { useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock3,
  Cpu,
  Database,
  GitBranch,
  Network,
  RefreshCcw,
  ShieldCheck,
  Thermometer,
  UserRound,
  Wrench,
  Zap,
} from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  type InfrastructureDependency,
  type OntologyActionAffordance,
  type RequestDetail,
  type RequestSemanticContext,
} from './recoveryCaseModel'
import { submitOntologyActionRequest } from '../../ontologyActionApi'
import { AppShell } from '../../app/AppShell'
import { Disclosure, EmptyState, ErrorState, LoadingState, Metric, StatusBadge, type Tone } from '../../components/ui'
import {
  evidenceTone,
  priorityTone,
  readinessTone,
} from '../../utils/format'
import { OperationalText } from '../../components/OperationalText'
import { koreanAsset, koreanRecord, koreanDateTime, koreanDuration, koreanEvidence, koreanValue } from '../../utils/recoveryContent'
import { actionAvailability, buildActionSubmission, type ActionInputValues } from './actionUtils'
import { useRecoveryCase } from './useRecoveryCase'
import { caseTabSearchParams, keyboardCaseTab, recoveryCaseTabs, resolveCaseTab, type CaseTab } from './recoveryCaseTabs'

export function RecoveryCasePage() {
  const { incidentId } = useParams()
  const [params] = useSearchParams()
  return <RecoveryCaseWorkspace key={JSON.stringify([incidentId, params.get('revision'), params.get('snapshot')])} />
}

function RecoveryCaseWorkspace() {
  const { incidentId } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = resolveCaseTab(searchParams.get('tab'))
  const historicalRevision = searchParams.get('revision') ?? undefined
  const requestedSnapshot = searchParams.get('snapshot')
  const [source, setSource] = useState<{ revision: string; record: SimulationEvidence }>()
  const sourceTrigger = useRef<HTMLButtonElement>(null)
  const { detail, simulation, semantic, selectedDependencies, loading, error, partialError, refresh } =
    useRecoveryCase(incidentId, 'full', undefined, historicalRevision)
  const unavailableSnapshot = !loading && (!!error && !!historicalRevision || !!requestedSnapshot && simulation?.revision !== requestedSnapshot)
  const showHandoff = activeTab === 'overview' && !!simulation && !loading && !unavailableSnapshot
  const activeSource = showHandoff && source?.revision === simulation?.revision ? source?.record : undefined
  const tabRefs = useRef<Partial<Record<CaseTab, HTMLButtonElement | null>>>({})

  const selectTab = (tab: CaseTab) => {
    setSearchParams(caseTabSearchParams(searchParams, tab))
  }

  const selectAndFocusTab = (tab: CaseTab) => {
    selectTab(tab)
    tabRefs.current[tab]?.focus()
  }

  return (
    <AppShell>
      <div className="case-page">
        <div className="case-breadcrumbs"><Link to="/recovery-queue"><ArrowLeft size={14} /> Recovery Queue</Link><ChevronRight size={14} /><span>{detail?.request.request_number ?? incidentId}</span></div>
        {loading && !detail ? <LoadingState label="사고 상세를 불러오는 중입니다" /> : null}
        {unavailableSnapshot ? <EmptyState title="Handoff snapshot unavailable" description="링크에 지정된 인수인계 시점의 근거를 확인할 수 없습니다." action={{ label: 'Open latest case', href: `/recovery-cases/${encodeURIComponent(incidentId ?? '')}` }} /> : null}
        {error && !detail && !unavailableSnapshot ? <ErrorState message="사고 상세를 불러오지 못했습니다." retry={refresh} /> : null}
        {detail && !unavailableSnapshot ? (
          <>
            <CaseHeader detail={detail} onBack={() => navigate(-1)} onRefresh={refresh} loading={loading} condensed={!!simulation} />
            {partialError ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />{partialError}</div> : null}
            <nav className="case-tabs" role="tablist" aria-label="Recovery case workspaces">
              {recoveryCaseTabs.map((tab, index) => (
                <button
                  key={tab.id}
                  ref={(element) => { tabRefs.current[tab.id] = element }}
                  id={`case-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  aria-controls={`case-panel-${tab.id}`}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  className={activeTab === tab.id ? 'active' : ''}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(event) => {
                    const nextTab = keyboardCaseTab(index, event.key)
                    if (!nextTab) return
                    event.preventDefault()
                    selectAndFocusTab(nextTab)
                  }}
                >{tab.label}</button>
              ))}
            </nav>
            <section id={`case-panel-${activeTab}`} className="case-workspace" role="tabpanel" aria-labelledby={`case-tab-${activeTab}`}>
              {activeTab === 'overview' && showHandoff && simulation ? (
                <div className={activeSource ? 'handoff-layout has-source' : 'handoff-layout'}>
                  <div className="workspace-stack">
                    <ShiftHandoff key={simulation.revision} detail={detail} review={simulation} historical={!!historicalRevision || !!requestedSnapshot} onRefresh={refresh}
                      onEvidence={(record, event) => {
                        sourceTrigger.current = event.currentTarget
                        setSource({ revision: simulation.revision, record })
                      }} />
                    <RecoveryCaseOverview detail={detail} semantic={semantic} showChatLink chatRevision={historicalRevision} chatSnapshot={requestedSnapshot ?? undefined} condensed />
                  </div>
                  {activeSource ? <HandoffEvidencePanel record={activeSource} onClose={() => {
                    setSource(undefined)
                    sourceTrigger.current?.focus()
                  }} /> : null}
                </div>
              ) : activeTab === 'overview' && !loading ? <RecoveryCaseOverview detail={detail} semantic={semantic} showChatLink /> : null}
              {activeTab === 'recovery' ? <RecoveryTab detail={detail} onActionComplete={refresh} /> : null}
              {activeTab === 'impact' ? <ImpactTab detail={detail} /> : null}
              {activeTab === 'evidence' ? <EvidenceTab detail={detail} semantic={semantic} /> : null}
              {activeTab === 'dependencies' ? <DependenciesTab detail={detail} semantic={semantic} dependencies={selectedDependencies} /> : null}
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  )
}

function CaseHeader({ detail, onBack, onRefresh, loading, condensed }: { detail: RequestDetail; onBack: () => void; onRefresh: () => void; loading: boolean; condensed: boolean }) {
  const row = detail.request
  return (
    <header className="case-header">
      <div className="case-header-main">
        <button type="button" className="icon-button quiet" onClick={onBack} aria-label="Go back"><ArrowLeft size={17} /></button>
        <div className="case-identity">
          <div><span className="eyebrow">Recovery case</span><h1>{row.request_number}</h1></div>
          {condensed ? null : <OperationalText source={row.request_title} />}
          {!condensed ? <div className="case-badges">
            <StatusBadge label={koreanValue(row.priority_level)} tone={priorityTone(row.priority_level)} icon={false} />
            <StatusBadge label={koreanValue(detail.restore_readiness.status)} tone={readinessTone(detail.restore_readiness.status)} />
            <StatusBadge label={koreanEvidence(detail.impact_confidence_status, detail.impact_trust_flags.length)} tone={evidenceTone(detail.impact_confidence_status, detail.impact_trust_flags.length)} />
          </div> : null}
        </div>
        <button type="button" className="icon-button quiet" onClick={onRefresh} aria-label="Refresh recovery case"><RefreshCcw size={17} className={loading ? 'spin' : ''} /></button>
      </div>
      {!condensed ? <dl className="case-header-facts">
        <div><dt>Current stage</dt><dd>{koreanValue(row.current_stage)}</dd></div>
        <div><dt>Time blocked</dt><dd>{koreanDuration(row.hours_in_current_stage)}</dd></div>
        <div><dt>Exposure</dt><dd>{knownMetric(row.affected_gpu_count)} GPUs · {knownMetric(row.estimated_capacity_risk_kw, ' kW')}</dd></div>
      </dl> : null}
    </header>
  )
}

export function RecoveryCaseOverview({ detail, semantic, showChatLink = false, chatRevision, chatSnapshot, condensed = false }: { detail: RequestDetail; semantic: Partial<RequestSemanticContext> | null; showChatLink?: boolean; chatRevision?: string; chatSnapshot?: string; condensed?: boolean }) {
  const row = detail.request
  const chatParams = new URLSearchParams({ incident: row.incident_id })
  if (chatRevision) chatParams.set('revision', chatRevision)
  if (chatSnapshot) chatParams.set('snapshot', chatSnapshot)
  return (
    <div className="workspace-stack">
      {!condensed ? <section className="decision-brief">
        <div className="decision-main"><span className="eyebrow">Operational brief</span><h2 title={row.request_title}>{koreanRecord(row.request_title) ?? row.request_number}</h2><OperationalText source={detail.restore_readiness.summary ?? row.reason_summary} /></div>
        <div className="decision-callout"><span>Decision now</span><OperationalText source={row.recommended_action} /><small>현재 차단 요인, 영향 범위, 근거 상태를 반영한 우선 조치입니다.</small></div>
      </section> : null}
      {showChatLink ? <Link className="button secondary case-chat-link" to={`/?${chatParams}`}>Open Recovery Chat</Link> : null}
      {showChatLink && row.incident_id === 'INC-001' ? <Link className="button secondary case-chat-link" to="/recovery-replay?incident=INC-001">Replay INC-001 recovery</Link> : null}
      {!condensed ? <section className="case-metrics four">
        <Metric label="Stage" value={koreanValue(row.current_stage)} detail={`이 단계 경과 · ${koreanDuration(row.hours_in_current_stage)}`} tone="critical" icon={<Clock3 size={17} />} />
        <Metric label="Affected GPUs" value={knownMetric(row.affected_gpu_count)} detail={`위험에 노출된 용량 · ${knownMetric(row.estimated_capacity_risk_kw, ' kW')}`} tone={row.affected_gpu_count == null ? 'neutral' : 'warning'} icon={<Cpu size={17} />} />
        <Metric label="Redundancy" value={koreanValue(row.redundancy_state)} detail={row.mitigation_status ? `완화 조치 · ${koreanValue(row.mitigation_status)}` : '완화 조치 상태 미기록'} tone={row.redundancy_state?.includes('LOST') ? 'critical' : 'neutral'} icon={<ShieldCheck size={17} />} />
        <Metric label="Evidence" value={koreanEvidence(detail.impact_confidence_status, detail.impact_trust_flags.length)} detail={semantic?.incidentEvidence?.found ? '사고 근거 연결 확인' : '근거 연결 확인 필요'} tone={evidenceTone(detail.impact_confidence_status, detail.impact_trust_flags.length)} icon={<Database size={17} />} />
      </section> : null}
      <section className="workspace-section">
        <div className="section-heading"><div><h2>Recovery progress</h2><p>인계할 때 현재 단계와 기준 시간 초과 여부를 함께 확인할 수 있습니다.</p></div></div>
        <RecoveryTimeline detail={detail} />
      </section>
      <section className="overview-grid">
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Work orders</h2><p>작업지시별 배정과 상태</p></div></div><WorkOrderSummary detail={detail} /></div>
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Latest activity</h2><p>최근 운영 근거</p></div></div><ActivityList detail={detail} limit={4} /></div>
      </section>
    </div>
  )
}

function RecoveryTimeline({ detail }: { detail: RequestDetail }) {
  return (
    <ol className="recovery-timeline" aria-label="Recovery stage timeline">
      {detail.stage_lead_times.map((stage, index) => {
        const active = !stage.exited_at || stage.stage === detail.request.current_stage
        const delayed = stage.delay_hours != null && stage.delay_hours > 0
        return (
          <li key={`${stage.stage}-${stage.entered_at}-${index}`} className={`${active ? 'active' : 'complete'} ${delayed ? 'delayed' : ''}`}>
            <div className="timeline-marker">{active ? <CircleDot size={17} /> : <CheckCircle2 size={16} />}</div>
            <div><span>{koreanValue(stage.stage)}</span><strong>{koreanDuration(stage.duration_hours)}</strong><small>{delayed ? `기준보다 ${koreanDuration(stage.delay_hours)} 지연` : stage.threshold_hours == null ? '기준 시간 미확인' : `기준 ${koreanDuration(stage.threshold_hours)}`}</small></div>
          </li>
        )
      })}
    </ol>
  )
}

function WorkOrderSummary({ detail }: { detail: RequestDetail }) {
  if (!detail.work_orders.length) return <EmptyState title="연결된 작업지시가 없습니다" description="이 사고에 담당 근거가 연결되어 있지 않습니다." />
  const visibleOrders = new Map(detail.work_orders.map((order) => [JSON.stringify([
    order.work_order_id, order.assigned_team, order.assigned_engineer_id, order.work_order_status,
    order.required_spare_name, order.stock_status,
  ]), order]))
  return (
    <div className="structured-list">
      {[...visibleOrders].map(([key, order]) => (
        <div key={key}>
          <UserRound size={16} />
          <div>
            <strong>{order.work_order_id} · {koreanValue(order.assigned_team)}</strong>
            <span>{koreanValue(order.work_order_status)} · {order.assigned_engineer_id ?? '담당자 미기록'}</span>
            {order.required_spare_name ? <small>{koreanAsset(order.required_spare_name)} · {koreanValue(order.stock_status)}</small> : null}
          </div>
        </div>
      ))}
    </div>
  )
}

function ActivityList({ detail, limit }: { detail: RequestDetail; limit?: number }) {
  const events = limit ? detail.timeline.slice(0, limit) : detail.timeline
  if (!events.length) return <EmptyState title="기록된 활동이 없습니다" description="이 사고에 연결된 운영 이력이 없습니다." />
  return <div className="activity-list">{events.map((event) => <div key={`${event.event_id}-${event.occurred_at}`}><span className="activity-dot" /><div><strong>{event.message ? <OperationalText source={event.message} /> : koreanValue(event.event_type)}</strong><span>{koreanValue(event.stage)} · {koreanDateTime(event.occurred_at)}</span><small>{koreanValue(event.actor_type)}</small></div></div>)}</div>
}

function RecoveryTab({ detail, onActionComplete }: { detail: RequestDetail; onActionComplete: () => void }) {
  return (
    <div className="workspace-stack">
      <section className="workspace-section"><div className="section-heading"><div><h2>Recovery workflow</h2><p>단계 진행 상태, 기준 시간 초과 여부, 현재 조치를 확인합니다.</p></div></div><RecoveryTimeline detail={detail} /></section>
      <ActionPanel detail={detail} onActionComplete={onActionComplete} />
      <section className="overview-grid">
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Work orders & dependencies</h2><p>이 사고의 복구 작업을 맡은 담당자</p></div></div><WorkOrderSummary detail={detail} /></div>
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Operational activity</h2><p>교대 인계를 위한 작업 이력</p></div></div><ActivityList detail={detail} /></div>
      </section>
      <Disclosure title="Governance and audit history" summary={`감사 요청 ${detail.action_audit_history.length}건 · 상태 변경 ${detail.action_transition_history.length}건`}>
        <AuditHistory detail={detail} />
      </Disclosure>
    </div>
  )
}

function ActionPanel({ detail, onActionComplete }: { detail: RequestDetail; onActionComplete: () => void }) {
  const [submitting, setSubmitting] = useState<string | null>(null)
  const [editing, setEditing] = useState<OntologyActionAffordance | null>(null)
  const [values, setValues] = useState<ActionInputValues>({ actorId: '', actionReason: '' })
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const openAction = (action: OntologyActionAffordance) => {
    setError(null)
    setEditing(action)
    setValues({
      actorId: '',
      actionReason: '',
      assignedTeam: action.action_id === 'AssignEvidenceReview' ? 'OPS_VALIDATION' : undefined,
      reviewedStatus: action.action_id === 'RecordValidationReview' ? 'NEEDS_REVIEW' : undefined,
      reviewSummary: action.action_id === 'RecordValidationReview' ? '' : undefined,
    })
  }
  const requestAction = async (action: OntologyActionAffordance) => {
    const submission = buildActionSubmission(action, values)
    if (!submission) { setError('요청을 보내기 전에 필수 항목을 입력하세요.'); return }
    setSubmitting(action.action_id)
    setNotice(null)
    setError(null)
    try {
      const result = await submitOntologyActionRequest(submission)
      setNotice(`조치 요청을 기록했습니다 · ${result.requestId}`)
      setEditing(null)
      onActionComplete()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '조치 요청을 기록하지 못했습니다.')
    } finally {
      setSubmitting(null)
    }
  }
  return (
    <section className="workspace-section action-workspace">
      <div className="section-heading"><div><h2>Available interventions</h2><p>조치 요청은 출처와 함께 로컬에 기록됩니다. 원천 시스템에는 쓰지 않습니다.</p></div><StatusBadge label="감사 기록 전용" tone="info" /></div>
      {notice ? <div className="inline-notice success" role="status"><CheckCircle2 size={16} />{notice}</div> : null}
      {error ? <div className="inline-notice critical" role="alert"><AlertTriangle size={16} /><OperationalText source={error} /></div> : null}
      {editing ? <div className="action-request-form" aria-label={`${editing.label} request form`}><div className="section-heading"><div><h3>{koreanRecord(editing.label) ?? koreanValue(editing.action_id)}</h3><p>운영자 입력을 작성하세요. 제출하면 로컬 감사 기록이 생성됩니다.</p></div><button className="button secondary" type="button" disabled={Boolean(submitting)} onClick={() => setEditing(null)}>Cancel</button></div><div className="decision-form-grid"><label><span>Actor ID</span><input value={values.actorId} onChange={(event) => setValues((current) => ({ ...current, actorId: event.target.value }))} required /></label>{editing.action_id === 'AssignEvidenceReview' ? <><label><span>Assigned team</span><input value={values.assignedTeam ?? ''} onChange={(event) => setValues((current) => ({ ...current, assignedTeam: event.target.value }))} required /></label><label><span>Assignee ID (optional)</span><input value={values.assigneeId ?? ''} onChange={(event) => setValues((current) => ({ ...current, assigneeId: event.target.value }))} /></label></> : null}{editing.action_id === 'RecordValidationReview' ? <label><span>Reviewed status</span><select value={values.reviewedStatus ?? ''} onChange={(event) => setValues((current) => ({ ...current, reviewedStatus: event.target.value }))}><option value="NEEDS_REVIEW">검토 필요</option><option value="PASSED">통과</option><option value="FAILED">실패</option></select></label> : null}<label className="wide"><span>Action reason</span><textarea value={values.actionReason} onChange={(event) => setValues((current) => ({ ...current, actionReason: event.target.value }))} required /></label>{editing.action_id === 'RecordValidationReview' ? <label className="wide"><span>Review summary</span><textarea value={values.reviewSummary ?? ''} onChange={(event) => setValues((current) => ({ ...current, reviewSummary: event.target.value }))} required /></label> : null}<div className="decision-form-actions wide"><button className="button primary" type="button" disabled={Boolean(submitting)} onClick={() => void requestAction(editing)}>{submitting ? '요청 중…' : 'Submit audited request'}</button></div></div></div> : null}
      {detail.ontology_actions.length ? <div className="action-list">{detail.ontology_actions.map((action) => {
        const availability = actionAvailability(action)
        return <article key={action.action_id}><div className="action-icon"><Wrench size={17} /></div><div className="action-copy"><strong>{koreanRecord(action.label) ?? koreanValue(action.action_id)}</strong><OperationalText source={action.description} /><OperationalText source={availability.reason} /></div><button type="button" className="button secondary" disabled={!availability.available || Boolean(submitting)} onClick={() => openAction(action)}>Configure request<ArrowRight size={14} /></button></article>
      })}</div> : <EmptyState title="사용 가능한 조치 요청이 없습니다" description="승인된 조치 목록에서 이 사고에 해당하는 항목이 없습니다." />}
    </section>
  )
}

function AuditHistory({ detail }: { detail: RequestDetail }) {
  const rows = detail.action_audit_history
  const transitions = detail.action_transition_history
  if (!rows.length && !transitions.length) return <EmptyState title="감사 이력이 없습니다" description="조치 요청과 상태 변경이 기록되면 운영자, 상태, 출처를 볼 수 있습니다." />
  return <div className="workspace-stack">{rows.length ? <div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>Action</th><th>Status</th><th>Actor</th><th>Requested</th><th>Validation</th></tr></thead><tbody>{rows.map((row) => <tr key={row.execution_uri}><td>{koreanRecord(row.action_type_label ?? '') ?? koreanValue(row.action_type_id)}</td><td><StatusBadge label={koreanValue(row.action_status)} tone={statusTone(row.action_status)} /></td><td>{row.actor_id}</td><td>{koreanDateTime(row.requested_at)}</td><td>{koreanValue(row.validation_status)}</td></tr>)}</tbody></table></div> : null}{transitions.length ? <div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>Transition</th><th>Actor</th><th>Reason</th><th>Recorded</th></tr></thead><tbody>{transitions.map((row) => <tr key={row.transition_uri}><td>{row.from_state ? koreanValue(row.from_state) : '최초'} → {koreanValue(row.to_state)}</td><td>{row.actor_id}</td><td><OperationalText source={row.transition_reason} /></td><td>{koreanDateTime(row.generated_at)}</td></tr>)}</tbody></table></div> : null}</div>
}

function ImpactTab({ detail }: { detail: RequestDetail }) {
  const impact = detail.impact_snapshot
  if (!impact) return <EmptyState title="영향 범위 기록이 없습니다" description="이 사고에 연결된 위험 용량과 이중화 영향 기록이 없습니다." />
  const powerState = impact.power_redundancy_lost == null ?  '미확인' : impact.power_redundancy_lost ? '상실' : '사용 가능'
  const coolingState = impact.cooling_redundancy_lost == null ?  '미확인' : impact.cooling_redundancy_lost ? '상실' : '사용 가능'
  return (
    <div className="workspace-stack">
      <section className="impact-hero"><div><span className="eyebrow">Operational exposure</span><h2>{knownMetric(impact.affected_gpu_count, ' GPUs')} · {knownMetric(impact.estimated_capacity_risk_kw, ' kW')} 위험 노출</h2><p>최근 영향 기록에 포함된 랙 · {knownMetric(impact.affected_rack_count)}</p></div><StatusBadge label={koreanValue(impact.redundancy_state)} tone={impact.redundancy_state.includes('LOST') ? 'critical' : impact.redundancy_state === 'Unknown' ? 'neutral' : 'success'} /></section>
      <section className="case-metrics four">
        <Metric label="GPU capacity" value={knownMetric(impact.estimated_gpu_capacity_risk_pct, '%', 1)} detail={`영향받은 GPU ${knownMetric(impact.affected_gpu_count)}`} tone={impact.estimated_gpu_capacity_risk_pct == null ? 'neutral' : 'warning'} icon={<Cpu size={17} />} />
        <Metric label="Power redundancy" value={powerState} detail="전원 경로 상태" tone={impact.power_redundancy_lost == null ? 'neutral' : impact.power_redundancy_lost ? 'critical' : 'success'} icon={<Zap size={17} />} />
        <Metric label="Cooling redundancy" value={coolingState} detail="냉각 경로 상태" tone={impact.cooling_redundancy_lost == null ? 'neutral' : impact.cooling_redundancy_lost ? 'critical' : 'success'} icon={<Activity size={17} />} />
        <Metric label="Thermal exposure" value={knownMetric(impact.thermal_breach_minutes, 'm')} detail="온도 기준 초과 시간" tone={impact.thermal_breach_minutes == null ? 'neutral' : impact.thermal_breach_minutes ? 'warning' : 'success'} icon={<Thermometer size={17} />} />
      </section>
      <section className="overview-grid">
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Recovery dependencies</h2><p>공급업체, 예비 부품, 완화 조치 상태</p></div></div><div className="evidence-rows"><EvidenceRow label="Vendor state" value={koreanValue(impact.vendor_status)} detail={impact.vendor_eta_at ? `ETA ${koreanDateTime(impact.vendor_eta_at)}` : '도착 예정 시각 미기록'} tone={impact.vendor_status.includes('MISSED') ? 'critical' : 'neutral'} /><EvidenceRow label="Mitigation" value={koreanValue(impact.mitigation_status)} detail="최근 운영 상태" tone={impact.mitigation_status.includes('DEGRADED') ? 'warning' : 'success'} /><EvidenceRow label="Snapshot source" value={koreanValue(impact.source_system)} detail={koreanDateTime(impact.snapshot_at)} /></div></div>
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Telemetry evidence</h2><p>영향 기록에 연결된 측정값</p></div></div>{impact.telemetry_readings.length ? <div className="evidence-rows">{impact.telemetry_readings.map((reading) => <EvidenceRow key={reading.metric} label={koreanValue(reading.metric)} value={`${reading.value} ${reading.unit}`} detail={koreanValue(reading.status)} tone={reading.status.includes('CRITICAL') ? 'critical' : reading.status.includes('WARNING') ? 'warning' : 'neutral'} />)}</div> : <EmptyState title="원격 측정값이 없습니다" description="이 영향 기록에 연결된 측정값이 없습니다." />}</div>
      </section>
      <Disclosure title="Priority score inputs" summary="사고 우선순위 산정에 사용한 값"><div className="score-grid">{[
        ['Downtime', detail.request.downtime_score], ['Stage delay', detail.request.stage_delay_score], ['Capacity risk', detail.request.capacity_risk_score], ['Redundancy risk', detail.request.redundancy_risk_score], ['Thermal risk', detail.request.thermal_risk_score], ['Vendor risk', detail.request.vendor_eta_risk_score],
      ].map(([label, value]) => <div key={String(label)}><span>{label}</span><strong>{knownMetric(value as number | null, '', 1)}</strong></div>)}</div></Disclosure>
    </div>
  )
}

function knownMetric(value: number | null, suffix = '', fractionDigits = 0): string {
  return value == null ? '미확인' : `${value.toFixed(fractionDigits)}${suffix}`
}

function EvidenceTab({ detail, semantic }: { detail: RequestDetail; semantic: Partial<RequestSemanticContext> | null }) {
  const validationStatus = semantic?.validation?.status ?? 'UNKNOWN'
  const validationPassed = validationStatus === 'CONFORMS'
  const evidenceStatus = detail.impact_confidence_status
  const evidenceTrusted = evidenceStatus === 'TRUSTED' && detail.impact_trust_flags.length === 0
  const evidenceVerdict = detail.impact_trust_flags.length
    ? '권장 조치를 적용하기 전에 근거를 검토하세요'
    : evidenceTrusted
      ? '최근 분석에서 근거 신뢰 상태가 확인됐습니다'
      : '확인된 근거 평가가 없습니다'
  const incidentEvidence = semantic?.incidentEvidence
  const incidentEvidenceLabel = incidentEvidence == null ? '미확인' : incidentEvidence.found ? '연결됨' : '누락'
  return (
    <div className="workspace-stack">
      <section className="evidence-verdict"><div className={`verdict-icon ${evidenceTrusted ? 'success' : 'warning'}`}>{evidenceTrusted ? <ShieldCheck size={22} /> : <AlertTriangle size={22} />}</div><div><span className="eyebrow">Evidence verdict</span><h2>{evidenceVerdict}</h2><OperationalText source={detail.restore_readiness.summary ?? '복구 준비 상태에 관한 추가 기록이 없습니다.'} /></div></section>
      <section className="case-metrics four">
        <Metric label="Impact confidence" value={koreanValue(detail.impact_confidence_status)} detail={`근거 문제 ${detail.impact_trust_flags.length}건`} tone={evidenceTone(detail.impact_confidence_status, detail.impact_trust_flags.length)} icon={<ShieldCheck size={17} />} />
        <Metric label="Source quality" value={detail.quality_flags.length ? '검토 필요' : evidenceTrusted ? '최신' : '미확인'} detail={`원천 점검 항목 ${detail.quality_flags.length}건`} tone={detail.quality_flags.length ? 'warning' : evidenceTrusted ? 'success' : 'neutral'} icon={<Database size={17} />} />
        <Metric label="Graph validation" value={koreanValue(validationStatus)} detail={validationStatus === 'UNKNOWN' ? '확인된 검증 요약 없음' : `검증 문제 ${semantic?.validation?.issue_count ?? 0}건`} tone={validationPassed ? 'success' : validationStatus === 'UNKNOWN' ? 'neutral' : 'warning'} icon={<CheckCircle2 size={17} />} />
        <Metric label="Incident evidence" value={incidentEvidenceLabel} detail="사고와 영향 자산의 연결" tone={incidentEvidence == null ? 'neutral' : incidentEvidence.found ? 'success' : 'critical'} icon={<GitBranch size={17} />} />
      </section>
      <section className="overview-grid">
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Evidence issues</h2><p>근거를 사용하기 전에 확인할 사항</p></div></div>{detail.impact_trust_flags.length ? <div className="issue-list">{detail.impact_trust_flags.map((flag, index) => <article key={`${flag.issue_type}-${index}`}><AlertTriangle size={16} /><div><strong>{koreanValue(flag.issue_type)}</strong><OperationalText source={flag.message} /><small>{koreanValue(flag.severity)}</small></div></article>)}</div> : <EmptyState title="영향 근거 문제가 없습니다" description="이 사고에 연결된 영향 근거 점검 항목이 없습니다." />}</div>
        <div className="workspace-section compact"><div className="section-heading"><div><h2>Validation records</h2><p>운영 복귀 검증 근거</p></div></div>{detail.validation_results.length ? <div className="evidence-rows">{detail.validation_results.map((item) => <EvidenceRow key={item.validation_id} label={item.validator_id ? koreanValue(item.validator_id) : '검증자 미배정'} value={koreanValue(item.validation_status)} detail={item.failure_reason ? <OperationalText source={item.failure_reason} /> : koreanDateTime(item.validation_completed_at)} tone={item.validation_status === 'PASSED' ? 'success' : 'warning'} />)}</div> : <EmptyState title="검증 기록이 없습니다" description="연결된 운영 복귀 검증 기록이 없습니다." />}</div>
      </section>
      <Disclosure title="Technical semantic evidence" summary="검토용 SHACL 검증 문제, 그래프 기록, 출처">
        <div className="technical-grid">
          <TechnicalGroup title="Graph validation" rows={(semantic?.validation?.issues ?? []).map((issue) => ({ title: issue.message, detail: `${issue.focus_node} · ${issue.result_path}`, meta: issue.severity }))} empty="No SHACL contract issues" />
          <TechnicalGroup title="Provenance chain" rows={detail.provenance_trace.map((item) => ({ title: item.label, detail: item.detail, meta: item.resource_uri }))} empty="No provenance chain available" />
          <TechnicalGroup title="Direct facts" rows={detail.ontology_evidence.direct_facts.map((fact) => ({ title: fact.label, detail: fact.value, meta: fact.resource_uri ?? fact.detail }))} empty="No direct ontology facts" />
          <TechnicalGroup title="Inferred facts" rows={detail.ontology_evidence.inferred_facts.map((fact) => ({ title: fact.label, detail: fact.value, meta: fact.resource_uri ?? fact.detail }))} empty="No inferred ontology facts" />
        </div>
      </Disclosure>
    </div>
  )
}

function TechnicalGroup({ title, rows, empty }: { title: string; rows: { title: string; detail: string; meta: string }[]; empty: string }) {
  return <section><h3>{title}</h3>{rows.length ? <div className="technical-list">{rows.map((row, index) => <div key={`${row.title}-${index}`}><strong>{koreanRecord(row.title) ?? koreanValue(row.title)}</strong><OperationalText source={row.detail} /><code>{row.meta}</code></div>)}</div> : <p className="technical-empty">{empty}</p>}</section>
}

function DependenciesTab({ detail, semantic, dependencies }: { detail: RequestDetail; semantic: Partial<RequestSemanticContext> | null; dependencies: InfrastructureDependency[] }) {
  const activePathIncidents = dependencies.reduce((sum, item) => sum + item.dependent_active_incident_count + item.dependency_active_incident_count, 0)
  return (
    <div className="workspace-stack">
      <section className="dependency-question"><div><span className="eyebrow">Dependency question</span><h2>어떤 전원·냉각·인프라 경로가 복구 차단의 영향을 넓히고 있나요?</h2><p>복구 우선순위와 영향 범위를 판단하는 데 관련된 경로를 표시합니다.</p></div><Network size={26} /></section>
      <section className="case-metrics four">
        <Metric label="Direct paths" value={dependencies.length} detail="등록된 자산 간 관계" icon={<Network size={17} />} />
        <Metric label="Path incidents" value={activePathIncidents} detail="연관 경로에서 진행 중인 사고" tone={activePathIncidents ? 'warning' : 'success'} icon={<AlertTriangle size={17} />} />
        <Metric label="Inferred downstream" value={semantic?.blastRadius ? semantic.blastRadius.inferred_downstream_assets.length : '미확인'} detail="그래프에서 추론한 하위 영향" tone={semantic?.blastRadius ? 'warning' : 'neutral'} icon={<GitBranch size={17} />} />
        <Metric label="Capacity exposed" value={knownMetric(detail.request.estimated_capacity_risk_kw, ' kW')} detail={`${knownMetric(detail.request.affected_gpu_count)} GPUs`} tone={detail.request.estimated_capacity_risk_kw == null ? 'neutral' : 'warning'} icon={<Zap size={17} />} />
      </section>
      <section className="workspace-section"><div className="section-heading"><div><h2>Infrastructure dependency paths</h2><p>직접 연결된 자산 경로 · {koreanAsset(detail.request.asset_id)}.</p></div></div>{dependencies.length ? <div className="dependency-list">{dependencies.map((item, index) => <article key={`${item.dependency_id}-${index}`}><div className="dependency-type"><Boxes size={16} /><span>{koreanValue(item.dependency_role)}</span></div><div className="dependency-flow"><div><small>Dependent</small><strong>{koreanAsset(item.dependent_asset_id)}</strong><span>{koreanValue(item.dependent_status)}</span></div><ArrowRight size={18} /><div><small>Dependency</small><strong>{koreanAsset(item.dependency_asset_id)}</strong><span>{koreanValue(item.dependency_status)}</span></div></div><StatusBadge label={koreanValue(item.impact_scope)} tone={item.dependency_active_incident_count || item.dependent_active_incident_count ? 'warning' : 'neutral'} /></article>)}</div> : <EmptyState title="직접 의존 경로가 없습니다" description="이 자산과 연결된 전원·냉각·원격 측정 경로가 없습니다." />}</section>
      <Disclosure title="Reasoning and blast-radius evidence" summary={semantic?.blastRadius ? `영향받는 사고 ${semantic.blastRadius.affected_incident_count}건` : '영향받는 사고 수 미확인'}><div className="technical-grid"><TechnicalGroup title="Dependency findings" rows={(semantic?.dependencyImpact?.reasoning_findings ?? []).map((item) => ({ title: item.summary, detail: item.source_record_uri ?? '원천 기록 미확인', meta: item.finding_uri }))} empty="의존 경로 판단 기록이 없습니다." /><TechnicalGroup title="Blast-radius findings" rows={(semantic?.blastRadius?.reasoning_findings ?? []).map((item) => ({ title: item.summary, detail: item.source_record_uri ?? '원천 기록 미확인', meta: item.finding_uri }))} empty="영향 범위 판단 기록이 없습니다." /></div></Disclosure>
    </div>
  )
}

function EvidenceRow({ label, value, detail, tone = 'neutral' }: { label: string; value: string; detail: ReactNode; tone?: Tone }) {
  return <div className={`evidence-row ${tone}`}><div><span>{label}</span><strong>{value}</strong></div>{typeof detail === 'string' ? <small>{detail}</small> : detail}</div>
}

function statusTone(status: string): Tone {
  if (status === 'APPROVED' || status === 'CLOSED' || status === 'PASSED') return 'success'
  if (status === 'REJECTED' || status === 'FAILED') return 'critical'
  return 'warning'
}
