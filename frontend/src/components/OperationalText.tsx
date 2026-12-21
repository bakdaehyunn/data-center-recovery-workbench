import { koreanRecord } from '../utils/recoveryContent'

export function OperationalText({ source, className }: { source: string; className?: string }) {
  const record = koreanRecord(source)
  return (
    <div className={className ? `operational-text ${className}` : 'operational-text'}>
      <span lang="ko">{record ?? '한국어 기록이 제공되지 않았습니다.'}</span>
      {record !== source ? <details><summary>Original text</summary><span>{source}</span></details> : null}
    </div>
  )
}
