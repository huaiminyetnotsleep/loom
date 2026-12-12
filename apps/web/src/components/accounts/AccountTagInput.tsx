import type { Ref } from 'react'
import { TagInput } from '@/components/shared/TagInput'
import { addTag } from './account-form'

interface AccountTagInputProps {
  tags: string[]
  tagInput: string
  error: string | null
  inputRef: Ref<HTMLInputElement>
  /** 候选只来自账号自己的标签，不会混入域名的标签。 */
  suggestions: { name: string }[] | undefined
  queryError: boolean
  onRetry: () => void
  onChange: (tags: string[], tagInput: string) => void
  onTagsChange: (tags: string[]) => void
  onTagInputChange: (tagInput: string) => void
  onErrorChange: (error: string | null) => void
}

/** 账号表单的标签输入：交互与候选展示由共享 TagInput 提供，候选与规范化都限定在账号。 */
export function AccountTagInput(props: AccountTagInputProps) {
  return <TagInput id="account-form-tags" addTag={addTag} {...props} />
}
