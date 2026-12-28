import type { AuthState } from '@loom/contracts/auth'
import { request } from './client'

export type { AuthState }

export const authState = () => request<AuthState>('/api/auth/state')

/**
 * 首次初始化：仅此请求携带浏览器识别出的时区字符串（或 UTC），
 * 登录请求不携带时区，也不写回浏览器时区。
 */
export const setupAuth = (setupToken: string, password: string, timeZone: string) =>
  request<{ ok: true }>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ setupToken, password, timeZone }),
    // 初始化/登录的 401 属于凭据错误，不应触发会话过期处理。
    authExempt: true,
  })

export const login = (password: string) =>
  request<{ ok: true }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
    authExempt: true,
  })

export const logout = () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' })
