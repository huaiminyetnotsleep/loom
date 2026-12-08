import type { AuthState } from '@loom/contracts/auth'
import { request } from './client'

export type { AuthState }

export const authState = () => request<AuthState>('/api/auth/state')

export const setupAuth = (setupToken: string, password: string) =>
  request<{ ok: true }>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ setupToken, password }),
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
