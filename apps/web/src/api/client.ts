export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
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
}

export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  })
  if (!response.ok) {
    let code = 'request_failed'
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) code = body.error
    } catch {
      // keep fallback code
    }
    // 登录失败的 401 不是会话过期，不应清空已有会话或跳转。
    if (response.status === 401 && !init?.authExempt) onUnauthorized?.()
    throw new ApiError(response.status, code)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
