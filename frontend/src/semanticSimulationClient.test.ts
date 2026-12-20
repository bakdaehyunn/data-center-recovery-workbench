import { afterEach, describe, expect, it, vi } from 'vitest'
import { pinSimulation } from './semanticSimulationClient'

describe('optional simulation capability', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('allows normal case reads when an older server hides the optional route from CORS', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(pinSimulation()).resolves.toBeUndefined()
    await expect(pinSimulation(undefined, 'ups-pinned')).rejects.toThrow('Failed to fetch')
  })

  it('keeps real simulation service failures visible', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))
    await expect(pinSimulation()).rejects.toThrow('현재 복구 가능 여부를 확인할 수 없습니다.')
  })
})
