import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { AppLayout } from '@/components/layout/AppLayout'
import { SidebarNav } from '@/components/layout/SidebarNav'

vi.mock('@/components/ui/sheet', async () => {
  const { sheetTestStubs } = await import('@/components/shared/__tests__/sheet-stubs')
  return sheetTestStubs
})

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
  TooltipProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))

vi.mock('@/components/theme/ThemeToggle', () => ({ ThemeToggle: () => null }))
vi.mock('@/components/layout/LogoutButton', () => ({ LogoutButton: () => null }))

function renderNav(pathname: string, collapsed = false) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[pathname]}>
      <SidebarNav collapsed={collapsed} />
    </MemoryRouter>,
  )
}

describe('SidebarNav system group', () => {
  it('shows the system group after management and highlights the operation log entry at /logs', () => {
    const markup = renderNav('/logs')

    expect(markup).toContain('aria-label="主导航"')
    const managementAt = markup.indexOf('>管理</p>')
    const systemAt = markup.indexOf('>系统</p>')
    expect(managementAt).toBeGreaterThan(-1)
    expect(systemAt).toBeGreaterThan(managementAt)
    expect(markup).toContain('href="/logs"')
    expect(markup).toContain('操作日志')
    expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/logs"[^>]*>[\s\S]*?操作日志/)
    expect(markup).not.toMatch(/<a[^>]*aria-current="page"[^>]*href="\/(?:sites|accounts|)"[^>]*>/)
    // 系统分组与上方管理分组有分隔线和间距；管理分组保持在最上方。
    expect(markup).toContain('mt-3 border-t border-sidebar-border/60 pt-2')
  })

  it('leaves the operation log entry unhighlighted on other pages', () => {
    const markup = renderNav('/sites')

    expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/sites"[^>]*>/)
    const logsLink = markup.match(/<a[^>]*href="\/logs"[^>]*>/)?.[0] ?? ''
    expect(logsLink).not.toContain('aria-current')
  })

  it('keeps the system entry reachable and named when the sidebar is collapsed', () => {
    const markup = renderNav('/logs/subroute', true)

    expect(markup).not.toContain('>管理</p>')
    expect(markup).not.toContain('>系统</p>')
    expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*aria-label="操作日志"[^>]*href="\/logs"/)
    expect(markup).toContain('justify-center')
    expect(markup).toContain('data-testid="tooltip-content">操作日志</div>')
  })
})

describe('AppLayout heading for operation logs', () => {
  it('renders the matching header title and outlet for /logs', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/logs']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/logs" element={<div data-testid="logs-page">PAGE</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(markup).toContain(
      '<h1 class="min-w-0 truncate text-sm font-medium tracking-tight text-foreground">操作日志</h1>',
    )
    expect(markup).toContain('href="/logs"')
    expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/logs"[^>]*>[\s\S]*?操作日志/)
    expect(markup).toContain('data-testid="logs-page"')
  })
})
