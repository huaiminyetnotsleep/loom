import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 自动登录编排带模块级「进行中请求」状态。每个用例前重置模块注册表，
 * 让动态导入拿到全新实例；同一用例内统一动态导入，保证 ApiError 是同一个类。
 */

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

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('window', { localStorage: createStorage(), location: { host: 'loom.test' } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function loadHelper() {
  return import('../remembered-login')
}

describe('shouldAttemptRememberedLogin', () => {
  it('只在已初始化、需登录且有保存密码时尝试', async () => {
    const { shouldAttemptRememberedLogin } = await loadHelper()
    const base = {
      initialized: true,
      isSetup: true,
      authStateUnavailable: false,
      isAuthenticated: false,
      savedPassword: 'saved-pass',
    }

    expect(shouldAttemptRememberedLogin(base)).toBe(true)
    expect(shouldAttemptRememberedLogin({ ...base, initialized: false })).toBe(false)
    expect(shouldAttemptRememberedLogin({ ...base, isSetup: false })).toBe(false)
    expect(
      shouldAttemptRememberedLogin({ ...base, isSetup: false, authStateUnavailable: true }),
    ).toBe(true)
    expect(
      shouldAttemptRememberedLogin({ ...base, savedPassword: null, authStateUnavailable: true }),
    ).toBe(false)
    expect(shouldAttemptRememberedLogin({ ...base, isAuthenticated: true })).toBe(false)
    expect(shouldAttemptRememberedLogin({ ...base, savedPassword: null })).toBe(false)
  })
})

describe('describeRememberedLoginFailure', () => {
  it('密码失效时清掉保存值', async () => {
    const { ApiError } = await import('@/api/client')
    const { describeRememberedLoginFailure } = await loadHelper()

    expect(describeRememberedLoginFailure(new ApiError(401, 'invalid_credentials'))).toEqual({
      message: '保存的密码已失效，请重新输入',
      clearPassword: true,
    })
  })

  it('锁定或网络错误时保留保存值，只提示原因', async () => {
    const { ApiError } = await import('@/api/client')
    const { describeRememberedLoginFailure } = await loadHelper()

    expect(describeRememberedLoginFailure(new ApiError(429, 'locked_out'))).toEqual({
      message: '登录尝试过多，请稍后再试',
      clearPassword: false,
    })
    expect(describeRememberedLoginFailure(new Error('network down'))).toEqual({
      message: '自动登录失败，请手动登录',
      clearPassword: false,
    })
  })
})

describe('loginWithRememberedPassword', () => {
  it('成功时带着 remember=true 登录，并保留保存的密码', async () => {
    const { saveRememberedPassword, readRememberedPassword } =
      await import('../remembered-password')
    saveRememberedPassword('saved-pass')
    const { loginWithRememberedPassword } = await loadHelper()
    const login = vi.fn().mockResolvedValue(undefined)

    await expect(loginWithRememberedPassword('saved-pass', login)).resolves.toEqual({
      status: 'success',
    })
    expect(login).toHaveBeenCalledWith('saved-pass', true)
    expect(readRememberedPassword()).toBe('saved-pass')
  })

  it('密码失效时清除保存值并返回提示', async () => {
    const { ApiError } = await import('@/api/client')
    const { saveRememberedPassword, readRememberedPassword } =
      await import('../remembered-password')
    saveRememberedPassword('stale-pass')
    const { loginWithRememberedPassword } = await loadHelper()
    const login = vi.fn().mockRejectedValue(new ApiError(401, 'invalid_credentials'))

    await expect(loginWithRememberedPassword('stale-pass', login)).resolves.toEqual({
      status: 'failed',
      message: '保存的密码已失效，请重新输入',
    })
    expect(readRememberedPassword()).toBeNull()
  })

  it('锁定或网络错误时保留保存值', async () => {
    const { ApiError } = await import('@/api/client')
    const { saveRememberedPassword, readRememberedPassword } =
      await import('../remembered-password')
    saveRememberedPassword('saved-pass')
    const { loginWithRememberedPassword } = await loadHelper()

    await loginWithRememberedPassword(
      'saved-pass',
      vi.fn().mockRejectedValue(new ApiError(429, 'locked_out')),
    )
    expect(readRememberedPassword()).toBe('saved-pass')

    await loginWithRememberedPassword('saved-pass', vi.fn().mockRejectedValue(new Error('offline')))
    expect(readRememberedPassword()).toBe('saved-pass')
  })

  it('进行中的请求只发一次，结束后新的挂载可以重新尝试', async () => {
    const { loginWithRememberedPassword } = await loadHelper()
    let resolveFirst!: () => void
    const login = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve
        }),
    )

    const first = loginWithRememberedPassword('saved-pass', login)
    expect(loginWithRememberedPassword('saved-pass', login)).toBe(first)

    resolveFirst()
    await expect(first).resolves.toEqual({ status: 'success' })
    expect(login).toHaveBeenCalledTimes(1)

    const loginAgain = vi.fn().mockResolvedValue(undefined)
    await loginWithRememberedPassword('saved-pass', loginAgain)
    expect(loginAgain).toHaveBeenCalledTimes(1)
  })
})
