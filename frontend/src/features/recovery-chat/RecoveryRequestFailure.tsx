import { useState } from 'react'
import type { SemanticRequestError } from '../../semanticQueryClient'

export function RecoveryRequestFailure({ message, failure, interactionId, retry }: {
  message: string
  failure?: SemanticRequestError | null
  interactionId?: string
  retry: () => void
}) {
  const [copiedId, setCopiedId] = useState<string>()
  const id = failure?.requestId ?? failure?.interactionId ?? interactionId
  return (
    <div role="status">
      <p>{message}</p>
      {id ? <p>{failure?.requestId ? 'Request ID' : 'Interaction ID'} · <code>{id}</code>{navigator.clipboard ? (
        <button className="chat-citation" type="button" onClick={() => {
          void navigator.clipboard.writeText(id).then(() => setCopiedId(id), () => setCopiedId(undefined))
        }}>{copiedId === id ? 'Copied' : 'Copy ID'}</button>
      ) : null}</p> : null}
      <button className="button secondary" type="button" onClick={retry}>Retry</button>
    </div>
  )
}
