import { describe, expect, it } from 'vitest'
import { buildTurn } from './recoveryChatIntent'

describe('recovery chat intent', () => {
  const incident = 'INC-GEN-SCN-20260613'

  it.each(['이거 복구된 거야?', '복구 안 된 건가?', '복구된 거야 만 거야?', '복구해도 돼?'])('resolves %s against the selected incident', (question) => {
    expect(buildTurn(question, incident)).toMatchObject({ kind: 'readiness', incidentId: incident })
  })

  it('separates the current blocker from historical delay', () => {
    expect(buildTurn('왜 아직 안 됐어?', incident)).toMatchObject({ kind: 'recovery', incidentId: incident })
    expect(buildTurn('왜 1시간 지연됐어?', incident)).toMatchObject({ kind: 'delay', incidentId: incident })
    expect(buildTurn('그럼 지금 누가 뭘 해야 돼?', incident)).toMatchObject({ kind: 'recovery', incidentId: incident })
  })

  it('prioritizes an explicit incident and asks for one when context is missing', () => {
    expect(buildTurn('INC-001 복구된 거야?', incident)).toMatchObject({ kind: 'readiness', incidentId: 'INC-001' })
    expect(buildTurn('이거 복구된 거야?')).toMatchObject({ kind: 'needs-incident' })
  })
})
