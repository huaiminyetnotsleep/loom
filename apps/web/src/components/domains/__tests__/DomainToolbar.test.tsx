import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { DomainListOrder, DomainListSort } from '@loom/contracts/domains'
import type { DomainStatusFilter } from '../domain-list-query'
import { DomainToolbar } from '../DomainToolbar'

interface CapturedSearchInputProps {
  id?: string
  type?: string
  value?: string
  maxLength?: number
  placeholder?: string
  className?: string
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
}

const mocks = vi.hoisted(() => ({
  facetProps: undefined as (Record<string, unknown> & { children?: ReactNode }) | undefined,
  facets: [] as (Record<string, unknown> & { children?: ReactNode })[],
  searchInput: undefined as CapturedSearchInputProps | undefined,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    mocks.searchInput = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

// Popover 在 SSR 下不会展开浮层，替身直接内联渲染内容以便测试内部筛选控件接线。
vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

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
  onSearchCompositionChange: vi.fn(),
  status: 'all' as DomainStatusFilter,
  onStatusChange: vi.fn(),
  tag: null as string | null,
  onTagChange: vi.fn(),
  site: null as number | null,
  onSiteChange: vi.fn(),
  sort: 'id' as DomainListSort,
  order: 'asc' as DomainListOrder,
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
  it('renders segmented status tabs, search, filter popover button and create action', () => {
    const markup = renderToolbar()

    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('>全部</button>')
    expect(markup).toContain('>即将到期</button>')
    expect(markup).toContain('>已过期</button>')
    expect(markup).toContain('>正常</button>')
    expect(markup).toContain('for="domain-search"')
    expect(markup).toContain('aria-label="筛选"')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="站点筛选"')
    expect(markup).toContain('aria-label="排序方式"')
    expect(markup).toContain('新建域名')
    expect(markup).not.toContain('aria-label="已生效筛选"')
  })

  it('shows active filter chips and count badge when tag, site or custom sort is active', () => {
    const markup = renderToolbar({
      tag: 'prod',
      site: 3,
      sites: [{ id: 3, name: 'Namecheap', count: 2 }],
      sort: 'expires_on',
      order: 'asc',
    })

    expect(markup).toContain('aria-label="筛选，3 项已生效"')
    expect(markup).toContain('aria-label="已生效筛选"')
    expect(markup).toContain('aria-label="移除标签筛选"')
    expect(markup).toContain('aria-label="移除站点筛选"')
    expect(markup).toContain('aria-label="移除排序筛选"')
    expect(markup).toContain('prod')
    expect(markup).toContain('Namecheap')
    expect(markup).toContain('到期日：近 → 远')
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

    ;(mocks.facetProps?.onChange as (value: string | null) => void)('3')
    expect(handlers.onSiteChange).toHaveBeenCalledWith(3)
    ;(mocks.facetProps?.onChange as (value: string | null) => void)(null)
    expect(handlers.onSiteChange).toHaveBeenCalledWith(null)
  })

  it('shows the clear-search action only when there is input', () => {
    expect(renderToolbar()).not.toContain('aria-label="清除搜索"')
    expect(renderToolbar({ searchInput: 'example' })).toContain('aria-label="清除搜索"')
  })

  it('forwards composition boundaries from the search input to onSearchCompositionChange', () => {
    renderToolbar()

    mocks.searchInput?.onCompositionStart?.()
    expect(handlers.onSearchCompositionChange).toHaveBeenLastCalledWith(true)
    mocks.searchInput?.onCompositionEnd?.()
    expect(handlers.onSearchCompositionChange).toHaveBeenLastCalledWith(false)
  })
})
