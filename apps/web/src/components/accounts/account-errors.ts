import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'

/** 账号专属的错误码文案；其余错误码沿用全局文案表。 */
export const ACCOUNT_ERROR_TEXT: Record<string, string> = {
  invalid_input: '输入无效，请检查填写内容',
  not_found: '该账号不存在或已被删除',
}

/** 把账号接口的错误转成用户可读文案；未命中的错误码回退到带错误码的前缀文案。 */
export function describeAccountError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...ACCOUNT_ERROR_TEXT }, fallbackPrefix)
}
