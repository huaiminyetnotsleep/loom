import { create } from 'zustand'
import { authState, login as loginRequest, logout as logoutRequest, setupAuth } from '@/api/auth'
import { dismiss as dismissToasts } from '@/components/shared/app-toast'
import { queryClient } from '@/lib/query-client'
import { detectSetupTimeZone } from '@/lib/browser-time-zone'
import { clearRememberedPassword, saveRememberedPassword } from '@/lib/remembered-password'
import {
  cancelOtherEpochSystemSettingsRequests,
  registerSystemSettingsSessionReader,
  systemSettingsQueryKey,
} from '@/lib/system-settings-session'

interface AuthStore {
  /** Whether the initial auth state has been fetched at least once. */
  initialized: boolean
  isSetup: boolean
  /** 最近一次认证状态拉取失败。登录或初始化成功后即可确认真实状态。 */
  authStateUnavailable: boolean
  isAuthenticated: boolean
  /** 会话代次：登录、初始化设置，以及已登录会话的登出或过期时递增，用于丢弃跨会话的迟到响应。 */
  sessionEpoch: number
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
  sessionEpoch: 0,

  refresh: async () => {
    try {
      const state = await authState()
      // 初始化拉取只同步当前会话状态，不代表切换会话，不改 sessionEpoch。
      set({
        ...state,
        authStateUnavailable: false,
        initialized: true,
      })
    } catch {
      set({ authStateUnavailable: true, initialized: true })
    }
  },

  login: async (password, remember) => {
    await loginRequest(password)
    if (remember) saveRememberedPassword(password)
    else clearRememberedPassword()
    set((previous) => ({
      authStateUnavailable: false,
      isSetup: true,
      isAuthenticated: true,
      sessionEpoch: previous.sessionEpoch + 1,
    }))
    // 新会话不继承旧会话的系统设置缓存、错误记忆与在途请求；只精确清理系统设置，保留其他查询缓存。
    queryClient.removeQueries({ queryKey: systemSettingsQueryKey, exact: true })
    cancelOtherEpochSystemSettingsRequests(useAuthStore.getState().sessionEpoch)
  },

  setup: async (setupToken, password, remember) => {
    // 仅在首次初始化提交时读取一次浏览器时区；无法识别时由契约回退为 UTC。
    const timeZone = detectSetupTimeZone()
    await setupAuth(setupToken, password, timeZone)
    if (remember) saveRememberedPassword(password)
    else clearRememberedPassword()
    set((previous) => ({
      authStateUnavailable: false,
      isSetup: true,
      isAuthenticated: true,
      sessionEpoch: previous.sessionEpoch + 1,
    }))
    queryClient.removeQueries({ queryKey: systemSettingsQueryKey, exact: true })
    cancelOtherEpochSystemSettingsRequests(useAuthStore.getState().sessionEpoch)
  },

  logout: async () => {
    try {
      await logoutRequest()
      set((previous) => ({
        isAuthenticated: false,
        sessionEpoch: previous.isAuthenticated ? previous.sessionEpoch + 1 : previous.sessionEpoch,
      }))
      cancelOtherEpochSystemSettingsRequests(useAuthStore.getState().sessionEpoch)
      // 登出后上一会话的残留提示不再有意义，先清掉再清缓存。
      dismissToasts()
      queryClient.clear()
    } finally {
      clearRememberedPassword()
    }
  },

  expire: () => {
    set((previous) => ({
      initialized: true,
      isAuthenticated: false,
      sessionEpoch: previous.isAuthenticated ? previous.sessionEpoch + 1 : previous.sessionEpoch,
    }))
    cancelOtherEpochSystemSettingsRequests(useAuthStore.getState().sessionEpoch)
    dismissToasts()
    queryClient.clear()
  },
}))

registerSystemSettingsSessionReader(() => {
  const { isAuthenticated, sessionEpoch } = useAuthStore.getState()
  return { epoch: sessionEpoch, isAuthenticated }
})
