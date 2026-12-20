import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { koreanAsset, koreanContent, koreanValue } from '../../utils/recoveryContent'
import type { RequestDetail } from './recoveryCaseModel'
import { SimulationEvidenceDetails } from './SimulationDecision'
import { handoffNextChecks, handoffPath, loadSimulationReview, simulationHeadline, type SimulationEvidence, type SimulationReview } from '../../simulationReview'

type Props = {
  detail: RequestDetail
  review: SimulationReview
  historical: boolean
  onEvidence: (record: SimulationEvidence, event: MouseEvent<HTMLButtonElement>) => void
  onRefresh: () => void
}

function handoffContent(detail: RequestDetail, review: SimulationReview) {
  const row = detail.request
  const records = new Map(review.evidence.map((record) => [record.id, record]))
  const incidentRecord = records.get(review.incidentId)
  const title = koreanContent(incidentRecord?.title ?? '') || row.request_number
  const impact = [
    koreanAsset(row.asset_id),
    koreanAsset(row.zone_id),
    row.redundancy_state ? koreanValue(row.redundancy_state) : null,
    row.affected_gpu_count == null ? null : `영향받은 GPU ${row.affected_gpu_count}개`,
    row.estimated_capacity_risk_kw == null ? null : `위험 추정 용량 ${row.estimated_capacity_risk_kw} kW`,
  ].filter(Boolean).join(' · ')
  const verified = review.gates.flatMap((gate) => {
    const record = gate.evidenceId ? records.get(gate.evidenceId) : undefined
    return gate.state === 'SATISFIED' && record ? [record] : []
  })
  const alarm = review.alarmSource
  const sourceStatus = [
    `시설 검증 · ${koreanValue(review.validationSource.status)} · ${review.validationSource.lastSuccessAt || '미기록'}`,
    alarm ? `UPS 경보 · ${koreanValue(alarm.status)} · ${alarm.lastSuccessAt ?? '미기록'}` : null,
  ].filter(Boolean)
  return { records, title, impact, incidentRecord, verified, sourceStatus, next: handoffNextChecks(review) }
}

export function ShiftHandoff({ detail, review, historical, onEvidence, onRefresh }: Props) {
  const [copying, setCopying] = useState(false)
  const [notice, setNotice] = useState('')
  const [checkedReview, setCheckedReview] = useState<SimulationReview>()
  const shown = checkedReview?.revision === review.revision ? checkedReview : review
  const { records, title, impact, incidentRecord, verified, sourceStatus, next } = handoffContent(detail, shown)

  function citation(id: string) {
    const record = records.get(id)
    if (!record) return <span>{id}</span>
    return <button type="button" className="chat-citation" onClick={(event) => onEvidence(record, event)}>{id}</button>
  }

  async function copyHandoff() {
    setCopying(true)
    setNotice('')
    try {
      let snapshot = shown
      if (!historical) {
        try {
          const latest = await loadSimulationReview(new Set([shown.revision]))
          if (!latest) throw new Error('missing snapshot')
          snapshot = latest
          setCheckedReview(latest)
        } catch {
          setNotice('최신 판단이 바뀌었거나 원천을 확인할 수 없습니다. 화면을 갱신했습니다. 확인 후 다시 복사하세요.')
          onRefresh()
          return
        }
      }
      const data = handoffContent(detail, snapshot)
      const link = new URL(handoffPath(snapshot), window.location.origin).href
      await navigator.clipboard.writeText([
        `교대 인수인계 | ${snapshot.incidentId} | ${data.title}`,
        `판단 시각 ${snapshot.asOf} · 리비전 ${snapshot.revision}`,
        `${historical ? '조회한 시점의 기록' : '복사 시 확인한 판단'} · ${simulationHeadline(snapshot)}`,
        `영향 · ${data.impact || '미기록'}`,
        ...data.sourceStatus,
        ...data.verified.map((record) => `확인 · ${koreanContent(record.title) ?? record.title} (${record.id})`),
        ...data.next.map((item) => `다음 확인 · ${item.label} 담당 ${item.owner ? koreanValue(item.owner) : '미기록'}${item.evidenceId ? ` (${item.evidenceId})` : ''}`),
        snapshot.approvalId ? `승인 · ${snapshot.approvalId}` : null,
        `런북 · ${snapshot.policyId}`,
        link,
      ].filter(Boolean).join('\n'))
      setNotice('인수인계 요약을 복사했습니다.')
    } catch {
      setNotice('클립보드에 복사하지 못했습니다.')
    } finally {
      setCopying(false)
    }
  }

  return (
    <section id="shift-handoff" className="workspace-section handoff" aria-labelledby="handoff-heading">
      <div className="section-heading">
        <div><h2 id="handoff-heading">Shift Handoff</h2><p>{shown.incidentId} · {title}</p></div>
        <button type="button" className="button secondary" onClick={() => void copyHandoff()} disabled={copying}>Copy handoff</button>
      </div>
      {notice ? <p role="status">{notice}</p> : null}
      {historical ? <p>링크에 지정된 시점의 근거입니다. <Link to={`/recovery-cases/${encodeURIComponent(shown.incidentId)}#shift-handoff`}>Open latest handoff</Link></p> : null}
      <dl className="handoff-facts">
        <div><dt>Recovery status</dt><dd><strong>{simulationHeadline(shown)}</strong> {shown.approvalId ? citation(shown.approvalId) : null}</dd></div>
        <div><dt>Impact</dt><dd>{impact || '미기록'} {incidentRecord ? citation(incidentRecord.id) : null}</dd></div>
        <div><dt>Next check</dt><dd>{next.length ? <ol>{next.map((item) => <li key={item.label}>{item.label} <span>· Owner · {item.owner ? koreanValue(item.owner) : '미기록'}</span> {item.evidenceId ? citation(item.evidenceId) : null}</li>)}</ol> : '현재 승인 기록에 남은 복구 확인 항목이 없습니다.'}</dd></div>
        <div><dt>Last verified</dt><dd>{verified.length ? <ul>{verified.map((record) => <li key={record.id}>{koreanContent(record.title) ?? record.title} {citation(record.id)}</li>)}</ul> : '충족된 복구 확인 기록이 없습니다.'}</dd></div>
        <div><dt>As of</dt><dd>{shown.asOf} <span className="runbook-record">· Revision · {shown.revision}</span></dd></div>
        <div><dt>Source status</dt><dd>{sourceStatus.map((line) => <div key={line}>{line}</div>)}</dd></div>
        <div><dt>Runbook</dt><dd>{citation(shown.policyId)}</dd></div>
      </dl>
    </section>
  )
}

export function HandoffEvidencePanel({ record, onClose }: { record: SimulationEvidence; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => heading.current?.focus(), [record])
  return (
    <aside className="recovery-source-panel" aria-labelledby="handoff-evidence-title" onKeyDown={(event) => {
      if (event.key === 'Escape') onClose()
    }}>
      <header className="recovery-source-header">
        <h2 id="handoff-evidence-title" ref={heading} tabIndex={-1}>Evidence</h2>
        <button type="button" className="icon-button quiet" aria-label="Close evidence" onClick={onClose}><X size={19} /></button>
      </header>
      <div className="recovery-source-content"><p>{record.id}</p><SimulationEvidenceDetails record={record} /></div>
    </aside>
  )
}
