import { ArrowLeft, Pause, Play, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../app/AppShell'
import { ErrorState, LoadingState, StatusBadge } from '../../components/ui'
import { EvidenceText } from './EvidenceText'
import { koreanContent, koreanValue } from '../recovery-case'
import { SEMANTIC_API_BASE_URL } from '../../semanticRuntimeConfig'

type Evidence = { id: string; kind: string; title: string; actor: string; at: string; original: string }
type Gate = { key: 'validation' | 'signoff' | 'operations'; state: 'BLOCKED' | 'MISSING' | 'SATISFIED'; owner: string; evidenceId: string | null; openConditions: string[] }
type Step = { id: number; title: string; question: string; asOf: string; focusEvidenceId: string; status: 'BLOCKED' | 'NEEDS_REVIEW' | 'READY_FOR_REVIEW'; approvalId: string | null; gates: Gate[]; evidence: Evidence[] }
type Replay = { incidentId: string; title: string; mode: string; policyId: string; steps: Step[] }

const gateLabels = { validation: 'Revalidation', signoff: 'Work-order signoff', operations: 'Operational blockers' }
const evidenceLabels: Record<string, string> = { INCIDENT: 'Incident record', VALIDATION: 'Validation record', SIGNOFF: 'Work-order record', TELEMETRY: 'Operational check', POLICY: 'Runbook', APPROVAL: 'Approval record' }
const gateStates = { BLOCKED: '차단', MISSING: '확인 필요', SATISFIED: '충족' }
const reviewStates = { BLOCKED: '복구 차단', NEEDS_REVIEW: '확인 필요', READY_FOR_REVIEW: '복구 검토 가능' }
const operationsLabels: Record<string, string> = {
  'UPS A alarm clearance pending': 'UPS A 경보 해소 확인 대기',
  'Post-repair observation pending': '수리 후 A/B 전원 안정성 확인 대기',
}
const replayTime = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
})

function explainReview(step: Step) {
  if (step.approvalId) return '재검증·서명·운영 확인을 근거로 정상 운영 복귀 승인 기록이 확인됩니다.'
  if (step.status === 'READY_FOR_REVIEW') return '필수 조건을 충족해 복구를 검토할 수 있습니다. 최종 복구 승인 기록은 아직 없습니다.'
  const validation = step.gates.find(({ key }) => key === 'validation')
  const signoff = step.gates.find(({ key }) => key === 'signoff')
  return [
    validation?.state === 'SATISFIED' ? '재검증을 통과했습니다.' : 'UPS 수리는 완료됐고, 시설 전기팀이 영향받은 랙의 A/B 전원 입력을 재검증해야 합니다.',
    signoff?.state === 'SATISFIED' ? '사이트 신뢰성팀의 해당 검증 결과에 대한 서명이 완료됐습니다.' : '사이트 신뢰성팀의 작업지시 서명이 남아 있습니다.',
    step.gates.some(({ state }) => state === 'BLOCKED') ? '아래 차단 요인을 해소해야 복구를 검토할 수 있습니다.' : '남은 조건을 확인해야 합니다.',
  ].join(' ')
}

export function RecoveryReplayPage() {
  const [params] = useSearchParams()
  const incidentId = params.get('incident')
  if (incidentId === 'INC-001') return <ReplayCase incidentId={incidentId} />

  return (
    <AppShell>
      <header className="replay-page-header">
        <h1>Recovery Replay</h1>
        <p>재생할 합성 사례를 선택하세요. 현재 사고 기록은 Recovery Queue에서 확인할 수 있습니다.</p>
      </header>
      <section className="workspace-section" aria-label="Available case studies">
        <Link className="button secondary" to="/recovery-replay?incident=INC-001">INC-001 · UPS A 출력 상실</Link>
      </section>
    </AppShell>
  )
}

