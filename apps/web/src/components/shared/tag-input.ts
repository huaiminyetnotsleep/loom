/**
 * 标签输入的通用解析：逗号（中英文）分隔出确认片段，最后一段留在输入框里。
 * 账号与域名共用同一交互，标签规范化规则由各自模块注入。
 */
export function splitTagInput(value: string): { confirmed: string[]; remainder: string } {
  const parts = value.split(/[,，]/)
  return {
    confirmed: parts.slice(0, -1).filter((part) => part.trim()),
    remainder: parts.at(-1) ?? '',
  }
}

export interface AddTagResult {
  tags: string[]
  error: string | null
}

/**
 * 提交前把输入框里未确认的标签并入已选列表；出错时保留原值并返回错误文案。
 * 账号与域名的表单提交共用这一交互，标签规范化规则由调用方注入。
 */
export function confirmPendingTag<T extends { tags: string[]; tagInput: string }>(
  values: T,
  addTag: (values: string[], value: string) => AddTagResult,
): { values: T; error: string | null } {
  const pending = values.tagInput.trim()
  if (!pending) return { values, error: null }
  const result = addTag(values.tags, pending)
  if (result.error) return { values, error: result.error }
  return { values: { ...values, tags: result.tags, tagInput: '' }, error: null }
}
