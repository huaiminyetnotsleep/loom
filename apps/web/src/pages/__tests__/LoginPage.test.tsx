import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoginPage from '../LoginPage'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import { saveRememberedPassword } from '@/lib/remembered-password'

const mocks = vi.hoisted(() => ({
  auth: {
    initialized: false,
    isSetup: false,
    authStateUnavailable: false,
    isAuthenticated: false,
    login: vi.fn(),
    setup: vi.fn(),
  },
}))

// zustand v5 服务端渲染读 getInitialState，测试里的 setState 驱动不了 SSR 输出；
// 沿用页面测试惯例替换为可注入状态的替身，形态与真实 store 一致。
vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector?: (state: typeof mocks.auth) => unknown) =>
    selector ? selector(mocks.auth) : mocks.auth,
}))

/** 与 stores/auth.ts 的初始状态保持一致，测试后整体还原。 */
const initialAuth = { ...mocks.auth }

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
  vi.stubGlobal('window', { localStorage: createStorage(), location: { host: 'loom.test' } })
  mocks.auth.initialized = true
  mocks.auth.login.mockClear()
  mocks.auth.setup.mockClear()
})

afterEach(() => {
  Object.assign(mocks.auth, initialAuth)
  vi.unstubAllGlobals()
})

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

describe('LoginPage', () => {
  it('登录模式：背景装饰、主题切换、品牌头与登录表单齐全', () => {
    mocks.auth.isSetup = true
    const markup = renderPage()

    expect(markup).toContain('min-h-dvh')
    expect(markup).toContain('pointer-events-none')
    expect(markup).toContain('aria-label="切换主题"')
    expect(markup).toContain('data-login-brand-icon')
    expect(markup).toContain('relative z-10')
    expect(markup).toContain('>Loom</h1>')
    expect(markup).toContain('域名到期管理')
    expect(markup).toContain('登录 Loom')
    expect(markup).toContain('id="password"')
    expect(markup).not.toContain('id="setup-token"')
    expect(markup).not.toContain('id="confirm"')
  })

  it('认证状态未就绪时不渲染表单，交给全局加载遮罩', () => {
    mocks.auth.initialized = false
    mocks.auth.isSetup = true
    const markup = renderPage()

    expect(markup).toBe('')
  })

  it('初始化模式：展示初始化令牌与确认密码字段', () => {
    mocks.auth.isSetup = false
    const markup = renderPage()

    expect(markup).toContain('min-h-dvh')
    expect(markup).toContain('aria-label="切换主题"')
    expect(markup).toContain('>Loom</h1>')
    expect(markup).toContain('设置管理员密码')
    expect(markup).toContain('id="setup-token"')
    expect(markup).toContain('id="password"')
    expect(markup).toContain('id="confirm"')
    expect(markup).toContain('设置密码并进入')
  })

  it('会话已过期且有保存的密码时，直接显示预填并默认勾选的登录表单，等待用户提交', () => {
    mocks.auth.isSetup = true
    mocks.auth.isAuthenticated = false
    saveRememberedPassword('saved-pass')

    // SSR 不执行 effect，运行时不会自动发起登录请求由浏览器验收覆盖；
    // 这里锁定页面直接露出预填表单，而不是停在加载态或自动跳转。
    const markup = renderPage()
    const submit = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? ''

    expect(markup).toContain('登录 Loom')
    expect(markup).toContain('value="saved-pass"')
    expect(markup).toContain('aria-checked="true"')
    expect(markup).toContain('记住密码')
    expect(submit).not.toMatch(/\sdisabled(?:\s|>|=)/)
  })

  it('认证状态不可用且有保存密码时，显示预填的登录表单而不是初始化表单', () => {
    mocks.auth.isSetup = false
    mocks.auth.authStateUnavailable = true
    mocks.auth.isAuthenticated = false
    saveRememberedPassword('saved-pass')

    const markup = renderPage()

    expect(markup).toContain('登录 Loom')
    expect(markup).toContain('value="saved-pass"')
    expect(markup).toContain('aria-checked="true"')
    expect(markup).not.toContain('id="setup-token"')
    expect(markup).not.toContain('设置管理员密码')
    expect(markup).not.toContain('设置密码并进入')
  })

  it('认证状态不可用且没有保存密码时，保持初始化表单', () => {
    mocks.auth.isSetup = false
    mocks.auth.authStateUnavailable = true
    mocks.auth.isAuthenticated = false

    const markup = renderPage()

    expect(markup).toContain('设置管理员密码')
    expect(markup).toContain('id="setup-token"')
    expect(markup).not.toContain('登录 Loom')
  })

  it('认证状态不可用且已认证时，按登录表单渲染而不是 setup 表单', () => {
    mocks.auth.isSetup = false
    mocks.auth.authStateUnavailable = true
    mocks.auth.isAuthenticated = true
    saveRememberedPassword('saved-pass')

    const markup = renderPage()

    expect(markup).toContain('登录 Loom')
    expect(markup).not.toContain('id="setup-token"')
    expect(markup).not.toContain('id="confirm"')
    expect(markup).not.toContain('设置密码并进入')
  })

  it('没有保存的密码时直接渲染登录表单，不预填也不默认勾选', () => {
    mocks.auth.isSetup = true
    mocks.auth.isAuthenticated = false

    const markup = renderPage()

    expect(markup).toContain('登录 Loom')
    expect(markup).toContain('aria-checked="false"')
    expect(markup).not.toContain('密码会保存在此浏览器的本地存储中')
  })
})
