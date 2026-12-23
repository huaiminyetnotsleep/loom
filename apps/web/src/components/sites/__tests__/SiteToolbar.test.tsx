import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { SiteToolbar } from '../SiteToolbar'
import type { SiteToolbarProps } from '../SiteToolbar'

function renderToolbar(searchInput = '', overrides: Partial<SiteToolbarProps> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <SiteToolbar
        searchInput={searchInput}
        onSearchChange={vi.fn()}
        category={null}
        onCategoryChange={vi.fn()}
        active="all"
        onActiveChange={vi.fn()}
        categories={[]}
        onCreate={vi.fn()}
        view="card"
        onViewChange={vi.fn()}
        desktopLayout={false}
        {...overrides}
      />
    </QueryClientProvider>,
  )
}

describe('SiteToolbar', () => {
  it('exposes accessible names for search, category and status controls', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="site-search"')
    expect(markup).toContain('搜索站点名称、网址或备注')
    expect(markup).toContain('aria-label="分类筛选"')
    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('[&amp;&gt;span]:min-w-0 [&amp;&gt;span]:truncate')
    // 本任务没有排序。下拉选项挂在 Portal 里，静态标记看不到。
    expect(markup).not.toContain('排序')
    expect(markup).not.toContain(' · ')
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    const filled = renderToolbar('example')

    expect(empty).not.toContain('aria-label="清除搜索"')
    expect(filled).toContain('aria-label="清除搜索"')
  })

  it('renders the create-site button', () => {
    const markup = renderToolbar()

    expect(markup).toContain('新建站点')
  })

  it('hides the view switch on narrow screens but keeps the create entry', () => {
    const markup = renderToolbar()

    expect(markup).not.toContain('aria-label="站点视图切换"')
    expect(markup).not.toContain('aria-label="卡片视图"')
    expect(markup).not.toContain('aria-label="表格视图"')
    expect(markup).toContain('新建站点')
  })

  it('renders the desktop view switch right before the create button', () => {
    const markup = renderToolbar('', { desktopLayout: true, view: 'table' })

    const group = markup.indexOf('aria-label="站点视图切换"')
    const tableButton = markup.indexOf('aria-label="表格视图"')
    const createButton = markup.indexOf('新建站点')
    expect(group).toBeGreaterThanOrEqual(0)
    expect(group).toBeLessThan(tableButton)
    expect(tableButton).toBeLessThan(createButton)
    // 切换组与新建按钮同处工具栏右侧，窄屏时不会占用空间；工具栏允许换行避免溢出。
    expect(markup).toContain('flex-wrap')
    expect(markup).toContain('shrink-0')
    expect(markup).toContain('lg:ml-0')
  })

  it('consumes category options passed by the page without rendering its own error row', () => {
    const markup = renderToolbar('', {
      category: '工具',
      categories: [{ name: '工具', count: 2 }],
    })

    // 分类候选由页面统一提供；工具栏只渲染下拉，不再包含加载失败提示行。
    expect(markup).toContain('aria-label="分类筛选"')
    expect(markup).not.toContain('分类列表加载失败')
    expect(markup).not.toContain('分类筛选加载失败')
    expect(markup).not.toContain('role="alert"')
  })
})
