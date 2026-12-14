import { create } from 'zustand'
import { authState, login as loginRequest, logout as logoutRequest, setupAuth } from '@/api/auth'
import { dismiss as dismissToasts } from '@/components/shared/app-toast'
import { queryClient } from '@/lib/query-client'
import { clearRememberedPassword, saveRememberedPassword } from '@/lib/remembered-password'

interface AuthStore {
  /** Whether the initial auth state has been fetched at least once. */
  initialized: boolean
  isSetup: boolean
  /** 最近一次认证状态拉取失败。登录或初始化成功后即可确认真实状态。 */
  authStateUnavailable: boolean
  isAuthenticated: boolean
  refresh: () => Promise<void>
  login: (password: string, remember?: boolean) => Promise<void>
  setup: (setupToken: string, password: string, remember?: boolean) => Promise<void>
  logout: () => Promise<void>
  expire: () => void
}

export const useAuthStore = create<AuthStore>((set) => ({
  initialized: false,
  isSetup: false,
  authStateUnavailable: false,
  isAuthenticated: false,

  refresh: async () => {
    try {
      const state = await authState()
      set({ ...state, authStateUnavailable: false, initialized: true })
    } catch {
      set({ authStateUnavailable: true, initialized: true })
    }
  },

  login: async (password, remember) => {
    await loginRequest(password)
    if (remember) saveRememberedPassword(password)
    else clearRememberedPassword()
    set({ authStateUnavailable: false, isSetup: true, isAuthenticated: true })
  },

  setup: async (setupToken, password, remember) => {
    await setupAuth(setupToken, password)
    if (remember) saveRememberedPassword(password)
    else clearRememberedPassword()
    set({ authStateUnavailable: false, isSetup: true, isAuthenticated: true })
  },

  logout: async () => {
    try {
      await logoutRequest()
      set({ isAuthenticated: false })
      // 登出后上一会话的残留提示不再有意义，先清掉再清缓存。
      dismissToasts()
      queryClient.clear()
    } finally {
      clearRememberedPassword()
    }
  },

  expire: () => {
    set({ initialized: true, isAuthenticated: false })
    dismissToasts()
    queryClient.clear()
  },
}))
