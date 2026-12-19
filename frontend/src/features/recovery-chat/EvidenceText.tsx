import { koreanContent } from '../recovery-case'

export function EvidenceText({ source }: { source: string }) {
  const content = koreanContent(source)
  return (
    <>
      {content ? <p lang="ko">{content}</p> : <p lang="ko">연결된 원문을 확인하세요.</p>}
      {content !== source ? (
        <details>
          <summary>Original text</summary>
          <blockquote className="runbook-excerpt" lang="en">{source}</blockquote>
        </details>
      ) : null}
    </>
  )
}
