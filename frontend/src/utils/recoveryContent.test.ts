import { describe, expect, it } from 'vitest'
import { koreanAsset, koreanContent, koreanValue } from './recoveryContent'

describe('operational content localization', () => {
  it('translates recorded readiness without losing evidence states or dependency IDs', () => {
    const source = 'Restore readiness for INC-001: not ready; downstream dependency remains exposed via EDGE-DOWNSTREAM-GPU-A; validation status failed; active recovery blocker: work order status awaiting-signoff'
    expect(koreanContent(source)).toBe('INC-001 복구 준비 상태 · 복구 차단 / 하위 의존 경로에 영향 위험이 남아 있습니다 (EDGE-DOWNSTREAM-GPU-A) / 검증 상태 · 실패 / 현재 복구 차단 · 작업지시 상태 · 서명 대기')
  })

  it('does not substitute a translation for changed or unrecognized evidence', () => {
    expect(koreanContent('Recovery blocker for INC-001: work order status signed-by-unverified-owner')).toBeNull()
    expect(koreanContent('Restore readiness for INC-001: not ready; unrecognized finding')).toBeNull()
    expect(koreanContent('The test was inconclusive because the meter stopped recording.')).toBeNull()
    expect(koreanContent('운영팀 확인 기록을 기다리고 있습니다.')).toBe('운영팀 확인 기록을 기다리고 있습니다.')
  })

  it('localizes controlled values while preserving technical identifiers', () => {
    expect(koreanValue('awaiting-signoff')).toBe('서명 대기')
    expect(koreanValue('VAL-001-RERUN')).toBe('VAL-001-RERUN')
    expect(koreanAsset('ASSET-GPU-RACK-ROW-A')).toBe('GPU 랙 열 A')
    expect(koreanAsset('ZONE-GEN-COMPUTE')).toBe('합성 컴퓨팅 구역')
  })
})
