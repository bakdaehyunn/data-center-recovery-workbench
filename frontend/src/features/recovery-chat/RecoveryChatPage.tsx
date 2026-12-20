import { ArrowUp, Download } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../../app/AppShell'
import { LoadingState } from '../../components/ui'
import { EvidenceText } from './EvidenceText'
import { koreanValue } from '../recovery-case'
import {
  answerRunbookQuestion,
  buildCodexRunbookPrompt,
  buildRunbookGuidance,
  runbookDemoIncidentId,
  useRecoveryCase,
} from '../recovery-case'
import { IncidentSourcePanel, RecoverySourcePanel, type RecoverySource } from './RecoverySourcePanel'
import { UrgentQueueAnswer } from './UrgentQueueAnswer'
import { IncidentRecoveryAnswer, type CaseSnapshot } from './IncidentRecoveryAnswer'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'

const urgentQuestion = '지금 우선 확인할 사고는 뭐야?'
const upsExampleQuestion = 'UPS A 고장으로 GPU 랙이 단일 전원으로 운영 중이야. INC-001 복구가 어디서 막혔어?'
type Turn = { question: string; kind: 'queue' | 'example' | 'unscoped' }
  | { question: string; kind: 'incident' | 'recovery' | 'elapsed' | 'delay' | 'readiness'; incidentId: string }

function buildTurn(question: string, previous?: Turn): Turn {
  // Accept the separators people often use when typing an incident number.
  const reference = question.match(/(?:\binc|ㅏ\s*nc)[\s_-]+([a-z0-9]+(?:[-_][a-z0-9]+)*)/i)
  const incidentId = reference ? `INC-${reference[1].replaceAll('_', '-').toUpperCase()}` : null
  if (incidentId === runbookDemoIncidentId) return { question, kind: 'example' }
  const asksAboutElapsedTime = /얼마나|몇\s*(시간|분|일)|경과\s*시간|how long|elapsed/i.test(question)
    && !/보통|평균|예상|걸릴|usually|typically|estimate/i.test(question)
  const activeIncident = incidentId ?? (previous && 'incidentId' in previous ? previous.incidentId : null)
  const asksAboutReadiness = /복구\s*(?:해도|해도\s*될|해도\s*괜찮|가능|승인)|재가동\s*(?:해도|가능)|정상\s*운영(?:으로)?\s*(?:복귀|돌아|돌려)|서명\s*(?:됐|상태|완료)|재검증\s*(?:결과|통과)|(?:can|should)\s+(?:we|i)\s+(?:recover|restore|restart)|ready\s+(?:to|for)\s+(?:restore|recovery)|sign.?off status|revalidation result/i.test(question)
  if (asksAboutReadiness && activeIncident) return { question, kind: 'readiness', incidentId: activeIncident }
  const asksAboutDelay = /지연|늦었|늦어|delay|overdue/i.test(question) && /왜|원인|이유|기준|why|cause|reason|threshold/i.test(question)
  if (asksAboutDelay && activeIncident) return { question, kind: 'delay', incidentId: activeIncident }
  if (asksAboutElapsedTime && activeIncident) return { question, kind: 'elapsed', incidentId: activeIncident }
  const asksAboutRecovery = /막히|막혔|막힌|막혀|누가|담당|해야|다음|조치|검증|근거|where.*(?:stuck|blocked)|blocker|who|owner|next|action|evidence/i.test(question)
  if (asksAboutRecovery && incidentId) return { question, kind: 'recovery', incidentId }
  if (incidentId) return { question, kind: 'incident', incidentId }
  if (asksAboutRecovery && activeIncident) return { question, kind: 'recovery', incidentId: activeIncident }
  if (/(시급|긴급|우선\s*확인|우선순위|급한|urgent|priorit|critical)/i.test(question)
    && (previous?.kind !== 'example' || /(케이스|사고들|목록|대기열|\bcases\b|\bincidents\b|\bqueue\b)/i.test(question))) return { question, kind: 'queue' }
  return { question, kind: previous?.kind === 'example' ? 'example' : 'unscoped' }
}

