import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Bot, CheckCircle2, GitPullRequestArrow, RefreshCcw, Search, ShieldQuestion, Workflow, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  fetchActionReviewQueuePage,
  fetchAiProposalReviewQueuePage,
  fetchOntologyReviewQueuePage,
} from './reviewInboxRepository'
import { fetchReviewAttentionSignals, type FollowUpItem } from '../recovery-queue'
import { submitAiProposalReview } from '../../aiGovernanceApi'
import { submitOntologyActionTransition, type OntologyActionLifecycleState } from '../../ontologyActionApi'
import { AppShell } from '../../app/AppShell'
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination, StatusBadge, type Tone } from '../../components/ui'
import { useAsyncResource } from '../../hooks/useAsyncResource'
import { OperationalText } from '../../components/OperationalText'
import { koreanAsset, koreanContent, koreanDateTime, koreanValue } from '../../utils/recoveryContent'
import type { PagedResult } from '../../shared/pagination'
import { availableActionTransitions, isAiProposalActionable } from './reviewUtils'
import type { AiProposalItem, OntologyActionReviewQueueItem, OntologyReviewQueueItem } from './reviewInboxModel'

type ReviewType = 'action' | 'ai' | 'promotion' | 'reasoning' | 'attention'
type ReviewRecord =
  | { kind: 'action'; item: OntologyActionReviewQueueItem }
  | { kind: 'ai'; item: AiProposalItem }
  | { kind: 'promotion' | 'reasoning'; item: OntologyReviewQueueItem }
  | { kind: 'attention'; item: FollowUpItem }
type ReviewPage = PagedResult<ReviewRecord> & { scope: ReviewType }

const categories: { id: ReviewType; label: string; icon: typeof GitPullRequestArrow }[] = [
  { id: 'action', label: 'Governed actions', icon: GitPullRequestArrow },
  { id: 'ai', label: 'AI proposals', icon: Bot },
  { id: 'promotion', label: 'Promotions', icon: CheckCircle2 },
  { id: 'reasoning', label: 'Reasoning', icon: Workflow },
  { id: 'attention', label: 'Case attention', icon: ShieldQuestion },
]

const PAGE_SIZE = 20
const emptyPageInfo = { page: 1, pageSize: PAGE_SIZE, pageCount: 1, totalRecords: 0 }

async function fetchCategory(type: Exclude<ReviewType, 'attention'>, page: number): Promise<ReviewPage> {
  if (type === 'action') {
    const result = await fetchActionReviewQueuePage(page, PAGE_SIZE)
    return { scope: type, records: result.records.map((item) => ({ kind: 'action' as const, item })), page_info: result.page_info }
  }
  if (type === 'ai') {
    const result = await fetchAiProposalReviewQueuePage(page, PAGE_SIZE)
    return { scope: type, records: result.records.map((item) => ({ kind: 'ai' as const, item })), page_info: result.page_info }
  }
  const result = await fetchOntologyReviewQueuePage(type, page, PAGE_SIZE)
  return { scope: type, records: result.records.map((item) => ({ kind: type, item })), page_info: result.page_info }
}

function attentionPage(rows: FollowUpItem[], page: number): ReviewPage {
  const start = (page - 1) * PAGE_SIZE
  return {
    scope: 'attention',
    records: rows.slice(start, start + PAGE_SIZE).map((item) => ({ kind: 'attention', item })),
    page_info: { page, pageSize: PAGE_SIZE, pageCount: Math.max(1, Math.ceil(rows.length / PAGE_SIZE)), totalRecords: rows.length },
  }
}

async function fetchCounts(): Promise<Record<Exclude<ReviewType, 'attention'>, number | null>> {
  const results = await Promise.allSettled([
    fetchActionReviewQueuePage(1, 1),
    fetchAiProposalReviewQueuePage(1, 1),
    fetchOntologyReviewQueuePage('promotion', 1, 1),
    fetchOntologyReviewQueuePage('reasoning', 1, 1),
  ])
  const total = (result: PromiseSettledResult<PagedResult<unknown>>) => result.status === 'fulfilled' ? result.value.page_info.totalRecords : null
  return {
    action: total(results[0]), ai: total(results[1]), promotion: total(results[2]), reasoning: total(results[3]),
  }
}

function isAttentionSignal(item: FollowUpItem) {
  return item.impact_confidence_status !== 'TRUSTED' || item.impact_trust_issue_count > 0 || item.current_stage.includes('VALIDATION')
}

