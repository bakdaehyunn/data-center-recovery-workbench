import { describe, expect, it } from 'vitest'
import { answerRunbookQuestion, buildCodexRunbookPrompt, buildRunbookGuidance, runbookQuestion } from './runbookGuidanceModel'

const validation = {
  validation_id: 'VAL-GEN-SCN-20260611-SECONDARY',
  validation_status: 'missing-final-validation',
  validator_id: null,
  validation_started_at: null,
  validation_completed_at: null,
  failure_reason: null,
}
const workOrder = {
  work_order_id: 'WO-GEN-SCN-20260611-SRE',
  work_order_status: 'awaiting-signoff',
  assigned_team: 'Site Reliability',
  assigned_engineer_id: null,
  planned_start_at: null,
  actual_start_at: null,
  actual_completed_at: null,
  required_spare_id: null,
  required_spare_name: null,
  stock_status: null,
}
const detail = {
  request: { incident_id: 'INC-GEN-SCN-20260611', current_stage: 'Recovery', hours_in_current_stage: null },
  restore_readiness: { status: 'NOT_READY', summary: 'Final validation is missing.', finding_uri: 'urn:dcai:reasoning:readiness' },
  validation_results: [validation],
  work_orders: [workOrder],
} satisfies Parameters<typeof buildRunbookGuidance>[0]

describe('runbook guidance', () => {
  it('retrieves each pinned section once and exports the same records and citations', () => {
    const result = buildRunbookGuidance({ ...detail, validation_results: [validation, validation] })
    expect(result.state).toBe('available')
    if (result.state !== 'available') throw new Error('Expected linked runbook')
    expect(result.checks).toMatchObject([
      { recordId: validation.validation_id, role: 'Validation owner', assignee: null, citation: { documentId: 'RB-RECOVERY-001', version: '1.0.0', sectionId: '2' } },
      { recordId: workOrder.work_order_id, role: 'Site Reliability', citation: { documentId: 'RB-RECOVERY-001', version: '1.0.0', sectionId: '3' } },
    ])
    expect(buildCodexRunbookPrompt(result)).toContain(JSON.stringify({ question: runbookQuestion, ...result }, null, 2))
  })

  it('answers the Korean follow-up with sourced checks and preserves unknown timing', () => {
    const result = buildRunbookGuidance(detail)
    if (result.state !== 'available') throw new Error('Expected linked runbook')
    const question = '지금 가장 시급한 게 뭐고 어디에서 막힌 거야? 보통 얼마나 걸려?'
    const answer = answerRunbookQuestion(result, question)
    expect(answer.paragraphs).toContain('Recorded stage: Recovery.')
    expect(answer.paragraphs).toContain('This case has no historical baseline for a typical resolution time.')
    expect(answer.checks.map(({ recordId }) => recordId)).toEqual([validation.validation_id, workOrder.work_order_id])
    expect(buildCodexRunbookPrompt(result, question)).toContain(JSON.stringify({ question, ...result }, null, 2))
  })

  it('omits a resolved check and keeps the remaining confirmed one', () => {
    const result = buildRunbookGuidance({ ...detail, validation_results: [{ ...validation, validation_status: 'passed' }] })
    expect(result).toMatchObject({ state: 'available', checks: [{ recordId: workOrder.work_order_id }] })
  })

  it('does not fall back to another version, another case, or an ambiguous document', () => {
    const document = { id: 'RB-RECOVERY-001', title: 'Test', version: '1.0.0', sections: [] }
    expect(buildRunbookGuidance(detail, [{ ...document, version: '2.0.0' }]).state).toBe('document-unavailable')
    expect(buildRunbookGuidance(detail, [document, document]).state).toBe('document-unavailable')
    expect(buildRunbookGuidance({ ...detail, request: { ...detail.request, incident_id: 'INC-OTHER' } }).state).toBe('unassigned')
  })
})
