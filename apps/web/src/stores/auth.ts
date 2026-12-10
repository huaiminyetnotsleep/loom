import { create } from 'zustand'
import { authState, login as loginRequest, logout as logoutRequest, setupAuth } from '@/api/auth'
import { queryClient } from '@/lib/query-client'

interface AuthStore {
  /** Whether the initial auth state has been fetched at least once. */
  initialized: boolean
  isSetup: boolean
  isAuthenticated: boolean
  refresh: () => Promise<void>
  login: (password: string) => Promise<void>
  setup: (setupToken: string, password: string) => Promise<void>
  logout: () => Promise<void>
  expire: () => void
}

export const useAuthStore = create<AuthStore>((set) => ({
  initialized: false,
  isSetup: false,
  isAuthenticated: false,

  refresh: async () => {
    try {
      const state = await authState()
      set({ ...state, initialized: true })
    } catch {
      set({ initialized: true })
    }
  },

  login: async (password) => {
    await loginRequest(password)
    set({ isSetup: true, isAuthenticated: true })
  },

  setup: async (setupToken, password) => {
    await setupAuth(setupToken, password)
    set({ isSetup: true, isAuthenticated: true })
  },

  logout: async () => {
    await logoutRequest()
    set({ isAuthenticated: false })
    queryClient.clear()
  },

  expire: () => {
    set({ initialized: true, isAuthenticated: false })
    queryClient.clear()
  },
}))
