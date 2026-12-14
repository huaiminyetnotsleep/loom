import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../../lib/query-client'
import { useAuthStore } from '../auth'
import { request, setUnauthorizedHandler } from '../../api/client'

const mocks = vi.hoisted(() => ({
  dismissToasts: vi.fn(),
}))

// app-toast 只封装 sonner；这里替身掉 dismiss，验证登出/过期会清残留提示。
vi.mock('@/components/shared/app-toast', () => ({ dismiss: mocks.dismissToasts }))

beforeEach(() => {
  queryClient.clear()
  useAuthStore.setState({ initialized: true, isSetup: true, isAuthenticated: true })
  setUnauthorizedHandler(() => useAuthStore.getState().expire())
  vi.restoreAllMocks()
  mocks.dismissToasts.mockClear()
})

describe('session state', () => {
  it('clears cached private data after a successful logout', async () => {
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))
    await useAuthStore.getState().logout()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(queryClient.getQueryData(['domains'])).toBeUndefined()
  })

  it('clears auth and cached data on a protected request returning 401', async () => {
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"unauthorized"}', { status: 401 })),
    )
    await expect(request('/api/domains')).rejects.toThrow('unauthorized')
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(queryClient.getQueryData(['domains'])).toBeUndefined()
  })

  it('does not expire an existing session on a failed login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"invalid_credentials"}', { status: 401 })),
    )
    await expect(request('/api/auth/login', { method: 'POST', authExempt: true })).rejects.toThrow(
      'invalid_credentials',
    )
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
  })

  it('marks initialized true even when refresh fails', async () => {
    useAuthStore.setState({ initialized: false, isAuthenticated: false })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')))
    await useAuthStore.getState().refresh()
    expect(useAuthStore.getState().initialized).toBe(true)
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it('dismisses lingering toasts on logout and on session expiry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))
    await useAuthStore.getState().logout()
    expect(mocks.dismissToasts).toHaveBeenCalledTimes(1)

    mocks.dismissToasts.mockClear()
    useAuthStore.getState().expire()
    expect(mocks.dismissToasts).toHaveBeenCalledTimes(1)
  })
})
