import { describe, expect, it } from 'vitest'
import { koreanAsset, koreanRecord, koreanValue } from './recoveryContent'

describe('operational content localization', () => {
  it('displays Korean records verbatim without translating English records', () => {
    const source = 'VAL-001 · A측 전원이 확인되지 않아 최초 검증에 실패했습니다.'
    expect(koreanRecord(source)).toBe(source)
    expect(koreanRecord('The validation failed because the meter lost power.')).toBeNull()
  })

  it('does not substitute a translation for changed or unrecognized evidence', () => {
    expect(koreanRecord('Recovery blocker for INC-001: work order status signed-by-unverified-owner')).toBeNull()
    expect(koreanRecord('Restore readiness for INC-001: not ready; unrecognized finding')).toBeNull()
    expect(koreanRecord('The test was inconclusive because the meter stopped recording.')).toBeNull()
    expect(koreanRecord('운영팀 확인 기록을 기다리고 있습니다.')).toBe('운영팀 확인 기록을 기다리고 있습니다.')
  })

  it('localizes controlled values while preserving technical identifiers', () => {
    expect(koreanValue('awaiting-signoff')).toBe('서명 대기')
    expect(koreanValue('VAL-001-RERUN')).toBe('VAL-001-RERUN')
    expect(koreanAsset('ASSET-GPU-RACK-ROW-A')).toBe('GPU 랙 열 A')
    expect(koreanAsset('ZONE-GEN-COMPUTE')).toBe('합성 컴퓨팅 구역')
  })
})