export function RecoveryChatPage() {
  const [turns, setTurns] = useState<(Turn & { interactionId: string })[]>([])
  const [draft, setDraft] = useState('')
  const [source, setSource] = useState<(RecoverySource & { automatic?: { snapshot?: CaseSnapshot } }) | null>(null)
  const [focusSource, setFocusSource] = useState(false)
  const sourceTrigger = useRef<HTMLElement | null>(null)
  const questionInput = useRef<HTMLInputElement>(null)
  const latestTurn = useRef<HTMLElement | null>(null)
  const latest = turns.at(-1)

  useEffect(() => {
    latestTurn.current?.scrollIntoView({ block: 'nearest' })
  }, [turns])

  useLayoutEffect(() => {
    if (!source) sourceTrigger.current?.focus({ preventScroll: true })
  }, [source])

  const openSource = (event: MouseEvent<HTMLButtonElement>, target: RecoverySource) => {
    sourceTrigger.current = event.currentTarget
    setFocusSource(true)
    setSource({ ...target, interactionId: crypto.randomUUID() })
  }

  const onCaseSnapshot = useCallback((interactionId: string, snapshot: CaseSnapshot) => {
    setSource((current) => current?.kind === 'case' && current.automatic && current.interactionId === interactionId
      ? { ...current, automatic: { snapshot } }
      : current)
  }, [])

  const ask = (question: string) => {
    const turn = { ...buildTurn(question, latest), interactionId: crypto.randomUUID() }
    setTurns((previous) => [...previous, turn])
    const caseToOpen = 'incidentId' in turn && turn.kind !== 'incident' ? turn.incidentId : turn.kind === 'example' ? runbookDemoIncidentId : null
    if (caseToOpen && window.matchMedia('(min-width: 1001px)').matches) {
      sourceTrigger.current = questionInput.current
      setFocusSource(false)
      setSource({
        kind: 'case', incidentId: caseToOpen, tab: 'overview', interactionId: turn.interactionId,
        automatic: 'incidentId' in turn ? {} : undefined,
      })
    }
  }

  return (
    <AppShell>
      <div className={`recovery-chat-layout${source ? ' has-source' : ''}`}>
        <section className="recovery-chat" aria-labelledby="recovery-chat-title">
          <header className="recovery-chat-header">
            <h1 id="recovery-chat-title">Recovery Chat</h1>
          </header>

          {!turns.length ? (
            <div className="recovery-chat-starters">
              <h2>What do you need to check?</h2>
              <button type="button" className="button secondary" onClick={() => ask(urgentQuestion)}>{urgentQuestion}</button>
              <button type="button" className="button secondary" onClick={() => ask(upsExampleQuestion)}>Example · UPS A 장애로 GPU 랙이 B측 전원으로만 가동</button>
              <Link className="button secondary" to="/recovery-replay">Replay UPS failure recovery</Link>
            </div>
          ) : null}
          <div className="runbook-thread" role="log" aria-label="Recovery conversation">
            {turns.map((turn, index) => {
              const { question, kind } = turn
              return (
                <article key={turn.interactionId} ref={index === turns.length - 1 ? latestTurn : undefined}>
                  <div className="chat-speaker chat-speaker-user">You</div>
                  <p className="runbook-question">{question}</p>
                  <div className="chat-speaker">Recovery Chat</div>
                  <div className="runbook-answer">
                    {kind === 'queue' || kind === 'incident' ? <UrgentQueueAnswer interactionId={turn.interactionId} incidentId={turn.kind === 'incident' ? turn.incidentId : undefined} onOpen={(button, id, revision) => {
                      sourceTrigger.current = button
                      setFocusSource(true)
                      setSource({ kind: 'case', incidentId: id, tab: 'overview', interactionId: crypto.randomUUID(), revision })
                    }} /> : null}
                    {'incidentId' in turn && turn.kind !== 'incident' ? <IncidentRecoveryAnswer interactionId={turn.interactionId} incidentId={turn.incidentId} topic={turn.kind} onOpen={openSource} onCaseSnapshot={onCaseSnapshot} /> : null}
                    {kind === 'unscoped' ? <p>우선 확인할 사고를 물어보거나 <button className="chat-citation" type="button" onClick={() => ask(upsExampleQuestion)}>UPS 장애 예시</button>를 열어 보세요.</p> : null}
                    {kind === 'example' ? <RunbookExampleAnswer question={question} interactionId={turn.interactionId} openSource={openSource} /> : null}
                  </div>
                </article>
              )
            })}
          </div>
          <form className="runbook-form" onSubmit={(event) => {
            event.preventDefault()
            const question = draft.trim()
            if (!question) return
            ask(question)
            setDraft('')
          }}>
            <input ref={questionInput} aria-label="Ask about recovery" placeholder="복구 상태나 다음 확인을 물어보세요" maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
            <button className="button primary" type="submit" disabled={!draft.trim()}><ArrowUp size={16} aria-hidden="true" /> Send</button>
          </form>
        </section>
        {source?.kind === 'runbook' || source?.kind === 'simulation-evidence' ? (
          <RecoverySourcePanel source={source} detail={null} semantic={null} guidance={null} focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : source?.kind === 'case' && source.automatic ? (
          <RecoverySourcePanel source={source} detail={source.automatic.snapshot?.detail ?? null}
            simulation={source.automatic.snapshot?.simulation} semantic={source.automatic.snapshot?.semantic ?? null}
            guidance={null} notice={source.automatic.snapshot ? undefined : '사고를 불러오는 중입니다…'}
            focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : source ? (
          <IncidentSourcePanel key={source.interactionId} source={source} focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : null}
      </div>
    </AppShell>
  )
}

function RunbookExampleAnswer({ question, interactionId, openSource }: {
  question: string
  interactionId: string
  openSource: (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void
}) {
  const incidentId = runbookDemoIncidentId
  const { detail, semantic, loading, failure, resourceFailures, refresh } = useRecoveryCase(incidentId, 'evidence', interactionId)
  if (loading) return <LoadingState label="Loading incident evidence" />
  const requestFailure = failure ?? resourceFailures.evidence
  if (requestFailure || !detail || !semantic?.incidentEvidence?.found) {
    return <RecoveryRequestFailure message="사고 근거를 조회할 수 없습니다." failure={requestFailure} interactionId={interactionId} retry={refresh} />
  }
  const guidance = buildRunbookGuidance(detail)
  if (guidance.state !== 'available') return <p role="status">연결된 런북을 확인할 수 없습니다.</p>
  const answer = answerRunbookQuestion(guidance, question)
  return (
    <>
      <a className="button secondary" download="recovery-runbook-prompt.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(buildCodexRunbookPrompt(guidance, question))}`}>
        <Download size={15} aria-hidden="true" /> Export Codex prompt
      </a>
      {answer?.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      {answer?.citeReadiness ? (
        <button className="chat-citation" type="button" onClick={(event) => openSource(event, { kind: 'case', incidentId, tab: 'overview' })}>{incidentId} · Readiness finding</button>
      ) : null}
      {answer?.checks.length ? (
        <ol className="runbook-checks">
          {answer.checks.map((check) => (
            <li key={`${check.citation.sectionId}-${check.recordId}`}>
              <strong>{koreanValue(check.role)}</strong>
              {check.assignee && check.assignee !== check.role ? <span> · {check.assignee}</span> : null}
              <EvidenceText source={check.instruction} />
              <div className="chat-citation-list">
                <button className="chat-citation" type="button" onClick={(event) => openSource(event, { kind: check.recordKind, incidentId, id: check.recordId })}>{check.recordId}</button>
                <button className="chat-citation" type="button" onClick={(event) => openSource(event, { kind: 'runbook', ...check.citation })}>{check.citation.documentId} v{check.citation.version} §{check.citation.sectionId}</button>
              </div>
              <p className="runbook-record">{koreanValue(check.observedStatus)}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </>
  )
}
