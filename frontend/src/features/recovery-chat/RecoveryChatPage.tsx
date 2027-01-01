import { ArrowUp, Download } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../app/AppShell'
import { LoadingState } from '../../components/ui'
import { EvidenceText } from './EvidenceText'
import { koreanHours, koreanValue } from '../recovery-case'
import {
  answerRunbookQuestion,
  buildCodexRunbookPrompt,
  buildRunbookGuidance,
  runbookDemoIncidentId,
  useRecoveryCase,
} from '../recovery-case'
import { IncidentSourcePanel, RecoverySourcePanel, type RecoverySource } from './RecoverySourcePanel'
import { ReviewPriority } from '../recovery-queue'
import { UrgentQueueAnswer } from './UrgentQueueAnswer'
import { IncidentRecoveryAnswer, type CaseSnapshot } from './IncidentRecoveryAnswer'
import { buildTurn, type Turn } from './recoveryChatIntent'
import { askCodexRecovery, codexChatEnabled, codexClarification, codexDecisionLabel, codexReadiness, type CodexReply, type CodexAnswerRow } from './codexRecoveryChat'
import { RecoveryRequestFailure } from './RecoveryRequestFailure'

const urgentQuestion = '지금 우선 확인할 사고는 뭐야?'
const upsExampleQuestion = 'INC-001 이거 복구된 거야, 아직 안 된 거야?'
type ChatTurn = (Turn | { question: string; kind: 'codex'; reply?: CodexReply }) & { interactionId: string }

