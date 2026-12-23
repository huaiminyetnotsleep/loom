import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { DomainToolbar } from '../DomainToolbar'

const mocks = vi.hoisted(() => ({
  /** ListFacetSelect 替身记录到的最新 props。 */
  facetProps: undefined as (Record<string, unknown> & { children?: ReactNode }) | undefined,
  /** 渲染顺序里收到的两个分面下拉 props：标签在前、站点在后。 */
  facets: [] as (Record<string, unknown> & { children?: ReactNode })[],
}))

// 分面下拉用记录 props 的替身：候选、取值与回调的接线在这里断言，
// ListFacetSelect 自身的渲染行为由 shared 的测试覆盖。替身把可读名称
// （ariaLabel prop）带进标记，供 DOM 顺序断言。
vi.mock('@/components/shared/ListFacetSelect', () => ({
  ListFacetSelect: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.facetProps = props
    mocks.facets.push(props)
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
  tags: [{ name: 'work', count: 2 }] as { name: string; count: number }[],
  sites: [] as { id: number; name: string; count: number }[],
  onCreate: vi.fn(),
}

function renderToolbar(overrides: Partial<typeof handlers> = {}) {
  return renderToStaticMarkup(<DomainToolbar {...handlers} {...overrides} />)
}

beforeEach(() => {
  mocks.facetProps = undefined
  mocks.facets = []
  handlers.tags = [{ name: 'work', count: 2 }]
  handlers.sites = []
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

  it('wires the tag facet to the tags prop', () => {
    renderToolbar({ tags: [{ name: 'all', count: 1 }] })

    const tagFacet = mocks.facets.find((facet) => facet.prefix === 'tag:')
    expect(tagFacet).toMatchObject({
      prefix: 'tag:',
      allLabel: '全部标签',
      ariaLabel: '标签筛选',
      options: [{ name: 'all', count: 1 }],
    })
  })

  it('wires the site facet to the sites prop with per-site values', () => {
    renderToolbar({
      site: 3,
      sites: [{ id: 3, name: 'Namecheap', count: 2 }],
    })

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

  it('does not render candidate error rows or alerts inside the toolbar', () => {
    const markup = renderToolbar({ tags: [], sites: [] })

    // 候选缺失只影响选项列表；错误提示由页面在工具栏外统一展示。
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="站点筛选"')
    expect(markup).not.toContain('role="alert"')
    expect(markup).not.toContain('加载失败')
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    expect(empty).not.toContain('aria-label="清除搜索"')

    const filled = renderToolbar({ searchInput: 'example' })
    expect(filled).toContain('aria-label="清除搜索"')
  })
})
