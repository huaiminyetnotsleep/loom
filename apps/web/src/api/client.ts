/** 接口校验失败时返回的单字段错误：path 指向请求体字段，message 是给用户看的原句。 */
export interface ApiErrorDetail {
  path: string
  message: string
}

export class ApiError extends Error {
  /**
   * `invalid_input` 等校验错误响应体里的字段级错误列表；响应体没有可用的
   * `details`（缺失、不是数组）时为 undefined。表单用它把错误文案显示到
   * 对应控件下面，其余调用方可以无视。
   */
  constructor(
    public status: number,
    public code: string,
    public details?: ApiErrorDetail[],
  ) {
    super(code)
  }
}

let onUnauthorized: (() => void) | undefined

export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler
}

export interface RequestOptions extends RequestInit {
  /** 为 true 时不触发会话过期处理（用于登录/初始化等凭据类请求）。 */
  authExempt?: boolean
  /**
   * 可选的未授权护栏：返回 false 时仍抛出 401 的 ApiError，但不触发全局会话过期处理。
   * 用于让按会话发起的请求把 401 归属到发起它的会话，旧会话响应不影响新会话。
   */
  shouldTriggerUnauthorized?: () => boolean
}

/** 校验 details 数组里的一项：path 与 message 都是字符串才算数，其余丢弃。 */
function isDetailEntry(item: unknown): item is ApiErrorDetail {
  return (
    typeof item === 'object' &&
    item !== null &&
    'path' in item &&
    typeof item.path === 'string' &&
    'message' in item &&
    typeof item.message === 'string'
  )
}

/**
 * 从错误响应体里取出字段级错误列表：details 是数组时只保留形状正确的项，
 * 不是数组（缺失、形状不对）时返回 undefined，与不带 details 的响应一致。
 */
function parseErrorDetails(value: unknown): ApiErrorDetail[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter(isDetailEntry)
}

export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { authExempt, shouldTriggerUnauthorized, ...fetchInit } = init ?? {}
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...fetchInit,
    headers: {
      ...(fetchInit.body ? { 'content-type': 'application/json' } : {}),
      ...fetchInit.headers,
    },
  })
  if (!response.ok) {
    let code = 'request_failed'
    let details: ApiErrorDetail[] | undefined
    try {
      const body = (await response.json()) as { error?: string; details?: unknown }
      if (body.error) code = body.error
      details = parseErrorDetails(body.details)
    } catch {
      // keep fallback code
    }
    // 登录失败的 401 不是会话过期，不应清空已有会话或跳转；按会话归属的请求
    // 只有在发起它的仍是当前会话时才触发全局过期处理。
    const shouldTrigger =
      response.status === 401 &&
      !authExempt &&
      (shouldTriggerUnauthorized === undefined || shouldTriggerUnauthorized())
    if (shouldTrigger) onUnauthorized?.()
    throw new ApiError(response.status, code, details)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