export function ReviewInboxPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedType = searchParams.get('type') as ReviewType | null
  const activeType = categories.some((category) => category.id === requestedType) ? requestedType! : 'action'
  const requestedPage = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1)
  const review = useAsyncResource(useCallback(
    () => activeType === 'attention' ? Promise.resolve(null) : fetchCategory(activeType, requestedPage),
    [activeType, requestedPage],
  ))
  const attention = useAsyncResource(useCallback(async () => (await fetchReviewAttentionSignals()).filter(isAttentionSignal), []))
  const queue = activeType === 'attention' ? attention : review
  const counts = useAsyncResource(useCallback(() => fetchCounts(), []))
  const query = (searchParams.get('q') ?? '').trim().toLowerCase()
  const currentPage = activeType === 'attention'
    ? attention.data && attentionPage(attention.data, requestedPage)
    : review.data?.scope === activeType && review.data.page_info.page === requestedPage ? review.data : null
  const pageInfo = currentPage?.page_info ?? emptyPageInfo

  const updateParams = (updates: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key))
    setSearchParams(next)
  }
  const visible = useMemo(() => {
    const rows = currentPage?.records ?? []
    return query ? rows.filter((record) => searchableText(record).toLowerCase().includes(query)) : rows
  }, [currentPage, query])
  const refresh = () => { review.refresh(); attention.refresh(); counts.refresh() }
  const totals = { ...counts.data, attention: attention.data?.length }
  const knownTotal = Object.values(totals).reduce<number>((sum, count) => sum + (count ?? 0), 0)

  return <AppShell>
    <PageHeader eyebrow="Specialist workspace" title="Review Inbox" description="저장된 검토 기록과 사고 상태에서 확인한 검토 신호를 유형별로 조회합니다." actions={<div className="freshness-actions"><div className={`freshness ${queue.error || queue.stale ? 'warning' : ''}`}><span className="freshness-dot" /><div><strong>{counts.data ? `${knownTotal} 건 확인` : '검토 항목 확인 중'}</strong><span>{koreanDateTime(queue.refreshedAt?.toISOString())}</span></div></div><button className="icon-button" type="button" onClick={refresh} aria-label="Refresh review queues"><RefreshCcw size={17} className={queue.loading ? 'spin' : ''} /></button></div>} />
    {queue.error && !currentPage ? <ErrorState message="선택한 검토 항목을 불러오지 못했습니다." retry={queue.refresh} /> : null}
    {queue.error && currentPage ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />새로고침에 실패해 마지막 조회 결과를 표시합니다.</div> : null}
    {counts.error ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />일부 항목의 건수를 조회하지 못했습니다.</div> : null}
    {queue.loading && !currentPage ? <LoadingState label="선택한 검토 항목을 불러오는 중입니다" /> : null}
    <nav className="review-filters" aria-label="Review categories">{categories.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={activeType === id ? 'active' : ''} aria-pressed={activeType === id} onClick={() => updateParams({ type: id === 'action' ? undefined : id, page: undefined, q: undefined })}><Icon size={16} />{label}<span>{totals[id] ?? '—'}</span></button>)}</nav>
    {currentPage ? <>
      <section className="review-summary" aria-label="Selected review workload"><div><span>Selected queue</span><strong>{categories.find((item) => item.id === activeType)?.label}</strong><small>기록 출처 기준</small></div><div><span>Total results</span><strong>{pageInfo.totalRecords}</strong><small>조회 결과 기준</small></div><div><span>Current page</span><strong>{pageInfo.page} / {pageInfo.pageCount}</strong><small>{queue.stale ? '이전 조회 결과' : '최근 조회 결과'}</small></div><div><span>Queue behavior</span><strong>{activeType === 'attention' ? '사고 상세로 이동' : activeType === 'action' || activeType === 'ai' ? '검토 가능' : '읽기 전용'}</strong><small>{activeType === 'attention' ? '사고 기록을 바탕으로 표시' : '저장된 기록 기준'}</small></div></section>
      <section className="review-toolbar" aria-label="Review search and result context"><label className="search-field"><Search size={17} /><span className="sr-only">Search current review page</span><input key={searchParams.get('q') ?? ''} type="search" placeholder="Search this result page" defaultValue={searchParams.get('q') ?? ''} onBlur={(event) => { if (event.currentTarget.value !== (searchParams.get('q') ?? '')) updateParams({ q: event.currentTarget.value || undefined }) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); updateParams({ q: event.currentTarget.value || undefined }) } }} />{searchParams.get('q') ? <button type="button" onClick={() => updateParams({ q: undefined })} aria-label="Clear review search"><X size={15} /></button> : null}</label><p>현재 페이지에서 검색합니다.</p></section>
      <section className="review-list" aria-label={`${categories.find((item) => item.id === activeType)?.label} items`}>{visible.length ? visible.map((record) => <ReviewCard key={recordKey(record)} record={record} onComplete={refresh} />) : <EmptyState title="No matching items" description="검색 조건에 맞는 검토 항목이 없습니다." />}</section>
      <Pagination page={pageInfo.page} pageCount={pageInfo.pageCount} total={pageInfo.totalRecords} pageSize={pageInfo.pageSize} onChange={(page) => updateParams({ page: page === 1 ? undefined : String(page), q: undefined })} label="Review queue pages" />
    </> : null}
  </AppShell>
}

