import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../../lib/query-client'
import { readRememberedPassword, saveRememberedPassword } from '../../lib/remembered-password'
import { useAuthStore } from '../auth'
import { request, setUnauthorizedHandler } from '../../api/client'

const mocks = vi.hoisted(() => ({
  dismissToasts: vi.fn(),
}))

// app-toast 只封装 sonner；这里替身掉 dismiss，验证登出/过期会清残留提示。
vi.mock('@/components/shared/app-toast', () => ({ dismiss: mocks.dismissToasts }))

function createStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key)
    },
    setItem: (key, value) => {
      items.set(key, String(value))
    },
  }
}

/** 装上浏览器本地存储，并把「记住密码」的读写指向同一份内存数据。 */
function stubRememberedStorage(initial?: string): Storage {
  const storage = createStorage()
  vi.stubGlobal('window', { localStorage: storage, location: { host: 'loom.test' } })
  if (initial !== undefined) saveRememberedPassword(initial)
  return storage
}

beforeEach(() => {
  queryClient.clear()
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: true,
  })
  setUnauthorizedHandler(() => useAuthStore.getState().expire())
  vi.restoreAllMocks()
  mocks.dismissToasts.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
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
    useAuthStore.setState({
      initialized: false,
      authStateUnavailable: false,
      isAuthenticated: false,
    })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')))
    await useAuthStore.getState().refresh()
    expect(useAuthStore.getState().initialized).toBe(true)
    expect(useAuthStore.getState().authStateUnavailable).toBe(true)
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it('clears authStateUnavailable after refresh succeeds', async () => {
    useAuthStore.setState({
      initialized: false,
      isSetup: false,
      authStateUnavailable: true,
      isAuthenticated: false,
    })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('{"isSetup":true,"isAuthenticated":false}', { status: 200 }),
        ),
    )

    await useAuthStore.getState().refresh()

    expect(useAuthStore.getState().authStateUnavailable).toBe(false)
    expect(useAuthStore.getState().isSetup).toBe(true)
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

describe('auth requests and session epoch', () => {
  const fetchInit = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
    fetchMock.mock.calls[call]?.[1] as RequestInit

  it('sends the normalized browser time zone only when setup is submitted', async () => {
    stubRememberedStorage()
    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        resolvedOptions() {
          return { timeZone: 'Asia/Shanghai' }
        }
      },
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await useAuthStore.getState().setup('setup-token', 's3cret-pass', false)

    const body: unknown = JSON.parse(String(fetchInit(fetchMock).body))
    expect(body).toEqual({
      setupToken: 'setup-token',
      password: 's3cret-pass',
      timeZone: 'Asia/Shanghai',
    })
  })

  it('falls back to UTC in the setup request when the browser zone cannot be recognized', async () => {
    stubRememberedStorage()
    vi.stubGlobal('Intl', {
      DateTimeFormat: class {
        resolvedOptions() {
          return { timeZone: '+08:00' }
        }
      },
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await useAuthStore.getState().setup('setup-token', 's3cret-pass', false)

    expect(JSON.parse(String(fetchInit(fetchMock).body))).toMatchObject({ timeZone: 'UTC' })
  })

  it('never sends a time zone with an ordinary login request', async () => {
    stubRememberedStorage()
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await useAuthStore.getState().login('s3cret-pass', false)

    const body: unknown = JSON.parse(String(fetchInit(fetchMock).body))
    expect(body).toEqual({ password: 's3cret-pass' })
  })

  it('bumps the session epoch on login, setup and authenticated logout/expiry only', async () => {
    stubRememberedStorage()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response('{"ok":true}', { status: 200 })),
    )
    useAuthStore.setState({ sessionEpoch: 3, isAuthenticated: true })

    await useAuthStore.getState().login('s3cret-pass', false)
    expect(useAuthStore.getState().sessionEpoch).toBe(4)

    await useAuthStore.getState().setup('setup-token', 's3cret-pass', false)
    expect(useAuthStore.getState().sessionEpoch).toBe(5)

    await useAuthStore.getState().logout()
    expect(useAuthStore.getState().sessionEpoch).toBe(6)
    expect(useAuthStore.getState().isAuthenticated).toBe(false)

    // 未登录时再次过期不改变代次，但仍维持原有清理行为。
    useAuthStore.getState().expire()
    expect(useAuthStore.getState().sessionEpoch).toBe(6)

    useAuthStore.setState({ isAuthenticated: true })
    useAuthStore.getState().expire()
    expect(useAuthStore.getState().sessionEpoch).toBe(7)
  })

  it('does not bump the session epoch for auth initialization refresh', async () => {
    stubRememberedStorage()
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('{"isSetup":true,"isAuthenticated":true}', { status: 200 }),
        ),
    )
    useAuthStore.setState({ sessionEpoch: 3, isAuthenticated: false })

    await useAuthStore.getState().refresh()

    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(useAuthStore.getState().sessionEpoch).toBe(3)
  })

  it('does not bump the session epoch when logging out while already signed out', async () => {
    stubRememberedStorage()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))
    useAuthStore.setState({ sessionEpoch: 3, isAuthenticated: false })

    await useAuthStore.getState().logout()

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(useAuthStore.getState().sessionEpoch).toBe(3)
  })
})

describe('remembered password', () => {
  it('clears authStateUnavailable after login succeeds', async () => {
    stubRememberedStorage('saved-pass')
    useAuthStore.setState({ authStateUnavailable: true })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))

    await useAuthStore.getState().login('new-pass', true)

    expect(useAuthStore.getState().authStateUnavailable).toBe(false)
  })

  it('clears authStateUnavailable after setup succeeds', async () => {
    stubRememberedStorage()
    useAuthStore.setState({ authStateUnavailable: true })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))

    await useAuthStore.getState().setup('setup-token', 's3cret-pass', true)

    expect(useAuthStore.getState().authStateUnavailable).toBe(false)
  })

  it('keeps the remembered password when a manual login has invalid credentials', async () => {
    stubRememberedStorage('saved-pass')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"invalid_credentials"}', { status: 401 })),
    )

    await expect(useAuthStore.getState().login('typed-pass', false)).rejects.toThrow(
      'invalid_credentials',
    )

    // 手动输入可能是误输；不能因为一次失败就删除可能正确的旧保存值。
    expect(readRememberedPassword()).toBe('saved-pass')
  })

  it('登录勾选「记住密码」时保存密码', async () => {
    stubRememberedStorage()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))

    await useAuthStore.getState().login('s3cret-pass', true)

    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(readRememberedPassword()).toBe('s3cret-pass')
  })

  it('登录未勾选时清除之前保存的密码', async () => {
    const storage = stubRememberedStorage('old-pass')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))

    await useAuthStore.getState().login('new-pass', false)

    expect(storage.getItem('loom.remembered-password')).toBeNull()
  })

  it('初始化设置密码同样遵循勾选状态', async () => {
    stubRememberedStorage()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })))

    await useAuthStore.getState().setup('setup-token', 's3cret-pass', true)

    expect(readRememberedPassword()).toBe('s3cret-pass')
  })

  it('退出登录即使接口失败也清除保存的密码', async () => {
    stubRememberedStorage('saved-pass')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))

    await expect(useAuthStore.getState().logout()).rejects.toThrow('network down')

    expect(readRememberedPassword()).toBeNull()
  })

  it('会话过期不清除保存的密码，供登录表单预填使用', () => {
    stubRememberedStorage('saved-pass')

    useAuthStore.getState().expire()

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(readRememberedPassword()).toBe('saved-pass')
  })
})
