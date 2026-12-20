import { koreanContent } from '../utils/recoveryContent'

export function OperationalText({ source, className }: { source: string; className?: string }) {
  const translated = koreanContent(source)
  return (
    <div className={className ? `operational-text ${className}` : 'operational-text'}>
      <span lang="ko">{translated ?? '한국어 번역이 등록되지 않았습니다.'}</span>
      {translated !== source ? <details><summary>Original text</summary><span>{source}</span></details> : null}
    </div>
  )
}
