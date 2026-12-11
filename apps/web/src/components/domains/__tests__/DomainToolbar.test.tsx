import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { DomainToolbar } from '../DomainToolbar'

function renderToolbar() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <DomainToolbar
        searchInput=""
        onSearchChange={vi.fn()}
        status="all"
        onStatusChange={vi.fn()}
        tag={null}
        onTagChange={vi.fn()}
        sort="id"
        order="asc"
        onSortChange={vi.fn()}
        onCreate={vi.fn()}
      />
    </QueryClientProvider>,
  )
}

describe('DomainToolbar', () => {
  it('exposes accessible names for search, status and sort controls', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="domain-search"')
    expect(markup).toContain('搜索域名或备注')
    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('[&amp;&gt;span]:min-w-0 [&amp;&gt;span]:truncate')
    expect(markup).toContain('aria-label="排序方式"')
    expect(markup).toContain('新建域名')
    expect(markup).not.toContain(' · ')
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const filled = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <DomainToolbar
          searchInput="example"
          onSearchChange={vi.fn()}
          status="all"
          onStatusChange={vi.fn()}
          tag={null}
          onTagChange={vi.fn()}
          sort="id"
          order="asc"
          onSortChange={vi.fn()}
          onCreate={vi.fn()}
        />
      </QueryClientProvider>,
    )

    expect(empty).not.toContain('aria-label="清除搜索"')
    expect(filled).toContain('aria-label="清除搜索"')
  })
})
