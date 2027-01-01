export type Turn = { question: string; kind: 'queue' | 'unscoped' | 'needs-incident' | 'example' }
  | { question: string; kind: 'incident' | 'recovery' | 'elapsed' | 'delay' | 'readiness'; incidentId: string }

export function buildTurn(question: string, activeCase?: string): Turn {
  // Accept the separators people often use when typing an incident number.
  const references = new Set([...question.matchAll(/(?:\binc|ㅏ\s*nc)[\s_-]+([a-z0-9]+(?:[-_][a-z0-9]+)*)/gi)]
    .map(([, id]) => `INC-${id.replaceAll('_', '-').toUpperCase()}`))
  if (references.size > 1) return { question, kind: 'needs-incident' }
  const [incidentId] = references
  const asksAboutElapsedTime = /얼마나|몇\s*(시간|분|일)|경과\s*시간|how long|elapsed/i.test(question)
    && !/보통|평균|예상|걸릴|usually|typically|estimate/i.test(question)
  const activeIncident = incidentId ?? activeCase
  const asksForReviewPriority = /우선순위|review priority|왜.{0,15}먼저|판단 유보/i.test(question)
  if (asksForReviewPriority && activeIncident && !/목록|사고들|가장|queue/i.test(question)) {
    return { question, kind: 'incident', incidentId: activeIncident }
  }
  const asksAboutReadiness = /복구\s*(?:됐|되었|된|안\s*됐|안\s*된|해도|해도\s*될|해도\s*괜찮|가능|승인)|재가동\s*(?:해도|가능)|정상\s*운영(?:으로)?\s*(?:복귀|돌아|돌려)|서명\s*(?:됐|상태|완료)|재검증\s*(?:결과|통과)|(?:can|should)\s+(?:we|i)\s+(?:recover|restore|restart)|ready\s+(?:to|for)\s+(?:restore|recovery)|sign.?off status|revalidation result/i.test(question)
  const asksAboutDelay = /지연|늦었|늦어|delay|overdue/i.test(question) && /왜|원인|이유|기준|why|cause|reason|threshold/i.test(question)
  if (asksAboutDelay && activeIncident) return { question, kind: 'delay', incidentId: activeIncident }
  if (asksAboutReadiness && activeIncident) return { question, kind: /왜|이유|why/i.test(question) ? 'recovery' : 'readiness', incidentId: activeIncident }
  if (asksAboutElapsedTime && activeIncident) return { question, kind: 'elapsed', incidentId: activeIncident }
  const asksAboutRecovery = /왜\s*아직|막히|막혔|막힌|막혀|누가|담당|해야|다음|조치|검증|근거|where.*(?:stuck|blocked)|blocker|who|owner|next|action|evidence/i.test(question)
  if (asksAboutRecovery && incidentId) return { question, kind: 'recovery', incidentId }
  if (incidentId) return { question, kind: 'incident', incidentId }
  if (asksAboutRecovery && activeIncident) return { question, kind: 'recovery', incidentId: activeIncident }
  if (/(시급|긴급|우선\s*확인|우선순위|급한|urgent|priorit|critical)/i.test(question)) return { question, kind: 'queue' }
  return { question, kind: asksAboutReadiness || asksAboutDelay || asksAboutRecovery || asksAboutElapsedTime ? 'needs-incident' : 'unscoped' }
}
