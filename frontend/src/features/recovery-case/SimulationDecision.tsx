import type { MouseEvent } from 'react'
import { koreanRecord, koreanValue } from '../../utils/recoveryContent'
import { simulationHeadline, type SimulationEvidence, type SimulationReview } from '../../simulationReview'

const labels = { validation: 'Revalidation', signoff: 'Work-order signoff', operations: 'Operational check', alarm: 'UPS alarm' }

function gateDescription(gate: SimulationReview['gates'][number], review: SimulationReview) {
  if (gate.key === 'validation') {
    if (review.validationSource.status !== 'CURRENT') return '시설 검증 원천에서 최신 결과를 받지 못했습니다.'
    if (gate.state === 'SATISFIED') return '영향받은 랙의 A/B 전원 재검증을 통과했습니다.'
    return gate.state === 'BLOCKED' ? '첫 검증이 실패했습니다. 시설 전기팀의 재검증이 필요합니다.' : '시설 전기팀의 검증 기록을 기다리고 있습니다.'
  }
  if (gate.key === 'signoff') return gate.state === 'SATISFIED' ? '사이트 신뢰성팀이 현재 검증 결과에 서명했습니다.' : '현재 통과 결과에 대한 사이트 신뢰성팀 서명이 필요합니다.'
  if (gate.key === 'alarm') {
    if (review.alarmSource?.status !== 'CURRENT') return '마지막으로 반영된 경보 기록입니다.'
    if (gate.state === 'SATISFIED') return 'UPS A 출력 상실 경보 해소가 기록됐습니다.'
    return gate.evidenceId ? 'UPS A 출력 상실 경보가 활성 상태입니다.' : 'UPS A 경보 해소 기록을 기다리고 있습니다.'
  }
  if (review.alarmSource) return gate.state === 'SATISFIED' ? '수리 후 전원 안정성이 확인됐습니다.' : '운영팀이 수리 후 전원 안정성을 확인해야 합니다.'
  return gate.state === 'SATISFIED' ? '경보 해소와 수리 후 전원 안정성이 확인됐습니다.' : '운영팀이 경보 해소와 전원 안정성을 확인해야 합니다.'
}

export function SimulationDecision({ review, onEvidence, chatSummary = false }: { review: SimulationReview; chatSummary?: boolean; onEvidence?: (record: SimulationEvidence, event: MouseEvent<HTMLButtonElement>) => void }) {
  function cite(id: string) {
    const record = review.evidence.find((item) => item.id === id)
    if (!record) return <span>{id}</span>
    return onEvidence ? <button type="button" className="chat-citation" onClick={(event) => onEvidence(record, event)}>{id}</button>
      : <details><summary>{id}</summary><SimulationEvidenceDetails record={record} /></details>
  }

  const current = review.status !== 'UNKNOWN' && review.validationSource.status === 'CURRENT'
    && (!review.alarmSource || review.alarmSource.status === 'CURRENT')
  const blocker = current && !review.approvalId ? review.gates.find((gate) => gate.state !== 'SATISFIED') : undefined
  const verdict = !current ? '현재 기록만으로는 복구됐는지 확인할 수 없습니다.'
    : review.approvalId ? '기록상 정상 운영 복귀가 승인됐습니다.'
      : '아직 정상 운영으로 복구되지 않았습니다.'
  const reason = blocker?.key === 'validation' && blocker.state === 'BLOCKED'
    ? '첫 A/B 전원 검증에 실패했고, 재검증 통과 결과를 기다리고 있습니다.'
    : blocker?.key === 'signoff' ? 'A/B 전원 재검증은 통과했지만, 사이트 신뢰성팀의 작업지시 서명이 아직 완료되지 않았습니다.'
      : blocker ? gateDescription(blocker, review)
        : current && !review.approvalId ? '최종 복구 승인 기록을 기다리고 있습니다.' : null

  return (
    <section aria-label="Ingested recovery decision">
      {chatSummary ? <>
        <p><strong>{verdict}</strong></p>
        {reason ? <p>{reason} {blocker?.evidenceId ? cite(blocker.evidenceId) : null}</p> : null}
        <p className="runbook-record">Recovery status · {simulationHeadline(review)}</p>
      </> : <p><strong>{simulationHeadline(review)}</strong></p>}
      {review.validationSource.status !== 'CURRENT' ? <p>시설 검증 원천 연결이 중단됐습니다. <strong>Last successful sync</strong> · {review.validationSource.lastSuccessAt}</p> : null}
      <SimulationAlarmSource review={review} />
      <p className="runbook-record">{review.completed ? 'Scenario snapshot' : 'As of'} · {review.asOf}</p>
      {review.sharedRevision ? <p className="runbook-record">Revision · {review.revision}</p> : null}
      {review.approvalId ? <div><strong>Approval</strong> · {cite(review.approvalId)}</div> : null}
      <dl className="recovery-source-facts">
        {review.gates.filter((gate) => !chatSummary || gate !== blocker).map((gate) => (
          <div key={gate.key}><dt>{labels[gate.key]}</dt><dd>
            {gateDescription(gate, review)} {gate.evidenceId ? cite(gate.evidenceId) : null}
          </dd></div>
        ))}
      </dl>
      <div><strong>Runbook</strong> · {cite(review.policyId)}</div>
    </section>
  )
}

