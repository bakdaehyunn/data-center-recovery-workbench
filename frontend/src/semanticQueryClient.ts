import { semanticQueryPath, semanticQueryRequiredFields, type SemanticQueryId, type SemanticQueryParameters } from './semanticQueryCatalog'
import { SEMANTIC_API_BASE_URL } from './semanticRuntimeConfig'

export type SemanticEnvelope<T> = {
  queryId: string
  resultType: string
  recordCount: number
  records: T[]
  pageInfo?: SemanticPageInfo
  provenance: {
    queryId: string
    graphScope: string
    contractVersion: string
  }
}

export type SemanticPageInfo = {
  page: number
  pageSize: number
  pageCount: number
  totalRecords: number
}

export type SemanticPage<T> = {
  records: T[]
  pageInfo: SemanticPageInfo
  provenance: SemanticEnvelope<T>['provenance']
}

export type SemanticQueryOptions = { signal?: AbortSignal; interactionId?: string; revision?: string; observeRevision?: (revision: string) => void }

export class SemanticRequestError extends Error {
  readonly requestId: string | null
  readonly interactionId: string | undefined
  readonly status: number | undefined

  constructor(requestId: string | null, interactionId: string | undefined, status?: number, options?: ErrorOptions) {
    const message = options?.cause instanceof Error
      ? options.cause.message
      : status ? `Semantic query failed (${status}).` : 'Semantic query endpoint is unavailable.'
    super(message, options)
    this.name = 'SemanticRequestError'
    this.requestId = requestId
    this.interactionId = interactionId
    this.status = status
  }
}

export async function postSemanticQuery<T>(
  queryId: SemanticQueryId,
  parameters: SemanticQueryParameters = {},
  options: SemanticQueryOptions = {},
): Promise<T[]> {
  const headers = new Headers()
  const hasParameters = Object.keys(parameters).length > 0
  if (hasParameters) headers.set('Content-Type', 'application/json')
  if (options.interactionId) headers.set('X-Interaction-Id', options.interactionId)
  if (options.revision) headers.set('X-Simulation-Revision', options.revision)

  const response = await fetch(`${SEMANTIC_API_BASE_URL}${semanticQueryPath(queryId)}`, {
    method: 'POST',
    headers,
    body: hasParameters ? JSON.stringify({ parameters }) : undefined,
    signal: options.signal,
  }).catch((cause: unknown) => {
    if (options.signal?.aborted) throw cause
    throw new SemanticRequestError(null, options.interactionId, undefined, { cause })
  })
  const revision = response.headers.get('X-Simulation-Revision')
  if (revision) options.observeRevision?.(revision)
  const requestId = response.headers.get('X-Request-Id')
  if (!response.ok) throw new SemanticRequestError(requestId, options.interactionId, response.status)
  if (options.revision && revision !== options.revision) throw new SemanticRequestError(requestId, options.interactionId, 409)
  try {
    return validateSemanticEnvelope<T>(await response.json(), queryId).records
  } catch (cause) {
    if (options.signal?.aborted) throw cause
    throw new SemanticRequestError(requestId, options.interactionId, response.status, { cause })
  }
}

export async function postSemanticQueryPage<T>(
  queryId: SemanticQueryId,
  page: number,
  pageSize: number,
  parameters: SemanticQueryParameters = {},
): Promise<SemanticPage<T>> {
  const pagedParameters = {
    ...parameters,
    page: String(page),
    pageSize: String(pageSize),
  }
  const response = await fetch(`${SEMANTIC_API_BASE_URL}${semanticQueryPath(queryId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parameters: pagedParameters }),
  })
  if (!response.ok) {
    const payload = await response.text()
    throw new Error(`Semantic query failed: ${queryId} ${response.status} ${response.statusText} ${payload}`)
  }
  const payload = validateSemanticEnvelope<T>(await response.json(), queryId, true)
  return {
    records: payload.records,
    pageInfo: payload.pageInfo!,
    provenance: payload.provenance,
  }
}

function validateSemanticEnvelope<T>(payload: unknown, expectedQueryId: SemanticQueryId, requirePage = false): SemanticEnvelope<T> {
  if (!isObject(payload)) throw invalidEnvelope(expectedQueryId, 'response must be an object')
  if (payload.queryId !== expectedQueryId) throw invalidEnvelope(expectedQueryId, 'queryId does not match the request')
  if (typeof payload.resultType !== 'string' || !payload.resultType) throw invalidEnvelope(expectedQueryId, 'resultType is required')
  if (!isNonNegativeInteger(payload.recordCount)) throw invalidEnvelope(expectedQueryId, 'recordCount must be a non-negative integer')
  if (!Array.isArray(payload.records) || payload.records.some((record) => !isObject(record))) {
    throw invalidEnvelope(expectedQueryId, 'records must be an array of objects')
  }
  const missingField = payload.records.flatMap((record) => semanticQueryRequiredFields[expectedQueryId]
    .filter((field) => !(field in record))
    .map((field) => `${field}`))[0]
  if (missingField) throw invalidEnvelope(expectedQueryId, `record is missing required field ${missingField}`)
  if (payload.recordCount !== payload.records.length) {
    throw invalidEnvelope(expectedQueryId, 'recordCount must equal the number of serialized records')
  }
  if (!isObject(payload.provenance) || payload.provenance.queryId !== expectedQueryId ||
    typeof payload.provenance.graphScope !== 'string' || typeof payload.provenance.contractVersion !== 'string') {
    throw invalidEnvelope(expectedQueryId, 'provenance is missing or inconsistent')
  }
  if (requirePage || payload.pageInfo !== undefined) validatePageInfo(payload.pageInfo, expectedQueryId)
  return payload as SemanticEnvelope<T>
}

function validatePageInfo(value: unknown, queryId: SemanticQueryId): asserts value is SemanticPageInfo {
  if (!isObject(value) || !isPositiveInteger(value.page) || !isPositiveInteger(value.pageSize) ||
    !isPositiveInteger(value.pageCount) || !isNonNegativeInteger(value.totalRecords)) {
    throw invalidEnvelope(queryId, 'pageInfo must contain valid page, pageSize, pageCount, and totalRecords values')
  }
  const expectedPageCount = Math.max(1, Math.ceil(value.totalRecords / value.pageSize))
  if (value.pageCount !== expectedPageCount) throw invalidEnvelope(queryId, 'pageInfo.pageCount is inconsistent with totalRecords')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPositiveInteger(value: unknown): value is number {
  return isNonNegativeInteger(value) && value > 0
}

function invalidEnvelope(queryId: SemanticQueryId, detail: string): Error {
  return new Error(`Invalid semantic response for ${queryId}: ${detail}.`)
}