function ReplayCase({ incidentId }: { incidentId: string }) {
  const [replay, setReplay] = useState<Replay | null>(null)
  const [error, setError] = useState(false)
  const [request, setRequest] = useState(0)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [selection, setSelection] = useState<string | null>(null)
  const [showEvidence, setShowEvidence] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(`${SEMANTIC_API_BASE_URL}/semantic/replay/${encodeURIComponent(incidentId)}`, { signal: controller.signal })
        if (!response.ok) throw new Error('Replay request failed')
        const payload: Replay = await response.json()
        if (payload.mode !== 'synthetic-replay' || !Array.isArray(payload.steps) || !payload.steps.length) throw new Error('Invalid replay')
        if (!controller.signal.aborted) setReplay(payload)
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    })()
    return () => controller.abort()
  }, [incidentId, request])

  const step = replay?.steps[index]
  const stepCount = replay?.steps.length ?? 0
  const evidence = step?.evidence.find(({ id }) => id === (selection ?? step.focusEvidenceId))

  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => {
      const next = index + 1
      setIndex(next)
      setSelection(null)
      setShowEvidence(true)
      if (next >= stepCount - 1) setPlaying(false)
    }, 2200)
    return () => window.clearTimeout(timer)
  }, [playing, index, stepCount])

  const selectStep = (next: number) => {
    setPlaying(false)
    setIndex(next)
    setSelection(null)
    setShowEvidence(true)
  }

  const openEvidence = (id: string) => {
    setPlaying(false)
    setSelection(id)
    setShowEvidence(true)
  }

  return (
    <AppShell>
      <header className="replay-page-header">
        <Link className="chat-citation" to="/recovery-replay"><ArrowLeft size={15} aria-hidden="true" /> Case studies</Link>
        <h1>Recovery Replay</h1>
        <StatusBadge label="Synthetic replay" tone="neutral" />
        {replay ? <h2>{replay.title}</h2> : null}
        <p>{replay ? `${replay.incidentId} · GPU Hall A 전원 장애의 수리, 검증, 정상 운영 복귀 승인 과정을 재생합니다.` : '복구 판단과 단계별 근거를 비교합니다.'}</p>
      </header>
      {error ? <ErrorState message="복구 시나리오를 불러올 수 없습니다." retry={() => { setError(false); setRequest((value) => value + 1) }} /> : null}
      {!error && !step ? <LoadingState label="Loading replay records" /> : null}
      {step && replay ? (
        <>
          <div className="replay-controls" aria-label="Replay controls">
            <button className="button primary" type="button" onClick={() => {
              if (playing) { setPlaying(false); return }
              if (index === stepCount - 1) selectStep(0)
              setPlaying(true)
            }}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? 'Pause' : 'Play full scenario'}</button>
            <button className="button secondary" type="button" onClick={() => selectStep(0)}><RotateCcw size={15} /> Reset</button>
            <span>{index + 1} / {stepCount}</span>
          </div>
          <ol className="replay-steps" aria-label="Replay stages">
            {replay.steps.map((item, position) => (
              <li key={item.id}><button type="button" className="button secondary" aria-current={position === index ? 'step' : undefined} onClick={() => selectStep(position)}>{item.id}. {koreanContent(item.title) ?? '재생 단계'}</button></li>
            ))}
          </ol>
          <div className={`recovery-chat-layout${showEvidence && evidence ? ' replay-has-evidence' : ''}`}>
            <section className="workspace-section replay-answer" aria-label="Recovery answer" aria-live="polite">
              <p className="runbook-question">{koreanContent(step.question) ?? '이 단계의 복구 상태를 확인합니다.'}</p>
              <p className="runbook-record">As of · <time dateTime={step.asOf}>{replayTime.format(new Date(step.asOf))}</time></p>
              <div className="replay-verdict">
                <h2>{step.approvalId ? '최종 복구 승인 기록 확인' : reviewStates[step.status]}</h2>
                <p>{explainReview(step)}</p>
                {step.approvalId ? <button className="chat-citation" type="button" onClick={() => step.approvalId && openEvidence(step.approvalId)}>{step.approvalId} · Approval evidence</button> : null}
              </div>
              <dl className="recovery-source-facts">
                {step.gates.map((gate) => (
                  <div key={gate.key}>
                    <dt>{gateLabels[gate.key]}</dt>
                    <dd>
                      <StatusBadge label={gateStates[gate.state]} tone={gate.state === 'BLOCKED' ? 'critical' : gate.state === 'SATISFIED' ? 'success' : 'warning'} />
                      <span> · {koreanValue(gate.owner)}</span>
                      {gate.openConditions.length ? <p>{gate.openConditions.map((condition) => operationsLabels[condition] ?? condition).join(' · ')}</p> : null}
                      {gate.evidenceId ? <button className="chat-citation" type="button" onClick={() => gate.evidenceId && openEvidence(gate.evidenceId)}>{gate.evidenceId} · Evidence</button> : <p>연결된 근거 기록 없음</p>}
                    </dd>
                  </div>
                ))}
              </dl>
              <button className="chat-citation" type="button" onClick={() => openEvidence(replay.policyId)}>Review policy · {replay.policyId}</button>
              <details>
                <summary>Records at this stage ({step.evidence.length})</summary>
                <div className="chat-citation-list">{step.evidence.map((item) => <button key={item.id} className="chat-citation" type="button" onClick={() => openEvidence(item.id)}>{item.id}</button>)}</div>
              </details>
            </section>
            {showEvidence && evidence ? (
              <aside className="replay-evidence" aria-label="Evidence panel">
                <header className="recovery-source-header"><h2>Evidence</h2><button className="icon-button quiet" type="button" aria-label="Close evidence" onClick={() => setShowEvidence(false)}><X size={18} /></button></header>
                <div className="recovery-source-content">
                  <p className="source-identifier">{evidence.id}</p>
                  <p>{evidenceLabels[evidence.kind]} · <time dateTime={evidence.at}>{replayTime.format(new Date(evidence.at))}</time></p>
                  <h3>{koreanContent(evidence.title) ?? evidence.title}</h3>
                  <EvidenceText source={evidence.original} />
                  <p>Recorded by · {koreanValue(evidence.actor)}</p>
                </div>
              </aside>
            ) : null}
          </div>
        </>
      ) : null}
    </AppShell>
  )
}
