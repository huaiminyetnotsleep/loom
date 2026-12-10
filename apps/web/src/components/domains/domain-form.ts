import type { CreateDomainInput } from '@/api'

/** 表单字段；域名与日期为输入框原始值。 */
export interface DomainFormValues {
  name: string
  expiresOn: string
  registeredOn: string
  tags: string[]
  tagInput: string
  notes: string
}

export const TAG_NAME_MAX_LENGTH = 20
export const TAGS_PER_DOMAIN_MAX = 10

/** 按服务端规则规范化标签并验证；有错误时返回可读原因，不静默丢弃。 */
export function normalizeDomainTags(values: string[]): { tags: string[]; error: string | null } {
  const tags: string[] = []
  for (const value of values) {
    const tag = value.trim().replace(/[A-Z]/g, (character) => character.toLowerCase())
    if (!tag) return { tags, error: '标签不能为空' }
    if (tag.length > TAG_NAME_MAX_LENGTH)
      return { tags, error: `标签最多 ${TAG_NAME_MAX_LENGTH} 个字符` }
    if (!tags.includes(tag)) tags.push(tag)
  }
  if (tags.length > TAGS_PER_DOMAIN_MAX) {
    return { tags, error: `每个域名最多 ${TAGS_PER_DOMAIN_MAX} 个标签` }
  }
  return { tags, error: null }
}

export function splitTagInput(value: string): { confirmed: string[]; remainder: string } {
  const parts = value.split(/[,，]/)
  return {
    confirmed: parts.slice(0, -1).filter((part) => part.trim()),
    remainder: parts.at(-1) ?? '',
  }
}

export function addTag(values: string[], value: string): { tags: string[]; error: string | null } {
  const candidate = [...values, value]
  const result = normalizeDomainTags(candidate)
  return { tags: result.tags, error: result.error }
}

/** 表单值转请求体：域名与日期原样传出（规范化由服务端做），备注去首尾空格、为空时传 null。 */
export function toDomainInput(values: DomainFormValues): CreateDomainInput {
  const notes = values.notes.trim()
  return {
    name: values.name,
    expires_on: values.expiresOn,
    registered_on: values.registeredOn || null,
    tags: values.tags,
    notes: notes.length > 0 ? notes : null,
  }
}
