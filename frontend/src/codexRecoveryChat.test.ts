import { describe, expect, it } from 'vitest'
import { codexDecisionLabel, codexReadiness } from './features/recovery-chat/codexRecoveryChat'

describe('recorded recovery state labels', () => {
  it('distinguishes blocked, unconfirmed and waiting for a gate record', () => {
    expect(codexReadiness('BLOCKED')).toBe('현재 복구 조건이 충족되지 않았습니다.')
    expect(codexDecisionLabel('NEEDS_REVIEW')).toBe('복구 조건 확인 대기')
    expect(codexDecisionLabel('UNKNOWN')).toBe('복구 판단 유보')
    expect(codexReadiness('APPROVAL_RECORDED')).toContain('승인 기록')
  })
})