function ReviewCard({ record, onComplete }: { record: ReviewRecord; onComplete: () => void }) {
  if (record.kind === 'action') return <ActionReviewCard item={record.item} onComplete={onComplete} />
  if (record.kind === 'ai') return <AiReviewCard item={record.item} onComplete={onComplete} />
  if (record.kind === 'attention') return <AttentionCard item={record.item} />
  return <LifecycleCard kind={record.kind} item={record.item} />
}

function ActionReviewCard({ item, onComplete }: { item: OntologyActionReviewQueueItem; onComplete: () => void }) {
  const transitions = availableActionTransitions(item.current_state)
  const [editing, setEditing] = useState(false), [actor, setActor] = useState(''), [reason, setReason] = useState('')
  const [toState, setToState] = useState<OntologyActionLifecycleState | ''>(transitions[0] ?? '')
  const [submitting, setSubmitting] = useState(false), [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!toState || !actor.trim() || !reason.trim()) { setError('검토자, 변경 상태, 사유를 입력하세요.'); return }
    setSubmitting(true); setError(null)
    try { await submitOntologyActionTransition({ target_execution_uri: item.execution_uri, to_state: toState, actor_id: actor.trim(), transition_reason: reason.trim() }); setEditing(false); onComplete() }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Action transition failed.') }
    finally { setSubmitting(false) }
  }
  return <article className="review-card warning"><CardStatus label="Governed action" tone="warning" date={item.state_generated_at} /><div className="review-card-main"><h2>{koreanValue(item.action_type_id)}</h2><OperationalText source={item.action_reason} /><dl><div><dt>Current state</dt><dd>{koreanValue(item.current_state)}</dd></div><div><dt>Incident</dt><dd>{item.incident_id}</dd></div><div><dt>Requested by</dt><dd>{item.actor_id}</dd></div><div><dt>Execution</dt><dd>{item.execution_id}</dd></div></dl>{editing ? <InlineDecisionForm error={error}><label><span>Next state</span><select value={toState} onChange={(event) => setToState(event.target.value as OntologyActionLifecycleState)}>{transitions.map((state) => <option key={state} value={state}>{koreanValue(state)}</option>)}</select></label><label><span>Reviewer ID</span><input value={actor} onChange={(event) => setActor(event.target.value)} required /></label><label className="wide"><span>Transition reason</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} required /></label><FormActions submitting={submitting} onCancel={() => setEditing(false)} onSubmit={() => void submit()} /></InlineDecisionForm> : null}</div><div className="review-card-action"><button className="button secondary" type="button" disabled={!transitions.length} onClick={() => setEditing(true)}>{transitions.length ? 'Review transition' : 'Lifecycle complete'}</button></div></article>
}

function AiReviewCard({ item, onComplete }: { item: AiProposalItem; onComplete: () => void }) {
  const [editing, setEditing] = useState(false), [actor, setActor] = useState(''), [reason, setReason] = useState('')
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE')
  const [submitting, setSubmitting] = useState(false), [error, setError] = useState<string | null>(null)
  const actionable = isAiProposalActionable(item.review_status)
  const submit = async () => {
    if (!actor.trim() || !reason.trim()) { setError('검토자와 검토 사유를 입력하세요.'); return }
    setSubmitting(true); setError(null)
    try { await submitAiProposalReview({ proposal_uri: item.proposal_uri, proposal_id: item.proposal_id, decision, actor_id: actor.trim(), review_reason: reason.trim() }); setEditing(false); onComplete() }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'AI proposal review failed.') }
    finally { setSubmitting(false) }
  }
  return <article className={`review-card ${item.risk_level === 'CRITICAL' ? 'critical' : 'warning'}`}><CardStatus label="AI proposal" tone={item.risk_level === 'CRITICAL' ? 'critical' : 'warning'} date={item.generated_at} /><div className="review-card-main"><OperationalText source={item.summary} /><OperationalText source={item.rationale} /><dl><div><dt>Review state</dt><dd>{koreanValue(item.review_status)}</dd></div><div><dt>Incident</dt><dd>{item.incident_id}</dd></div><div><dt>Generated by</dt><dd>{item.actor_id || item.model_id}</dd></div><div><dt>Confidence</dt><dd>{Math.round(item.confidence_score * 100)}%</dd></div></dl>{editing ? <InlineDecisionForm error={error}><label><span>Decision</span><select value={decision} onChange={(event) => setDecision(event.target.value as 'APPROVE' | 'REJECT')}><option value="APPROVE">Approve</option><option value="REJECT">Reject</option></select></label><label><span>Reviewer ID</span><input value={actor} onChange={(event) => setActor(event.target.value)} required /></label><label className="wide"><span>Review reason</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} required /></label><FormActions submitting={submitting} onCancel={() => setEditing(false)} onSubmit={() => void submit()} /></InlineDecisionForm> : null}</div><div className="review-card-action"><button className="button secondary" type="button" disabled={!actionable} onClick={() => setEditing(true)}>{actionable ? 'Review proposal' : koreanValue(item.review_status)}</button></div></article>
}

