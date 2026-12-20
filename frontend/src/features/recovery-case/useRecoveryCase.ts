import { useEffect, useMemo, useState } from 'react'
import { SemanticRequestError } from '../../semanticQueryClient'
import type {
  InfrastructureDependency,
  RecoveryCaseResource,
  RequestDetail,
  RequestSemanticContext,
} from './recoveryCaseModel'
import { simulationHeadline, type SimulationReview } from './simulationReview'
import { SimulationRevisionChanged } from '../../semanticSimulationClient'
import { openRecoveryCase, type RecoveryCaseScope } from './recoveryCaseRepository'

function resourceLabel(kind: RecoveryCaseResource['kind']): string {
  return ({
    timeline: 'workflow timeline',
    evidence: 'evidence and trust',
    impact: 'impact reasoning',
    actions: 'governed actions',
    ai: 'AI governance',
    playback: 'dynamic playback',
    topology: 'dependency topology',
  } as const)[kind]
}

export function useRecoveryCase(incidentId: string | undefined, scope: RecoveryCaseScope = 'full', interactionId?: string, historicalRevision?: string) {
  const [simulation, setSimulation] = useState<SimulationReview | null>(null)
  const [detail, setDetail] = useState<RequestDetail | null>(null)
  const [semantic, setSemantic] = useState<Partial<RequestSemanticContext> | null>(null)
  const [dependencies, setDependencies] = useState<InfrastructureDependency[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [partialError, setPartialError] = useState<string | null>(null)
  const [failure, setFailure] = useState<SemanticRequestError | null>(null)
  const [resourceFailures, setResourceFailures] = useState<Partial<Record<RecoveryCaseResource['kind'], SemanticRequestError>>>({})
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    async function loadCase() {
      if (!incidentId) {
        setLoading(false)
        setError('Recovery case identifier is missing.')
        return
      }
      setLoading(true)
      setError(null)
      setPartialError(null)
      setFailure(null)
      setResourceFailures({})
      setSimulation(null)
      try {
        const readCase = async () => {
          const session = await openRecoveryCase(incidentId, controller.signal, scope, interactionId, historicalRevision)
          const outcomes = await session.loadResources()
          const review = await session.loadSimulation()
          return { session, outcomes, review }
        }
        const { session, outcomes, review } = await readCase().catch((reason: unknown) => {
          if (reason instanceof SimulationRevisionChanged && !historicalRevision && !controller.signal.aborted) return readCase()
          throw reason
        })
        if (!cancelled) {
          let mergedDetail = session.core
          let mergedSemantic: Partial<RequestSemanticContext> = {}
          let topology: InfrastructureDependency[] = []
          const failed: RecoveryCaseResource['kind'][] = []
          const requestErrors: typeof resourceFailures = {}
          outcomes.forEach((outcome) => {
            if (outcome.status === 'rejected') {
              failed.push(outcome.kind)
              if (outcome.reason instanceof SemanticRequestError) requestErrors[outcome.kind] = outcome.reason
              return
            }
            const resource = outcome.resource
            if ('detail' in resource) mergedDetail = { ...mergedDetail, ...resource.detail }
            if (resource.kind === 'evidence') {
              mergedSemantic = { ...mergedSemantic, incidentEvidence: resource.incidentEvidence }
            }
            if (resource.kind === 'impact') mergedSemantic = { ...mergedSemantic, ...resource.semantic }
            if (resource.kind === 'topology') topology = resource.dependencies
          })
          if (review) {
            const status = review.status === 'UNKNOWN' || review.status === 'NEEDS_REVIEW' ? 'UNKNOWN'
              : review.status === 'READY_FOR_REVIEW' ? 'READY' : 'NOT_READY'
            const summary = simulationHeadline(review)
            mergedDetail = {
              ...mergedDetail,
              request: { ...mergedDetail.request, restore_readiness_status: status, restore_readiness_summary: summary },
              restore_readiness: { ...mergedDetail.restore_readiness, status, summary },
            }
          }
          setSimulation(review)
          setResourceFailures(requestErrors)
          setDetail(mergedDetail)
          setSemantic(Object.keys(mergedSemantic).length ? mergedSemantic : null)
          setDependencies(topology)
          setPartialError(
            failed.length
              ? `${failed.map(resourceLabel).join(', ')} could not be refreshed. Core case data remains available.`
              : null,
          )
        }
      } catch (requestError) {
        if (!cancelled && !(requestError instanceof DOMException && requestError.name === 'AbortError')) {
          setFailure(requestError instanceof SemanticRequestError ? requestError : null)
          setError(requestError instanceof Error ? requestError.message : 'Recovery case is unavailable.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadCase()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [incidentId, interactionId, reloadKey, scope, historicalRevision])

  const selectedDependencies = useMemo(() => {
    if (!detail) return []
    return dependencies.filter(
      (item) => item.dependent_asset_id === detail.request.asset_id
        || item.dependency_asset_id === detail.request.asset_id,
    )
  }, [dependencies, detail])

  return {
    detail,
    simulation,
    semantic,
    selectedDependencies,
    loading,
    error,
    partialError,
    failure,
    resourceFailures,
    refresh: () => setReloadKey((value) => value + 1),
  }
}
