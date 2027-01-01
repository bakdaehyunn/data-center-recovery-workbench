import { Fragment, useCallback, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  Clock3,
  Cpu,
  Filter,
  RefreshCcw,
  Search,
  SlidersHorizontal,
  Zap,
  X,
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { fetchFilterMetadata, fetchRecoveryQueueSnapshot } from './recoveryQueueRepository'
import { AppShell } from '../../app/AppShell'
import { ErrorState, LoadingState, Metric, PageHeader, StatusBadge } from '../../components/ui'
import { SimulationAlarmSource, SimulationEvidenceDetails } from '../recovery-case'
import { handoffNextChecks, type SimulationReview } from '../../simulationReview'
import { OperationalText } from '../../components/OperationalText'
import { koreanAsset, koreanRecord, koreanDuration, koreanEvidence, koreanValue } from '../../utils/recoveryContent'
import { useAsyncResource } from '../../hooks/useAsyncResource'
import { ReviewPriority } from './reviewPriority'
import { compareReviewPriority, reviewPriorityLabels, type ReviewPriorityStatus } from './reviewPriorityModel'
import type { FollowUpItem } from './recoveryQueueModel'
import {
  evidenceTone,
  readinessTone,
} from '../../utils/format'

type SortKey = 'priority' | 'blocked' | 'capacity' | 'gpus'
const filterLabels: Record<string, string> = {
  q: 'Search', zone: 'Zone', asset: 'Asset', priority: 'Review Priority', stage: 'Recovery stage', evidence: 'Evidence',
}

function activeFilterCount(params: URLSearchParams) {
  return ['q', 'zone', 'asset', 'priority', 'stage', 'evidence'].filter((key) => params.get(key)).length
}

function filteredRows(rows: FollowUpItem[], params: URLSearchParams) {
  const query = (params.get('q') ?? '').trim().toLowerCase()
  const zone = params.get('zone')
  const asset = params.get('asset')
  const hasReviewPriority = rows.some((row) => row.review_priority)
  const priority = hasReviewPriority ? params.get('priority') : null
  const stage = params.get('stage')
  const evidence = params.get('evidence')
  const sort = (params.get('sort') ?? 'priority') as SortKey

  return rows
    .filter((row) => !query || [row.request_number, row.request_title, row.asset_name, row.zone_name, row.recommended_action, row.reason_summary, koreanRecord(row.reason_summary) ?? '', koreanAsset(row.asset_id), koreanAsset(row.zone_id), koreanValue(row.current_stage), koreanRecord(row.request_title) ?? '', koreanRecord(row.recommended_action) ?? '']
      .some((value) => value.toLowerCase().includes(query)))
    .filter((row) => !zone || row.zone_id === zone)
    .filter((row) => !asset || row.asset_id === asset)
    .filter((row) => !priority || row.review_priority?.status === priority)
    .filter((row) => !stage || row.current_stage === stage)
    .filter((row) => {
      if (!evidence) return true
      const needsReview = row.impact_confidence_status !== 'TRUSTED' || row.impact_trust_issue_count > 0
      return evidence === 'review' ? needsReview : !needsReview
    })
    .sort((left, right) => {
      if (sort !== 'priority') {
        const deferred = Number(left.review_priority?.status === 'ASSESSMENT_DEFERRED')
          - Number(right.review_priority?.status === 'ASSESSMENT_DEFERRED')
        if (deferred) return deferred
      }
      if (sort === 'blocked') return compareNullableDesc(left.hours_in_current_stage, right.hours_in_current_stage)
      if (sort === 'capacity') return compareNullableDesc(left.estimated_capacity_risk_kw, right.estimated_capacity_risk_kw)
      if (sort === 'gpus') return compareNullableDesc(left.affected_gpu_count, right.affected_gpu_count)
      return compareReviewPriority(left, right)
    })
}

function compareNullableDesc(left: number | null, right: number | null): number {
  if (left == null) return right == null ? 0 : 1
  if (right == null) return -1
  return right - left
}

function sumKnown(values: (number | null)[]): number | null {
  return values.some((value) => value == null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
}

function evidenceLabel(row: FollowUpItem) {
  return row.impact_confidence_status === 'TRUSTED' && row.impact_trust_issue_count === 0
    ? '기록된 검토 이슈 없음' : koreanEvidence(row.impact_confidence_status, row.impact_trust_issue_count)
}

function caseTitle(row: FollowUpItem) {
  return row.request_title === 'Unknown incident title' ? null : koreanRecord(row.request_title)
}

function blockerLabel(row: FollowUpItem) {
  if (row.restore_readiness_status !== 'NOT_READY') return null
  const prefix = `${row.incident_id} 복구 차단 사유 · `
  const translated = koreanRecord(row.reason_summary)
  if (!translated?.startsWith(prefix)) return null
  const signals = translated.slice(prefix.length).split(' / ')
  return signals.find((signal) => /^(검증 상태|작업지시 상태) · /.test(signal) && !signal.endsWith('차단')) ?? signals[0]
}

function knownMetric(value: number | null, suffix = '', fractionDigits = 0): string {
  return value == null ? '미확인' : `${value.toFixed(fractionDigits)}${suffix}`
}

export function RecoveryQueuePage() {
  const queue = useAsyncResource(useCallback(() => fetchRecoveryQueueSnapshot(), []))
  const filterMetadata = useAsyncResource(useCallback(() => fetchFilterMetadata(), []))
  const { data, loading, error, stale, refreshedAt } = queue
  const metadata = filterMetadata.data
  const [searchParams, setSearchParams] = useSearchParams()
  const [showFilters, setShowFilters] = useState(false)
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null)
  const rows = useMemo(() => filteredRows(data?.followUps ?? [], searchParams), [data, searchParams])
  const showPriority = data?.followUps.some((row) => row.review_priority) ?? false
  const selected = rows.find((row) => row.incident_id === selectedIncidentId) ?? null
  const filterCount = activeFilterCount(searchParams) - Number(!showPriority && searchParams.has('priority'))

  const setParam = (key: string, value?: string, replace = false) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(key, value)
    else next.delete(key)
    setSearchParams(next, { replace })
  }

  const clearFilters = () => {
    const next = new URLSearchParams()
    if (searchParams.get('sort')) next.set('sort', searchParams.get('sort')!)
    setSearchParams(next)
  }

  const refresh = () => {
    queue.refresh()
    filterMetadata.refresh()
  }

  const restoreBlocked = rows.filter((row) => row.restore_readiness_status === 'NOT_READY').length
  const unverified = rows.filter((row) => row.restore_readiness_status === 'UNKNOWN' || row.restore_readiness_status === 'REVIEW').length
  const capacityExposed = sumKnown(rows.map((row) => row.estimated_capacity_risk_kw))
  const affectedGpus = sumKnown(rows.map((row) => row.affected_gpu_count))

  return (
    <AppShell>
      <PageHeader
        eyebrow="Synthetic demo"
        title="Recovery Queue"
        description={data?.simulation
          ? 'UPS 시뮬레이션 데이터입니다. 대표 사고 INC-001의 복구 단계를 재현합니다.'
          : '합성 사고 기록을 조회합니다. 조치 요청은 로컬 감사 기록에 저장됩니다.'}
        actions={(
          <div className="freshness-actions">
            <div className={`freshness ${error || stale ? 'warning' : ''}`}>
              <span className="freshness-dot" />
              <div><strong>{stale ? '이전 조회 결과 표시 중' : error ? '연결 문제' : '사고 기록을 불러왔습니다'}</strong><span>{relativeTime(refreshedAt)}</span></div>
            </div>
            <button className="icon-button" type="button" onClick={refresh} aria-label="Refresh operations data" title="Refresh operations data">
              <RefreshCcw size={17} className={loading ? 'spin' : ''} />
            </button>
          </div>
        )}
      />

      {error && !data ? <ErrorState message="사고 목록을 불러오지 못했습니다." retry={refresh} /> : null}
      {error && data ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />새로고침에 실패해 마지막으로 조회한 사고 기록을 표시합니다.</div> : null}
      {filterMetadata.error ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />필터 선택지를 불러오지 못했습니다. 현재 적용된 조건으로 사고를 볼 수 있습니다.</div> : null}
      {loading && !data ? <LoadingState label="사고 목록을 불러오는 중입니다" /> : null}

      {data ? (
        <>
          <section className="signal-strip" aria-label="Critical recovery signals">
            <Metric label="Matching cases" value={rows.length} detail={`전체 ${data.followUps.length}건`} icon={<Clock3 size={17} />} />
            <Metric label="Restore blocked" value={restoreBlocked} detail="기록으로 확인된 복구 차단" tone={restoreBlocked ? 'critical' : 'neutral'} icon={<AlertTriangle size={17} />} />
            <Metric label="Needs verification" value={unverified} detail="복구 판단에 추가 확인이 필요한 사고" tone={unverified ? 'warning' : 'neutral'} icon={<Search size={17} />} />
            <Metric label="Capacity exposed" value={knownMetric(capacityExposed, ' kW')} detail={`영향받은 GPU ${knownMetric(affectedGpus)}`} tone={capacityExposed == null ? 'neutral' : 'warning'} icon={<Zap size={17} />} />
          </section>

          <section className="queue-toolbar" aria-label="Recovery queue controls">
            <label className="search-field">
              <Search size={17} />
              <span className="sr-only">Search recovery cases</span>
              <input
                key={searchParams.get('q') ?? ''}
                type="search"
                placeholder="사고, 자산, 구역 또는 조치 검색"
                defaultValue={searchParams.get('q') ?? ''}
                onBlur={(event) => { if (event.currentTarget.value !== (searchParams.get('q') ?? '')) setParam('q', event.currentTarget.value || undefined) }}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); setParam('q', event.currentTarget.value || undefined) } }}
              />
              {searchParams.get('q') ? <button type="button" onClick={() => setParam('q')} aria-label="Clear search"><X size={15} /></button> : null}
            </label>
            <div className="toolbar-actions">
              <label className="compact-select">
                <span>Sort</span>
                <select value={searchParams.get('sort') === 'priority' && !showPriority ? 'capacity' : searchParams.get('sort') ?? (showPriority ? 'priority' : 'capacity')} onChange={(event) => setParam('sort', event.target.value)}>
                  {showPriority ? <option value="priority">Review Priority</option> : null}
                  <option value="blocked">단계 경과 시간순</option>
                  <option value="capacity">위험 용량순</option>
                  <option value="gpus">영향받은 GPU 수</option>
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </label>
              <button className={`button secondary ${showFilters ? 'active' : ''}`} type="button" onClick={() => setShowFilters((value) => !value)} aria-expanded={showFilters}>
                <SlidersHorizontal size={16} /> Filters {filterCount ? <span className="count-badge">{filterCount}</span> : null}
              </button>
            </div>
          </section>

          {showFilters ? (
            <section className="filter-panel" aria-label="Recovery queue filters">
              <Filter size={18} />
              <FilterSelect label="Zone" value={searchParams.get('zone') ?? ''} onChange={(value) => setParam('zone', value)} options={metadata?.infrastructure_zones.map((item) => ({ value: item.id, label: koreanAsset(item.id) })) ?? []} />
              <FilterSelect label="Asset" value={searchParams.get('asset') ?? ''} onChange={(value) => setParam('asset', value)} options={metadata?.assets.map((item) => ({ value: item.id, label: koreanAsset(item.id) })) ?? []} />
              {showPriority ? <FilterSelect label="Review Priority" value={searchParams.get('priority') ?? ''} onChange={(value) => setParam('priority', value)} options={Object.entries(reviewPriorityLabels).map(([value, label]) => ({ value, label }))} /> : null}
              <FilterSelect label="Recovery stage" value={searchParams.get('stage') ?? ''} onChange={(value) => setParam('stage', value)} options={(metadata?.stages ?? []).map((value) => ({ value, label: koreanValue(value) }))} />
              <FilterSelect label="Evidence" value={searchParams.get('evidence') ?? ''} onChange={(value) => setParam('evidence', value)} options={[{ value: 'trusted', label: '기록된 이슈 없음' }, { value: 'review', label: '검토 필요' }]} />
            </section>
          ) : null}

          {filterCount ? (
            <div className="applied-filters" aria-label="Applied filters">
              <span>조건에 맞는 사고 {rows.length}건</span>
              {[...searchParams.entries()].filter(([key, value]) => key !== 'sort' && (key !== 'priority' || showPriority) && value).map(([key, value]) => (
                <button key={key} type="button" onClick={() => setParam(key)}>{filterLabels[key] ?? key}: {key === 'priority' ? reviewPriorityLabels[value as ReviewPriorityStatus] ?? value : key === 'asset' || key === 'zone' ? koreanAsset(value) : koreanValue(value)} <X size={13} /></button>
              ))}
              <button className="clear-filters" type="button" onClick={clearFilters}>Clear all</button>
            </div>
          ) : null}

          <div className="queue-results">
            <div className="queue-layout">
              <section className="queue-surface" aria-labelledby="queue-heading">
                <div className="queue-surface-heading">
                  <h2 id="queue-heading">Recovery cases</h2>
                </div>
                <RecoveryTable showPriority={showPriority} rows={rows} selectedId={selected?.incident_id ?? null} onSelect={setSelectedIncidentId} />
              </section>
              <SelectedCasePanel row={selected} review={data?.simulation?.incidentId === selected?.incident_id ? data?.simulation : null} stale={stale} />
            </div>
          </div>
        </>
      ) : null}
    </AppShell>
  )
}

