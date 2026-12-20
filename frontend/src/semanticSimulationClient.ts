import { SEMANTIC_API_BASE_URL } from './semanticRuntimeConfig'

export class SimulationRevisionChanged extends Error {
  constructor() {
    super('사고 기록이 갱신됐습니다. 같은 시점의 근거를 다시 조회하세요.')
  }
}

export async function readSimulation(signal?: AbortSignal, revision?: string) {
  const response = await fetch(`${SEMANTIC_API_BASE_URL}/semantic/ups-simulation`, {
    signal, cache: 'no-store', headers: revision ? { 'X-Simulation-Revision': revision } : undefined,
  })
  if (response.status === 409) throw new SimulationRevisionChanged()
  return response
}

export async function pinSimulation(signal?: AbortSignal, revision?: string) {
  const response = await readSimulation(signal, revision).catch((error: unknown) => {
    // Older default-mode servers respond to the capability probe with a bare,
    // cross-origin 404. Continue to the core query, where revisions are still checked.
    if (error instanceof TypeError && !signal?.aborted && !revision) return undefined
    throw error
  })
  if (!response) return undefined
  if (response.status === 404 && !revision) return undefined
  if (!response.ok) throw new Error('현재 복구 가능 여부를 확인할 수 없습니다.')
  const pin = response.headers.get('X-Simulation-Revision') ?? undefined
  if (revision && pin !== revision) throw new SimulationRevisionChanged()
  return pin
}
