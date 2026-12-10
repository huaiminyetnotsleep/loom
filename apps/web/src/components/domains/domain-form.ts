import type { CreateDomainInput } from '@/api'

/** 表单的三个字符串字段；域名与日期为输入框原始值。 */
export interface DomainFormValues {
  name: string
  expiresOn: string
  notes: string
}

/** 表单值转请求体：域名与日期原样传出（规范化由服务端做），备注去首尾空格、为空时传 null。 */
export function toDomainInput(values: DomainFormValues): CreateDomainInput {
  const notes = values.notes.trim()
  return {
    name: values.name,
    expires_on: values.expiresOn,
    notes: notes.length > 0 ? notes : null,
  }
}
