import { normalizeDomainTags } from '@loom/contracts/domains'
import type { CreateDomainInput } from '@/api'

export { normalizeDomainTags } from '@loom/contracts/domains'

/** 表单字段；域名与日期为输入框原始值。 */
export interface DomainFormValues {
  name: string
  expiresOn: string
  registeredOn: string
  tags: string[]
  tagInput: string
  notes: string
}

export function splitTagInput(value: string): { confirmed: string[]; remainder: string } {
  const parts = value.split(/[,，]/)
  return {
    confirmed: parts.slice(0, -1).filter((part) => part.trim()),
    remainder: parts.at(-1) ?? '',
  }
}

export function addTag(values: string[], value: string): { tags: string[]; error: string | null } {
  return normalizeDomainTags([...values, value])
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
