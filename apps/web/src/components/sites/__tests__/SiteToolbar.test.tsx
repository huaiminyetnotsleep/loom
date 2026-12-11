import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { SiteToolbar } from '../SiteToolbar'

function renderToolbar(searchInput = '') {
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
        onCreate={vi.fn()}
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
})
