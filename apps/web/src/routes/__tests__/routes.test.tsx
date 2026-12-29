import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet } from 'react-router'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../index'

// zustand 的 hook 在服务端渲染取 getInitialState，真实 store 无法表达已登录；
// 这里只关注路由接线，认证门控用固定返回值模拟。
const mocks = vi.hoisted(() => ({
  auth: { initialized: true, isAuthenticated: true },
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => mocks.auth,
}))

vi.mock('@/components/layout/AppLayout', () => ({
  // 真实布局通过 <Outlet /> 渲染子路由；mock 里 children 恒为空，须同样渲染 Outlet。
  AppLayout: () => (
    <div data-testid="layout">
      <Outlet />
    </div>
  ),
}))
// 系统设置门控单独有单测；路由测试只验证受保护路由的挂载与门控接线。
vi.mock('@/components/system-settings/SystemSettingsGate', () => ({
  SystemSettingsGate: ({ children }: { children?: ReactNode }) => (
    <div data-testid="system-settings-gate">{children}</div>
  ),
}))
vi.mock('@/pages/DomainsPage', () => ({ default: () => <div data-testid="domains-page" /> }))
vi.mock('@/pages/SitesPage', () => ({ default: () => <div data-testid="sites-page" /> }))
vi.mock('@/pages/AccountsPage', () => ({ default: () => <div data-testid="accounts-page" /> }))
vi.mock('@/pages/OperationLogsPage', () => ({
  default: () => <div data-testid="operation-logs-page" />,
}))
vi.mock('@/pages/TaskLogsPage', () => ({
  default: () => <div data-testid="task-logs-page" />,
}))
vi.mock('@/pages/NotificationsPage', () => ({
  default: () => <div data-testid="notifications-page" />,
}))
vi.mock('@/pages/SystemSettingsPage', () => ({
  default: () => <div data-testid="system-settings-page" />,
}))
vi.mock('@/pages/LoginPage', () => ({ default: () => <div data-testid="login-page" /> }))

function renderAt(path: string) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('AppRoutes', () => {
  beforeEach(() => {
    mocks.auth = { initialized: true, isAuthenticated: true }
  })

  it('renders the accounts page inside the authed layout at /accounts', () => {
    const markup = renderAt('/accounts')

    expect(markup).toContain('data-testid="layout"')
    expect(markup).toContain('data-testid="accounts-page"')
    expect(markup).not.toContain('data-testid="sites-page"')
  })

  it('renders the notification settings page inside the authed layout at /notifications', () => {
    const markup = renderAt('/notifications')

    expect(markup).toContain('data-testid="layout"')
    expect(markup).toContain('data-testid="notifications-page"')
    expect(markup).not.toContain('data-testid="operation-logs-page"')
  })

  it('renders the operation logs page inside the authed layout at /logs', () => {
    const markup = renderAt('/logs')

    expect(markup).toContain('data-testid="layout"')
    expect(markup).toContain('data-testid="operation-logs-page"')
    expect(markup).not.toContain('data-testid="accounts-page"')
  })

  it('renders the task logs page inside the authed layout at /task-logs', () => {
    const markup = renderAt('/task-logs')

    expect(markup).toContain('data-testid="layout"')
    expect(markup).toContain('data-testid="system-settings-gate"')
    expect(markup).toContain('data-testid="task-logs-page"')
    expect(markup).not.toContain('data-testid="operation-logs-page"')
  })

  it('renders the login route outside the authed layout and system settings gate', () => {
    const markup = renderAt('/login')

    expect(markup).toContain('data-testid="login-page"')
    expect(markup).not.toContain('data-testid="layout"')
    expect(markup).not.toContain('data-testid="system-settings-gate"')
  })

  it('renders the system settings page inside the authed layout and gate at /system-settings', () => {
    const markup = renderAt('/system-settings')

    expect(markup).toContain('data-testid="layout"')
    expect(markup).toContain('data-testid="system-settings-gate"')
    expect(markup).toContain('data-testid="system-settings-page"')
    expect(markup).not.toContain('data-testid="domains-page"')
  })

  it('never mounts the system settings page for unauthenticated visitors', () => {
    mocks.auth = { initialized: true, isAuthenticated: false }

    const markup = renderAt('/system-settings')

    expect(markup).not.toContain('data-testid="system-settings-gate"')
    expect(markup).not.toContain('data-testid="system-settings-page"')
    expect(markup).not.toContain('data-testid="layout"')
  })

  it('never mounts the accounts page for unauthenticated visitors', () => {
    mocks.auth = { initialized: true, isAuthenticated: false }

    // 跳转由 <Navigate> 的 effect 完成，静态渲染看不到目标页；
    // 这里验证的是门控本身：账号页与布局都不会出现在标记里。
    const markup = renderAt('/accounts')

    expect(markup).not.toContain('data-testid="accounts-page"')
    expect(markup).not.toContain('data-testid="layout"')
  })

  it('never mounts the notifications page for unauthenticated visitors', () => {
    mocks.auth = { initialized: true, isAuthenticated: false }

    const markup = renderAt('/notifications')

    expect(markup).not.toContain('data-testid="notifications-page"')
    expect(markup).not.toContain('data-testid="layout"')
  })

  it('never mounts the operation logs page for unauthenticated visitors', () => {
    mocks.auth = { initialized: true, isAuthenticated: false }

    const markup = renderAt('/logs')

    expect(markup).not.toContain('data-testid="operation-logs-page"')
    expect(markup).not.toContain('data-testid="layout"')
  })

  it('never mounts the task logs page for unauthenticated visitors', () => {
    mocks.auth = { initialized: true, isAuthenticated: false }

    const markup = renderAt('/task-logs')

    expect(markup).not.toContain('data-testid="task-logs-page"')
    expect(markup).not.toContain('data-testid="layout"')
  })

  it('never mounts a managed page for unknown paths (fallback redirect)', () => {
    const markup = renderAt('/no-such-page')

    expect(markup).not.toContain('data-testid="accounts-page"')
    expect(markup).not.toContain('data-testid="sites-page"')
    expect(markup).not.toContain('data-testid="domains-page"')
  })
})
