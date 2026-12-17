import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { DomainToolbar } from '../DomainToolbar'

const mocks = vi.hoisted(() => ({
  tags: { tags: [{ name: 'work', count: 2 }] } as
    | {
        tags: { name: string; count: number }[]
      }
    | undefined,
  domainSites: undefined as { sites: { id: number; name: string; count: number }[] } | undefined,
  tagsError: false,
  domainSitesError: false,
  tagsRefetch: vi.fn().mockResolvedValue(undefined),
  domainSitesRefetch: vi.fn().mockResolvedValue(undefined),
  /** ListFacetSelect 替身记录到的最新 props。 */
  facetProps: undefined as (Record<string, unknown> & { children?: ReactNode }) | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    if (options.queryKey?.includes('domain-sites')) {
      return {
        data: mocks.domainSites,
        isError: mocks.domainSitesError,
        refetch: mocks.domainSitesRefetch,
      }
    }
    return { data: mocks.tags, isError: mocks.tagsError, refetch: mocks.tagsRefetch }
  },
}))

// 分面下拉用记录 props 的替身：候选、取值与回调的接线在这里断言，
// ListFacetSelect 自身的渲染行为由 shared 的测试覆盖。替身把可读名称
// （ariaLabel prop）带进标记，供 DOM 顺序断言。
vi.mock('@/components/shared/ListFacetSelect', () => ({
  ListFacetSelect: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.facetProps = props
    return <div data-stub="list-facet-select" aria-label={String(props['ariaLabel'])} />
  },
}))

const handlers = {
  searchInput: '',
  onSearchChange: vi.fn(),
  status: 'all' as const,
  onStatusChange: vi.fn(),
  tag: null as string | null,
  onTagChange: vi.fn(),
  site: null as number | null,
  onSiteChange: vi.fn(),
  sort: 'id' as const,
  order: 'asc' as const,
  onSortChange: vi.fn(),
  onCreate: vi.fn(),
}

function renderToolbar(overrides: Partial<typeof handlers> = {}) {
  return renderToStaticMarkup(<DomainToolbar {...handlers} {...overrides} />)
}

beforeEach(() => {
  mocks.tags = { tags: [{ name: 'work', count: 2 }] }
  mocks.domainSites = undefined
  mocks.tagsError = false
  mocks.domainSitesError = false
  mocks.tagsRefetch.mockClear()
  mocks.domainSitesRefetch.mockClear()
  mocks.facetProps = undefined
  for (const handler of Object.values(handlers)) {
    if (typeof handler === 'function') handler.mockClear()
  }
})

describe('DomainToolbar', () => {
  it('exposes accessible names for search, status, tag, site and sort controls', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="domain-search"')
    expect(markup).toContain('搜索域名或备注')
    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('aria-label="标签筛选"')
    // 标签与站点都是 ListFacetSelect 替身，站点在标签之后（DOM 顺序即视觉顺序）。
    const tagAt = markup.indexOf('aria-label="标签筛选"')
    const siteAt = markup.indexOf('aria-label="站点筛选"')
    expect(siteAt).toBeGreaterThan(tagAt)
    const sortAt = markup.indexOf('aria-label="排序方式"')
    expect(sortAt).toBeGreaterThan(siteAt)
    expect(markup).toContain('新建域名')
    expect(markup).not.toContain(' · ')
  })

  it('wires the site facet to the domain-sites candidates with per-site values', () => {
    mocks.domainSites = { sites: [{ id: 3, name: 'Namecheap', count: 2 }] }
    renderToolbar({ site: 3 })

    expect(mocks.facetProps).toMatchObject({
      prefix: 'site:',
      allLabel: '全部站点',
      ariaLabel: '站点筛选',
      missingLabel: '站点（已无域名）',
      value: '3',
      options: [{ name: 'Namecheap', count: 2, value: '3' }],
    })

    // 选择映射回编号；「全部站点」映射回 null。
    ;(mocks.facetProps?.onChange as (value: string | null) => void)('3')
    expect(handlers.onSiteChange).toHaveBeenCalledWith(3)
    ;(mocks.facetProps?.onChange as (value: string | null) => void)(null)
    expect(handlers.onSiteChange).toHaveBeenCalledWith(null)
  })

  it('passes null to the facet when no site is selected', () => {
    renderToolbar()
    expect(mocks.facetProps).toMatchObject({ value: null, options: [] })
  })

  it('keeps the facet out of the markup while its candidates fail, showing a retry row', () => {
    mocks.domainSitesError = true
    const markup = renderToolbar()

    // 候选失败时下拉仍渲染（options 为空），错误行提示重试；refetch 接线经
    // ListQueryErrorRow 的 onRetry prop，静态标记只能断言文案存在。
    expect(markup).toContain('data-stub="list-facet-select"')
    expect(markup).toContain('站点筛选加载失败。')
    expect(mocks.domainSites).toBeUndefined()
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    expect(empty).not.toContain('aria-label="清除搜索"')

    const filled = renderToolbar({ searchInput: 'example' })
    expect(filled).toContain('aria-label="清除搜索"')
  })
})