function LifecycleCard({ kind, item }: { kind: 'promotion' | 'reasoning'; item: OntologyReviewQueueItem }) { return <article className="review-card warning"><CardStatus label={kind} tone="warning" /><div className="review-card-main"><h2>{koreanContent(item.review_action_label) ?? '검토 항목'}</h2><OperationalText source={item.evidence_summary} /><dl><div><dt>Status</dt><dd>{koreanValue(item.review_status)}</dd></div><div><dt>Target</dt><dd>{koreanContent(item.target_label) ?? item.target_label}</dd></div><div><dt>Release</dt><dd>{item.release_id}</dd></div><div><dt>Capability</dt><dd>{item.disabled_reason ? <OperationalText source={item.disabled_reason} /> : '쓰기 기능 미지원'}</dd></div></dl></div><div className="review-card-action"><button className="button secondary" type="button" disabled>Read only</button></div></article> }
function AttentionCard({ item }: { item: FollowUpItem }) { const critical = item.restore_readiness_status === 'NOT_READY'; return <article className={`review-card ${critical ? 'critical' : 'warning'}`}><CardStatus label="Case signal" tone={critical ? 'critical' : 'warning'} /><div className="review-card-main"><h2>{item.request_number} · {koreanAsset(item.asset_id)}</h2><OperationalText source={item.restore_readiness_summary ?? item.reason_summary} /><dl><div><dt>Signal source</dt><dd>현재 사고 상태에서 확인</dd></div><div><dt>Evidence issues</dt><dd>{item.impact_trust_issue_count}</dd></div><div><dt>Stage</dt><dd>{koreanValue(item.current_stage)}</dd></div><div><dt>Asset</dt><dd>{koreanAsset(item.asset_id)}</dd></div></dl></div><div className="review-card-action"><Link className="button secondary" to={`/recovery-cases/${item.incident_id}?tab=evidence`}>Open case <ArrowRight size={14} /></Link></div></article> }
function CardStatus({ label, tone, date }: { label: string; tone: Tone; date?: string }) { return <div className="review-card-status"><StatusBadge label={koreanValue(label)} tone={tone} /><span>{date ? koreanDateTime(date) : '현재 기록 기준'}</span></div> }
function InlineDecisionForm({ children, error }: { children: ReactNode; error: string | null }) { return <div className="decision-form">{error ? <div className="inline-notice critical" role="alert"><AlertTriangle size={15} />{error}</div> : null}<div className="decision-form-grid">{children}</div></div> }
function FormActions({ submitting, onCancel, onSubmit }: { submitting: boolean; onCancel: () => void; onSubmit: () => void }) { return <div className="decision-form-actions wide"><button className="button secondary" type="button" disabled={submitting} onClick={onCancel}>Cancel</button><button className="button primary" type="button" disabled={submitting} onClick={onSubmit}>{submitting ? 'Submitting…' : 'Submit decision'}</button></div> }
function recordKey(record: ReviewRecord) { if (record.kind === 'action') return record.item.execution_uri; if (record.kind === 'ai') return record.item.proposal_uri; if (record.kind === 'attention') return record.item.incident_id; return `${record.kind}-${record.item.target_uri}-${record.item.release_id}` }
function searchableText(record: ReviewRecord) { if (record.kind === 'action') return `${record.item.action_type_id} ${record.item.action_reason} ${record.item.actor_id} ${record.item.incident_id}`; if (record.kind === 'ai') return `${record.item.summary} ${record.item.rationale} ${record.item.actor_id} ${record.item.incident_id}`; if (record.kind === 'attention') return `${record.item.request_number} ${record.item.request_title} ${record.item.asset_name} ${koreanAsset(record.item.asset_id)}`; return `${record.item.review_action_label} ${record.item.evidence_summary} ${record.item.target_label} ${record.item.release_id}` }