const alarmSyncLabels = {
  CURRENT: '최신 상태를 확인했습니다.',
  DISCONNECTED: '원천 연결을 확인하지 못했습니다.',
  STALE: '원천 상태 확인이 중단됐습니다.',
  CATCHING_UP: '수신한 새 버전의 게시를 기다리고 있습니다.',
  CONFLICT: '같은 버전의 내용이 충돌해 검토가 필요합니다.',
}

export function SimulationAlarmSource({ review }: { review: SimulationReview }) {
  const source = review.alarmSource
  if (!source) return null
  return (
    <dl className="recovery-source-facts">
      <div><dt>Alarm source</dt><dd>{alarmSyncLabels[source.status]}</dd></div>
      {source.queueStatus === 'PENDING_OR_UNAVAILABLE' ? <div><dt>Queue processing</dt><dd>접수한 기록의 판단 반영 또는 수신 상태 확인을 기다리고 있습니다.</dd></div> : null}
      {source.queueReceiptSummary ? <>
        <div><dt>Pending receipts</dt><dd>확인 불가 {source.queueReceiptSummary.unconfirmed}건 · 처리 대기 {source.queueReceiptSummary.queued}건 · 격리 {source.queueReceiptSummary.quarantined}건</dd></div>
        {source.queueReceiptSummary.oldestAt ? <div><dt>Oldest receipt</dt><dd>{source.queueReceiptSummary.oldestAt}</dd></div> : null}
      </> : null}
      <div><dt>Last successful sync</dt><dd>{source.lastSuccessAt ?? '미확인'}</dd></div>
      <div><dt>Advertised / published version</dt><dd>{source.advertisedVersion} / {source.publishedVersion}</dd></div>
    </dl>
  )
}

export function SimulationEvidenceDetails({ record }: { record: SimulationEvidence }) {
  const translated = koreanRecord(record.original)
  return (
    <>
      <h3>{koreanRecord(record.title) ?? record.title}</h3>
      <p>Recorded by · {koreanValue(record.actor)}</p>
      <dl className="recovery-source-facts">
        {record.assetId ? <div><dt>Asset</dt><dd>{record.assetId}</dd></div> : null}
        {record.alarmState ? <div><dt>Alarm state</dt><dd>{record.alarmState === 'ACTIVE' ? '출력 상실 경보 활성' : '출력 상실 경보 해소'}</dd></div> : null}
        <div><dt>Occurred at</dt><dd>{record.at}</dd></div>
        {record.receivedAt ? <div><dt>Received at</dt><dd>{record.receivedAt}</dd></div> : null}
        {record.sourceSystem ? <div><dt>Source record</dt><dd>{record.sourceSystem} · {record.sourceRecordId} · v{record.recordVersion}</dd></div> : null}
      </dl>
      {translated ? <p lang="ko">{translated}</p> : null}
      <details open={!translated}><summary>Original text</summary><blockquote className={record.alarmState ? "runbook-excerpt alarm-original" : "runbook-excerpt"}>{record.original}</blockquote></details>
    </>
  )
}
