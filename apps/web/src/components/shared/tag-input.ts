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
