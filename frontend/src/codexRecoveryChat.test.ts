import { describe, expect, it } from 'vitest'
import { codexClarification, codexDecisionLabel, codexReadiness } from './features/recovery-chat/codexRecoveryChat'

describe('recorded recovery state labels', () => {
  it('distinguishes blocked, unconfirmed and waiting for a gate record', () => {
    expect(codexReadiness('BLOCKED')).toBe('현재 복구 조건이 충족되지 않았습니다.')
    expect(codexDecisionLabel('NEEDS_REVIEW')).toBe('복구 조건 확인 대기')
    expect(codexDecisionLabel('UNKNOWN')).toBe('복구 판단 유보')
    expect(codexReadiness('APPROVAL_RECORDED')).toContain('승인 기록')
  })
})

describe('incident clarification', () => {
  it('names the unknown explicitly requested incident without suggesting unrelated facts', () => {
    expect(codexClarification({ reason: 'incident-not-found', requestedIncidentId: 'INC-999' })).toContain('INC-999 사고를 현재 조회 대상에서 확인할 수 없습니다')
  })
  it('asks which of multiple references to query', () => {
    expect(codexClarification({ reason: 'multiple-incidents', incidentIds: ['INC-001', 'INC-002'] })).toContain('INC-001, INC-002 중 어느 사고')
  })
  it('asks confirmation before switching context', () => {
    const text = codexClarification({ reason: 'context-switch', contextIncidentId: 'INC-001', candidateIncidentId: 'INC-002' })
    expect(text).toContain('INC-001')
    expect(text).toContain('INC-002')
    expect(text).toContain('조회할 사고 번호를 입력')
  })
  it('asks for confirmation of a newly inferred target', () => {
    expect(codexClarification({ reason: 'confirm-incident', candidateIncidentId: 'INC-002' })).toContain('INC-002 사고를 말씀하시는 건가요')
  })
  it('retains ordinary clarification for an ambiguous question', () => {
    expect(codexClarification({})).toContain('어떤 사고인지 확인할 수 없습니다')
  })
})
