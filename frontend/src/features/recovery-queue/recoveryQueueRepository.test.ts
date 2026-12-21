import { describe, expect, it } from 'vitest'
import { buildFollowUps, type SemanticFollowUpQueueRecord } from './recoveryQueueRepository'

const coreRecord: SemanticFollowUpQueueRecord = {
  graphUri: 'urn:dcai:graph:reasoning:test',
  incidentUri: 'urn:dcai:incident:INC-1',
  incidentId: 'INC-1',
  assetUri: 'urn:dcai:asset:GPU-1',
  assetId: 'GPU-1',
  zoneUri: 'urn:dcai:zone:ZONE-A',
  zoneId: 'ZONE-A',
  stageUri: 'urn:dcai:stage:Validation',
  sourceRecordUri: 'urn:dcai:source-record:INC-1',
}

describe('recovery queue mapping', () => {
  it('keeps recorded titles independent of blocker findings', () => {
    const blockerSummary = 'Recovery blocker for INC-1: work order status awaiting-signoff.'
    const [untitled] = buildFollowUps([coreRecord], [{ ...coreRecord, blockerSummary }])
    const [titled] = buildFollowUps([{ ...coreRecord, requestTitle: 'UPS A failure' }], [{ ...coreRecord, blockerSummary }])

    expect(untitled.request_title).toBe('Unknown incident title')
    expect(untitled.reason_summary).toBe(blockerSummary)
    expect(titled.request_title).toBe('UPS A failure')
  })

  it('reads the decision code independently of the Korean explanation', () => {
    const message = '전원 안정성 확인이 아직 남아 있습니다.'
    const [item] = buildFollowUps([coreRecord], [{
      ...coreRecord, restoreReadinessStatus: 'NOT_READY', restoreReadinessSummary: message,
    }])
    expect(item.restore_readiness_status).toBe('NOT_READY')
    expect(item.restore_readiness_summary).toBe(message)
  })

  it('keeps absent operational metrics unknown instead of fabricating zeroes', () => {
    const [item] = buildFollowUps([coreRecord], [])

    expect(item.hours_in_current_stage).toBeNull()
    expect(item.affected_gpu_count).toBeNull()
    expect(item.estimated_capacity_risk_kw).toBeNull()
    expect(item.total_priority_score).toBeNull()
    expect(item.current_status).toBe('UNKNOWN')
    expect(item.priority_level).toBe('UNKNOWN')
    expect(item.impact_confidence_status).toBe('UNKNOWN')
  })
})
