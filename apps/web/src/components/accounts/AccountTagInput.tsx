import { TagInput } from '@/components/shared/TagInput'
import type { TagInputProps } from '@/components/shared/TagInput'
import { addTag } from './account-form'

/** 与共享 TagInput 相同的交互面，仅去掉由本组件固定的 id 与规范化规则。 */
type AccountTagInputProps = Omit<TagInputProps, 'id' | 'addTag'>

/** 账号表单的标签输入：交互与候选展示由共享 TagInput 提供，候选与规范化都限定在账号。 */
export function AccountTagInput(props: AccountTagInputProps) {
  return <TagInput id="account-form-tags" addTag={addTag} {...props} />
}
