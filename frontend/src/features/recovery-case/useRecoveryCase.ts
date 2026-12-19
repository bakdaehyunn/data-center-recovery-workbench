import { useEffect, useMemo, useState } from 'react'
import { SemanticRequestError } from '../../semanticQueryClient'
import type {
  InfrastructureDependency,
  RecoveryCaseResource,
  RequestDetail,
  RequestSemanticContext,
} from './recoveryCaseModel'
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

export function useRecoveryCase(incidentId: string | undefined, scope: RecoveryCaseScope = 'full', interactionId?: string) {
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
      try {
        const session = await openRecoveryCase(incidentId, controller.signal, scope, interactionId)
        if (!cancelled) {
          setDetail(session.core)
          setSemantic(null)
          setDependencies([])
        }
        const outcomes = await session.loadResources()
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
  }, [incidentId, interactionId, reloadKey, scope])

  const selectedDependencies = useMemo(() => {
    if (!detail) return []
    return dependencies.filter(
      (item) => item.dependent_asset_id === detail.request.asset_id
        || item.dependency_asset_id === detail.request.asset_id,
    )
  }, [dependencies, detail])

  return {
    detail,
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