function FilterSelect({ label, value, onChange, options }: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}) {
  const uniqueOptions = [...new Map(options.map((option) => [option.value, option])).values()]
  return (
    <label className="filter-select">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">전체</option>
        {uniqueOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </label>
  )
}

function RecoveryTable({ rows, selectedId, onSelect, showPriority }: { showPriority: boolean; rows: FollowUpItem[]; selectedId: string | null; onSelect: (id: string) => void }) {
  if (!rows.length) {
    return <div className="queue-empty"><Search size={22} /><strong>조건에 맞는 사고가 없습니다.</strong><p>필터를 하나 이상 해제하면 목록을 다시 볼 수 있습니다.</p></div>
  }
  return (
    <div className="recovery-table-wrap">
      <table className="recovery-table">
        <thead><tr>{showPriority ? <th data-column="priority">Review Priority</th> : null}<th data-column="case">Recovery case</th><th data-column="stage">Stage</th><th data-column="status">Recovery status</th><th data-column="exposure">Exposure</th><th data-column="dependency">Dependency</th><th data-column="evidence">Evidence</th><th data-column="open"><span className="sr-only">Open</span></th></tr></thead>
        <tbody>
          {rows.map((row, index) => {
            const title = caseTitle(row)
            const blocker = blockerLabel(row)
            const deferred = showPriority && row.review_priority?.status === 'ASSESSMENT_DEFERRED'
              && rows[index - 1]?.review_priority?.status !== 'ASSESSMENT_DEFERRED'
            return (
            <Fragment key={row.incident_id}>
            {deferred ? <tr><th colSpan={8} scope="rowgroup">Assessment Deferred</th></tr> : null}
            <tr
              className={selectedId === row.incident_id ? 'selected' : ''}
              tabIndex={0}
              aria-selected={selectedId === row.incident_id}
              onClick={() => onSelect(row.incident_id)}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect(row.incident_id) }
              }}
            >
              {showPriority ? <td data-label="Review Priority">{row.review_priority ? <ReviewPriority assessment={row.review_priority} /> : <small>산정 기록 없음</small>}</td> : null}
              <td data-label="Recovery case">
                <div className="case-cell">
                  <strong>{row.request_number}</strong>
                  {title ? <span>{title}</span> : null}
                  <small title={`${row.asset_id} · ${row.zone_id}`}>{koreanAsset(row.asset_id)} · {koreanAsset(row.zone_id)}</small>
                  {blocker ? <small className="case-blocker">{blocker}</small> : null}
                </div>
              </td>
              <td data-label="Stage"><div className="blocker-cell"><strong>{koreanValue(row.current_stage)}</strong><span><Clock3 size={13} /> {row.hours_in_current_stage == null ? '단계 경과 시간 미확인' : `이 단계에서 ${koreanDuration(row.hours_in_current_stage)} 경과`}</span></div></td>
              <td data-label="Recovery status"><StatusBadge label={koreanValue(row.restore_readiness_status)} tone={readinessTone(row.restore_readiness_status)} /></td>
              <td data-label="Exposure"><div className="exposure-cell"><span><Cpu size={14} /> {knownMetric(row.affected_gpu_count)} GPU</span><span><Zap size={14} /> {knownMetric(row.estimated_capacity_risk_kw, ' kW')}</span>{row.redundancy_state?.includes('LOST') ? <small className="critical-text">이중화 상실</small> : null}</div></td>
              <td data-label="Dependency"><span className="owner-cell">{dependencyLabel(row)}</span></td>
              <td data-label="Evidence"><StatusBadge label={evidenceLabel(row)} tone={evidenceTone(row.impact_confidence_status, row.impact_trust_issue_count)} /></td>
              <td data-label="Open"><Link className="row-link" to={`/recovery-cases/${row.incident_id}`} onClick={(event) => event.stopPropagation()} aria-label={`Open recovery case ${row.request_number}`}><ArrowRight size={17} /></Link></td>
            </tr>
            </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function dependencyLabel(row: FollowUpItem) {
  if (row.dependency_roles.length) return [...new Set(row.dependency_roles.map(koreanValue))].join(', ')
  if (row.vendor_status && row.vendor_status !== 'UNKNOWN') return `공급업체 연계 · ${koreanValue(row.vendor_status)}`
  return '의존 관계 미기록'
}

function relativeTime(date: Date | null) {
  if (!date) return '첫 조회 대기 중'
  const minutes = Math.floor(Math.max(0, Date.now() - date.getTime()) / 60_000)
  return minutes ? `${minutes}분 전에 갱신됨` : '방금 갱신됨'
}

function SelectedCasePanel({ row, review, stale }: { row: FollowUpItem | null; review?: SimulationReview | null; stale: boolean }) {
  if (!row) return <aside className="case-preview empty"><strong>선택된 사고가 없습니다.</strong><p>사고를 선택하면 권장 조치와 근거를 볼 수 있습니다.</p></aside>
  const next = review && !stale ? handoffNextChecks(review)[0] : null
  return (
    <aside className="case-preview" aria-label={`Selected recovery case ${row.request_number}`}>
      <div className="case-preview-header">
        <div><span className="eyebrow">Selected case</span><h2>{row.request_number}</h2></div>
      </div>
      <h3>{caseTitle(row) ?? koreanAsset(row.asset_id)}</h3>
      {row.review_priority ? <div className="primary-action-callout"><span>Review Priority</span><ReviewPriority assessment={row.review_priority} /></div> : null}
      {next ? <div className="primary-action-callout"><span>Next check</span><p>{next.label}</p>{next.owner ? <p>Owner · {koreanValue(next.owner)}</p> : null}</div>
        : !review && !stale && row.recommended_action !== 'No governed recommendation is available' ? <div className="primary-action-callout"><span>Recommended next action</span><OperationalText source={row.recommended_action} /></div> : null}
      <dl className="preview-facts">
        <div><dt>Stage</dt><dd>{koreanValue(row.current_stage)}</dd></div>
        <div><dt>Time in stage</dt><dd>{koreanDuration(row.hours_in_current_stage)}</dd></div>
        <div><dt>Dependency</dt><dd>{dependencyLabel(row)}</dd></div>
        <div><dt>Operational exposure</dt><dd>{knownMetric(row.affected_gpu_count)} GPU · {knownMetric(row.estimated_capacity_risk_kw, ' kW')}</dd></div>
      </dl>
      <div className="preview-statuses">
        <StatusBadge label={koreanValue(row.restore_readiness_status)} tone={readinessTone(row.restore_readiness_status)} />
        <StatusBadge label={evidenceLabel(row)} tone={evidenceTone(row.impact_confidence_status, row.impact_trust_issue_count)} />
      </div>
      <OperationalText className="preview-reason" source={row.restore_readiness_summary ?? row.reason_summary} />
      {review?.alarmSource ? <SelectedCaseAlarm review={review} /> : null}
      <Link className="button primary full-width" to={`/recovery-cases/${row.incident_id}`}>Open recovery case <ArrowRight size={16} /></Link>
    </aside>
  )
}

function SelectedCaseAlarm({ review }: { review: SimulationReview }) {
  const alarmId = review.gates.find((gate) => gate.key === 'alarm')?.evidenceId
  const evidence = review.evidence.find((item) => item.id === alarmId)
  return (
    <section aria-label="Latest UPS alarm">
      <SimulationAlarmSource review={review} />
      {evidence ? <details><summary>{evidence.id}</summary><SimulationEvidenceDetails record={evidence} /></details> : null}
    </section>
  )
}
