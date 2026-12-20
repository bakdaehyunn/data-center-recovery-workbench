import { useCallback, type ReactNode } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Database, GitBranch, RefreshCcw, Server, ShieldCheck, Workflow } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { fetchOntologyReviewQueuePage, type OntologyReviewQueueItem } from '../review-inbox'
import { AppShell } from '../../app/AppShell'
import { Disclosure, EmptyState, ErrorState, LoadingState, Metric, PageHeader, Pagination, StatusBadge, type Tone } from '../../components/ui'
import { useAsyncResource } from '../../hooks/useAsyncResource'
import { OperationalText } from '../../components/OperationalText'
import { koreanContent, koreanDateTime, koreanValue } from '../../utils/recoveryContent'
import { fetchPlatformStatus, fetchQualityCheckPage } from './platformStatusRepository'

const QUALITY_PAGE_SIZE = 15

async function fetchLifecyclePreview() {
  const results = await Promise.allSettled([fetchOntologyReviewQueuePage('promotion', 1, 6), fetchOntologyReviewQueuePage('reasoning', 1, 6)])
  const records: OntologyReviewQueueItem[] = []
  let total = 0, unavailable = 0
  results.forEach((result) => {
    if (result.status === 'fulfilled') { records.push(...result.value.records); total += result.value.page_info.totalRecords }
    else unavailable += 1
  })
  return { records, total, unavailable }
}

function statusTone(value: string): Tone {
  const normalized = value.toUpperCase()
  if (['SUCCESS', 'CURRENT', 'COMPLETE', 'COMPLETED', 'OPERATIONAL'].includes(normalized)) return 'success'
  if (['FAILED', 'ERROR', 'DEGRADED'].includes(normalized)) return 'critical'
  if (normalized === 'UNKNOWN') return 'neutral'
  return 'warning'
}

