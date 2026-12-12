import type { Ref } from 'react'
import { normalizeDomainTags } from '@loom/contracts/domains'
import { TagInput } from '@/components/shared/TagInput'

interface DomainTagInputProps {
  tags: string[]
  tagInput: string
  error: string | null
  inputRef: Ref<HTMLInputElement>
  suggestions: { name: string }[] | undefined
  queryError: boolean
  onRetry: () => void
  onChange: (tags: string[], tagInput: string) => void
  onTagsChange: (tags: string[]) => void
  onTagInputChange: (tagInput: string) => void
  onErrorChange: (error: string | null) => void
}

/** 域名表单的标签输入：交互与候选展示由共享 TagInput 提供，规范化沿用域名的规则。 */
export function DomainTagInput(props: DomainTagInputProps) {
  return (
    <TagInput
      id="domain-form-tags"
      addTag={(values, value) => normalizeDomainTags([...values, value])}
      {...props}
    />
  )
}
