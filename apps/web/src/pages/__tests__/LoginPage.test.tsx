import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoginPage from '../LoginPage'
import { ThemeProvider } from '@/components/theme/ThemeProvider'

const mocks = vi.hoisted(() => ({
  auth: {
    initialized: false,
    isSetup: false,
    isAuthenticated: false,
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

beforeEach(() => {
  mocks.auth.initialized = true
})

afterEach(() => {
  Object.assign(mocks.auth, initialAuth)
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
})
