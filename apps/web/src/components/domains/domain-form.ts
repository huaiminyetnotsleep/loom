import { normalizeDomainTags } from '@loom/contracts/domains'
import type { CreateDomainInput, DomainRow } from '@/api'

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

/**
 * 表单初始值：编辑取原值（备注 null 显示为空）；新建可带模板（“以此新建”），
 * 沿用模板的域名与日期、标签与备注留空；否则全空。
 */
export function initialFormValues(
  domain?: DomainRow | null,
  template?: DomainRow | null,
): DomainFormValues {
  if (domain) {
    return {
      name: domain.name,
      expiresOn: domain.expires_on,
      registeredOn: domain.registered_on ?? '',
      tags: domain.tags,
      tagInput: '',
      notes: domain.notes ?? '',
    }
  }
  if (template) {
    return {
      name: template.name,
      expiresOn: template.expires_on,
      registeredOn: template.registered_on ?? '',
      tags: [],
      tagInput: '',
      notes: '',
    }
  }
  return { name: '', expiresOn: '', registeredOn: '', tags: [], tagInput: '', notes: '' }
}