export function PlatformStatusPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedPage = Math.max(1, Number.parseInt(searchParams.get('qualityPage') ?? '1', 10) || 1)
  const platform = useAsyncResource(useCallback(() => fetchPlatformStatus(), []))
  const quality = useAsyncResource(useCallback(() => fetchQualityCheckPage(requestedPage, QUALITY_PAGE_SIZE), [requestedPage]))
  const lifecycle = useAsyncResource(useCallback(() => fetchLifecyclePreview(), []))
  const status = platform.data
  const currentQuality = quality.data?.page_info.page === requestedPage ? quality.data : null
  const qualityPage = currentQuality?.page_info
  const qualityRows = currentQuality?.records ?? []
  const qualityIssues = qualityRows.filter((item) => item.status !== 'PASS' && item.status !== 'PASSED')
  const verdict = status?.platform_verdict ?? 'UNKNOWN'
  const verdictTone = statusTone(verdict)
  const refresh = () => { platform.refresh(); quality.refresh(); lifecycle.refresh() }
  const setQualityPage = (page: number) => {
    const next = new URLSearchParams(searchParams)
    if (page === 1) next.delete('qualityPage'); else next.set('qualityPage', String(page))
    setSearchParams(next)
  }

  return <AppShell>
    <PageHeader eyebrow="Technical operations" title="Platform Status" description="원천 데이터의 최신성, 반영 이력, 추론 상태와 출처 연결 상태를 확인합니다." actions={<div className="freshness-actions"><StatusBadge label={koreanValue(verdict)} tone={verdictTone} /><button className="icon-button" type="button" onClick={refresh} aria-label="Refresh platform status"><RefreshCcw size={17} className={platform.loading ? 'spin' : ''} /></button></div>} />
    {platform.error && !status ? <ErrorState message="플랫폼 상태를 불러오지 못했습니다." retry={refresh} /> : null}
    {platform.error && status ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />새로고침에 실패해 마지막으로 확인한 상태를 표시합니다.</div> : null}
    {platform.loading && !status ? <LoadingState label="플랫폼 상태를 확인하는 중입니다" /> : null}
    {status ? <div className="workspace-stack">
      <section className={`platform-verdict ${verdictTone}`}><div className="verdict-icon">{verdict === 'OPERATIONAL' ? <CheckCircle2 size={24} /> : <AlertTriangle size={24} />}</div><div><span className="eyebrow">Current platform state</span><h2>{verdict === 'OPERATIONAL' ? '최신 상태를 뒷받침하는 기록이 있습니다.' : verdict === 'DEGRADED' ? '일부 데이터의 출처 연결에 확인이 필요합니다.' : '기록된 근거만으로 플랫폼 상태를 확인할 수 없습니다.'}</h2><p>{koreanValue(status.reason_code)} · {koreanDateTime(platform.refreshedAt?.toISOString())} · {status.service_boundary}</p></div></section>
      <section className="case-metrics four"><Metric label="Semantic service" value="연결됨" detail={status.service_boundary} tone="success" icon={<Server size={17} />} /><Metric label="Source freshness" value={koreanValue(status.source_freshness_status)} detail={status.latest_source_import_at ? koreanDateTime(status.latest_source_import_at) : '반영 시각 미기록'} tone={statusTone(status.source_freshness_status)} icon={<Database size={17} />} /><Metric label="Pipeline" value={koreanValue(status.pipeline_status)} detail={status.latest_reasoning_run_id ?? '추론 실행 기록 없음'} tone={statusTone(status.pipeline_status)} icon={<Workflow size={17} />} /><Metric label="Graph validation" value={koreanValue(status.graph_validation_status)} detail="저장된 검증 보고서 기준" tone={statusTone(status.graph_validation_status)} icon={<ShieldCheck size={17} />} /></section>
      <section className="platform-grid"><div className="workspace-section compact"><div className="section-heading"><div><h2>Release and analysis</h2><p>최근 반영 및 추론 기록</p></div></div><div className="coverage-list"><CoverageRow icon={<GitBranch size={16} />} label="Canonical release" value={status.latest_canonical_release_id ?? '미확인'} detail={`${koreanValue(status.promotion_status)}${status.latest_promotion_at ? ` · ${koreanDateTime(status.latest_promotion_at)}` : ''}`} /><CoverageRow icon={<Activity size={16} />} label="Reasoning run" value={status.latest_reasoning_run_id ?? '미확인'} detail={`${koreanValue(status.analysis_status)}${status.latest_analysis_at ? ` · ${koreanDateTime(status.latest_analysis_at)}` : ''}`} /><CoverageRow icon={<ShieldCheck size={16} />} label="Reconciliation" value={koreanValue(status.reconciliation_status)} detail={`${status.incident_with_provenance_count}/${status.incident_count}건 사고 · ${status.asset_with_provenance_count}/${status.asset_count} assets개 출처 연결`} /></div></div><div className="workspace-section compact"><div className="section-heading"><div><h2>Source coverage</h2><p>조회 결과에 기록된 건수</p></div></div><div className="coverage-list"><CoverageRow icon={<Database size={16} />} label="Source systems" value={String(status.source_system_count)} detail={`${status.source_record_count}개 원천 기록`} /><CoverageRow icon={<Activity size={16} />} label="Incidents" value={String(status.incident_count)} detail={`${status.incident_with_provenance_count}개 출처 연결`} /><CoverageRow icon={<Server size={16} />} label="Assets" value={String(status.asset_count)} detail={`${status.asset_with_provenance_count}개 출처 연결`} /></div></div></section>
      <section className="workspace-section"><div className="section-heading"><div><h2>Data-quality findings</h2><p>최근 기록된 데이터 품질 문제를 페이지별로 표시합니다.</p></div>{currentQuality ? <StatusBadge label={`${currentQuality.page_info.totalRecords}건`} tone={qualityIssues.length ? 'warning' : 'success'} /> : null}</div>{quality.error && !currentQuality ? <ErrorState message="데이터 품질 기록을 불러오지 못했습니다." retry={quality.refresh} /> : null}{quality.error && currentQuality ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />새로고침에 실패해 마지막 품질 조회 결과를 표시합니다.</div> : null}{quality.loading && !currentQuality ? <LoadingState label="품질 기록을 불러오는 중입니다" /> : null}{currentQuality ? qualityRows.length ? <><div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Operational area</th><th>Status</th><th>Severity</th><th>Finding</th><th>Observed</th></tr></thead><tbody>{qualityRows.map((item) => { const passed = item.status === 'PASS' || item.status === 'PASSED'; const critical = item.severity.toUpperCase() === 'CRITICAL'; return <tr key={item.check_result_id}><td>{koreanValue(item.check_name)}</td><td><StatusBadge label={koreanValue(item.status)} tone={passed ? 'success' : critical ? 'critical' : 'warning'} /></td><td>{koreanValue(item.severity)}</td><td><OperationalText source={item.message} /></td><td>{koreanDateTime(item.created_at)}</td></tr> })}</tbody></table></div>{qualityPage ? <Pagination page={qualityPage.page} pageCount={qualityPage.pageCount} total={qualityPage.totalRecords} pageSize={qualityPage.pageSize} onChange={setQualityPage} label="Data-quality finding pages" /> : null}</> : <EmptyState title="No quality findings returned" description="조회된 원천 품질 기록이 없습니다." /> : null}</section>
      <Disclosure title="Graph lifecycle details" summary={`${lifecycle.data?.total ?? '미확인'}건 · 읽기 전용`}>{lifecycle.error && !lifecycle.data ? <ErrorState message="그래프 검토 기록을 불러오지 못했습니다." retry={lifecycle.refresh} /> : null}{lifecycle.data?.unavailable ? <div className="inline-notice warning" role="status"><AlertTriangle size={16} />일부 검토 목록을 불러오지 못했습니다. 조회된 기록을 표시합니다.</div> : null}{lifecycle.data?.records.length ? <><p className="disclosure-context">데이터 반영과 추론 검토 기록을 각각 최대 6건까지 표시합니다. 여기서 기록을 수정할 수 없습니다.</p><div className="technical-list">{lifecycle.data.records.map((row) => <div key={`${row.queue_kind}-${row.target_uri}-${row.release_id}`}><strong>{koreanContent(row.target_label) ?? row.target_label}</strong><OperationalText source={row.evidence_summary} /><code>{row.graph_uri}</code></div>)}</div><div className="disclosure-footer"><Link className="button secondary" to="/reviews?type=promotion">Open lifecycle queues</Link></div></> : lifecycle.data ? <p className="technical-empty">표시할 그래프 검토 항목이 없습니다.</p> : <LoadingState label="그래프 검토 기록을 불러오는 중입니다" />}</Disclosure>
    </div> : null}
  </AppShell>
}

function CoverageRow({ icon, label, value, detail }: { icon: ReactNode; label: string; value: string; detail: string }) { return <div><div className="coverage-icon">{icon}</div><div><span>{label}</span><small>{detail}</small></div><strong>{value}</strong></div> }
