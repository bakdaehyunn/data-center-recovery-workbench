import { describe, expect, it } from 'vitest'
import { handoffNextChecks, handoffPath, simulationHeadline, type SimulationReview } from './simulationReview'

const review: SimulationReview = {
  revision: 'ups-test',
  incidentId: 'INC-001',
  asOf: '2026-06-09T01:00:00Z',
  status: 'BLOCKED',
  validationSource: { status: 'CURRENT', lastSuccessAt: '2026-06-09T01:00:00Z' },
  alarmSource: { status: 'CURRENT', lastSuccessAt: '2026-06-09T01:00:00Z', advertisedVersion: 2, publishedVersion: 2 },
  gates: [
    { key: 'validation', state: 'SATISFIED', owner: 'Facilities Electrical', evidenceId: 'VAL-001-RERUN', openConditions: [] },
    { key: 'signoff', state: 'SATISFIED', owner: 'Site Reliability', evidenceId: 'WO-001-SIGNOFF', openConditions: [] },
    { key: 'operations', state: 'BLOCKED', owner: 'Data Center Operations', evidenceId: null, openConditions: [] },
    { key: 'alarm', state: 'SATISFIED', owner: 'Data Center Operations', evidenceId: 'UPS-ALARM-001-CLEARED', openConditions: [] },
  ],
  policyId: 'RB-UPS-RECOVERY-001@1.0.0#3',
  evidence: [],
}

describe('Shift handoff', () => {
  it('keeps stability pending after a separately recorded alarm clear', () => {
    expect(handoffNextChecks(review)).toEqual([{
      label: '수리 후 전원 안정성 기록을 확인합니다.',
      owner: 'Data Center Operations',
      evidenceId: null,
    }])
  })

  it('checks the source before assigning an operational next step when a revision becomes unverified', () => {
    expect(handoffNextChecks({ ...review, status: 'UNKNOWN' })[0]).toMatchObject({
      label: '원천 연결과 최신 근거의 반영 여부를 확인합니다.',
      owner: null,
    })
  })

  it('does not confuse queued receipts with applied judgment', () => {
    const pending: SimulationReview = {
      ...review, status: 'UNKNOWN',
      alarmSource: { ...review.alarmSource!, status: 'CATCHING_UP', queueStatus: 'PENDING_OR_UNAVAILABLE' },
    }
    expect(simulationHeadline(pending)).toContain('판단 반영')
    expect(handoffNextChecks(pending)[0].owner).toBeNull()
  })

  it('distinguishes approval pending from approval recorded', () => {
    const ready: SimulationReview = {
      ...review,
      status: 'READY_FOR_REVIEW',
      gates: review.gates.map((gate) => ({ ...gate, state: 'SATISFIED' })),
    }
    expect(handoffNextChecks(ready)[0]).toMatchObject({ label: '최종 승인 기록을 확인합니다.', owner: null })
    expect(handoffNextChecks({ ...ready, approvalId: 'APPROVAL-001' })).toEqual([])
  })

  it('does not turn a local snapshot URL into a shared historical query', () => {
    expect(handoffPath(review)).toBe('/recovery-cases/INC-001?snapshot=ups-test#shift-handoff')
    expect(handoffPath({ ...review, sharedRevision: true })).toBe('/recovery-cases/INC-001?revision=ups-test#shift-handoff')
  })
})