export function RecoveryChatPage() {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [source, setSource] = useState<(RecoverySource & { automatic?: { snapshot?: CaseSnapshot } }) | null>(null)
  const [focusSource, setFocusSource] = useState(false)
  const sourceTrigger = useRef<HTMLElement | null>(null)
  const request = useRef<AbortController | null>(null)
  const lastCodex = useRef<{ incidentId: string; revision?: string } | null>(null)
  const [askingCodex, setAskingCodex] = useState(false)
  useEffect(() => () => request.current?.abort(), [])
  const questionInput = useRef<HTMLInputElement>(null)
  const latestTurn = useRef<HTMLElement | null>(null)
  const [params] = useSearchParams()
  const selectedIncident = params.get('incident') ?? undefined
  const selectedRevision = params.get('revision') ?? undefined
  const selectedSnapshot = params.get('snapshot') ?? undefined
  const [activeIncident, setActiveIncident] = useState<string>()
  const activeCase = activeIncident ?? selectedIncident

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

  const ask = (question: string, example = false) => {
    if (request.current) return
    if (codexChatEnabled && !example) {
      const controller = new AbortController()
      request.current = controller
      setAskingCodex(true)
      const interactionId = crypto.randomUUID()
      const prior = lastCodex.current
      setTurns((previous) => [...previous, { kind: 'codex', question, interactionId }])
      void askCodexRecovery({
        question,
        incidentId: activeCase,
        revision: activeCase === selectedIncident ? selectedRevision : undefined,
        snapshotId: activeCase === selectedIncident ? selectedSnapshot : undefined,
        priorRevision: prior?.incidentId === activeCase ? prior?.revision : undefined,
        history: turns.slice(-6).map((turn) => turn.question),
      }, controller.signal).catch((): CodexReply => ({ status: 'unavailable' })).then((reply) => {
        if (controller.signal.aborted) return
        if (reply.status === 'review') setActiveIncident(reply.incidentId)
        if (reply.status === 'answered') {
          setActiveIncident(reply.incidentId)
          lastCodex.current = { incidentId: reply.incidentId, revision: reply.facts.revision }
        }
        setTurns((previous) => previous.map((turn) => turn.interactionId === interactionId ? { kind: 'codex', question, interactionId, reply } : turn))
      }).finally(() => {
        if (request.current === controller) request.current = null
        if (!controller.signal.aborted) setAskingCodex(false)
      })
      return
    }
    const intent: Turn = example ? { question, kind: 'example' } : buildTurn(question, activeCase)
    const turn = { ...intent, interactionId: crypto.randomUUID() }
    if ('incidentId' in turn) setActiveIncident(turn.incidentId)
    if (turn.kind === 'example') setActiveIncident(runbookDemoIncidentId)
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
              <button type="button" className="button secondary" onClick={() => ask('왜 복구가 차단됐고 누가 다음을 확인해야 해?', true)}>Runbook example</button>
              <Link className="button secondary" to="/recovery-replay?incident=INC-001">Replay UPS failure recovery</Link>
            </div>
          ) : null}
          <div className="runbook-thread" role="log" aria-label="Recovery conversation">
            {turns.map((turn, index) => {
              const { question, kind } = turn
              return (
                <article key={turn.interactionId} ref={index === turns.length - 1 ? latestTurn : undefined}>
                  <p className="runbook-question">{question}</p>
                  <div className="runbook-answer">
                    {kind === 'codex' && turn.kind === 'codex' && turn.reply?.status !== 'queue' ? (
                      <CodexAnswer reply={turn.reply} onOpen={openSource} />
                    ) : null}
                    {kind === 'queue' || kind === 'incident' || (turn.kind === 'codex' && turn.reply?.status === 'queue') ? <UrgentQueueAnswer interactionId={turn.interactionId} incidentId={turn.kind === 'incident' ? turn.incidentId : undefined} onOpen={(button, id, revision) => {
                      sourceTrigger.current = button
                      setActiveIncident(id)
                      setFocusSource(true)
                      setSource({ kind: 'case', incidentId: id, tab: 'overview', interactionId: crypto.randomUUID(), revision })
                    }} /> : null}
                    {'incidentId' in turn && turn.kind !== 'incident' ? <IncidentRecoveryAnswer interactionId={turn.interactionId} incidentId={turn.incidentId} topic={turn.kind} revision={turn.incidentId === selectedIncident ? selectedRevision : undefined} snapshotId={turn.incidentId === selectedIncident ? selectedSnapshot : undefined} onOpen={openSource} onCaseSnapshot={onCaseSnapshot} /> : null}
                    {kind === 'needs-incident' ? <p>어떤 사고인지 알려주세요. 사고 번호를 입력하거나 목록에서 사고를 선택할 수 있습니다.</p> : null}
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
            <button className="button primary" type="submit" disabled={!draft.trim() || askingCodex}><ArrowUp size={16} aria-hidden="true" /> Send</button>
          </form>
        </section>
        {source?.kind === 'runbook' || source?.kind === 'simulation-evidence' || source?.kind === 'codex-evidence' ? (
          <RecoverySourcePanel source={source} detail={null} semantic={null} guidance={null} focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : source?.kind === 'case' && source.automatic ? (
          <RecoverySourcePanel source={source} detail={source.automatic.snapshot?.detail ?? null}
            simulation={source.automatic.snapshot?.simulation} semantic={source.automatic.snapshot?.semantic ?? null}
            guidance={null} notice={source.automatic.snapshot ? undefined : '사고를 불러오는 중입니다…'}
            focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : source?.snapshot ? (
          <RecoverySourcePanel source={source} detail={source.snapshot.detail} simulation={source.snapshot.simulation} semantic={source.snapshot.semantic}
            guidance={null} focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : source ? (
          <IncidentSourcePanel key={source.interactionId} source={source} focusOnOpen={focusSource} onClose={() => setSource(null)} />
        ) : null}
      </div>
    </AppShell>
  )
}

function CodexAnswer({ reply, onOpen }: {
  reply?: CodexReply
  onOpen: (event: MouseEvent<HTMLButtonElement>, source: RecoverySource) => void
}) {
  if (!reply) return <p role="status">사고 기록을 조회하고 Codex로 답변을 작성하고 있습니다…</p>
  if (reply.status === 'review') return <section aria-label="Review Priority">
    <p><strong>{reply.incidentId} · Review Priority</strong></p>
    {reply.reviewPriority ? <ReviewPriority assessment={reply.reviewPriority} /> : <p>이 사고의 검토 우선순위가 산정되지 않았습니다.</p>}
  </section>
  if (reply.status === 'clarify') return <p>{codexClarification(reply)}</p>
  if (reply.status === 'event-unavailable') return <p>질문에 나온 단계 기록을 확인할 수 없습니다. 사고의 작업 이력을 확인해 주세요.</p>
  const citations = reply.sources?.length ? (
    <div className="chat-citation-list">
      {reply.sources.map((record) => (
        <button key={record.id} className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'codex-evidence', record })}>{record.id}</button>
      ))}
    </div>
  ) : null
  if (reply.status !== 'answered') return <>
    <p>{reply.status === 'busy' ? 'Codex가 다른 질문을 처리 중입니다. 잠시 후 다시 질문해 주세요.' : 'Codex 답변을 생성하거나 검증하지 못했습니다.'}</p>
    {reply.facts ? <p>기록된 상태 · {codexReadiness(reply.facts.readiness)}</p> : null}
    {citations}
  </>
  const sources = new Map(reply.sources.map((record) => [record.id, record]))
  const rows = (items: CodexAnswerRow[]) => items.map((row, index) => (
    <li key={index}>
      {row.text}
      <div className="chat-citation-list">
        {row.citations.map((id) => {
          const record = sources.get(id)
          return record ? <button key={id} className="chat-citation" type="button" onClick={(event) => onOpen(event, { kind: 'codex-evidence', record })}>{id}</button> : null
        })}
      </div>
    </li>
  ))
  const { delayHours, delayStage } = reply.facts
  const heading = reply.timeScope === 'delay'
    ? delayHours != null && delayHours > 0
      ? `${delayStage ? `${koreanValue(delayStage)} 단계에서 ` : ''}${koreanHours(delayHours)} 지연됐습니다.`
      : '지연 원인과 다음 조치'
    : reply.timeScope === 'compare' ? reply.headline : codexReadiness(reply.facts.readiness)
  return <section className="codex-brief" aria-label="Recovery assessment">
    <h2>{heading}</h2>
    <p className="runbook-record">{reply.incidentId} · {codexDecisionLabel(reply.facts.readiness)}{reply.facts.stageLabel ? ` · 기록 단계: ${koreanValue(reply.facts.stageLabel)}` : ''}{reply.facts.asOf ? ` · As of ${reply.facts.asOf}` : ''}</p>
    <h3>판단 근거</h3>
    <ul className="runbook-checks">{rows(reply.evidence)}</ul>
    {reply.exceptions.length ? <>
      <h3>특이사항</h3>
      <ul className="runbook-checks">{rows(reply.exceptions)}</ul>
    </> : null}
    {reply.nextActions.length ? <>
      <h3>다음 확인</h3>
      <ol className="runbook-checks">{rows(reply.nextActions.slice(0, 1))}</ol>
      {reply.nextActions.length > 1 ? <details>
        <summary>이후 확인</summary>
        <ol className="runbook-checks" start={2}>{rows(reply.nextActions.slice(1))}</ol>
      </details> : null}
    </> : null}
  </section>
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
