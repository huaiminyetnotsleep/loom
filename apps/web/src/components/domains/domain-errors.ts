import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'

/** 域名专属的错误码文案；其余错误码沿用全局文案表。 */
export const DOMAIN_ERROR_TEXT: Record<string, string> = {
  duplicate_name: '该域名已存在',
  invalid_input: '输入无效，请检查域名与日期格式',
}

/** 把域名接口的错误转成用户可读文案；未命中的错误码回退到带错误码的前缀文案。 */
export function describeDomainError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...DOMAIN_ERROR_TEXT }, fallbackPrefix)
}
