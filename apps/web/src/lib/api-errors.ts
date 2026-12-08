import { ApiError } from '@/api/client'

/** 将 ApiError 映射为用户可读文案；未命中映射表时回退到带错误码的前缀文案。 */
export function describeApiError(
  error: unknown,
  messages: Record<string, string>,
  fallbackPrefix: string,
): string {
  if (error instanceof ApiError) {
    return messages[error.code] ?? `${fallbackPrefix}（${error.code}）`
  }
  return '网络错误，请重试'
}
