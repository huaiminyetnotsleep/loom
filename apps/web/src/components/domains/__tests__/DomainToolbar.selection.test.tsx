import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { DomainToolbar } from '../DomainToolbar'

const mocks = vi.hoisted(() => ({
  /** ListFacetSelect 替身按渲染顺序记录的 props（标签、站点两个分面下拉）。 */
  facets: [] as (Record<string, unknown> & { children?: ReactNode })[],
}))

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

vi.mock('@/components/shared/ListFacetSelect', () => ({
  ListFacetSelect: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.facets.push(props)
    return <div data-stub="list-facet-select" aria-label={String(props['ariaLabel'])} />
  },
}))

// 状态与排序仍是 Radix Select：替身展开结构让静态渲染不报错。
vi.mock('@/components/ui/select', () => ({
  Select: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  SelectContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { value: string; children?: ReactNode }) => (
    <div data-value={props.value}>{props.children}</div>
  ),
  SelectTrigger: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  SelectValue: () => null,
}))

beforeEach(() => {
  mocks.facets = []
})

/** 标签筛选的接线（候选、取值前缀与回调映射）在这里断言。 */
describe('tag filter selection', () => {
  it('keeps a tag named all distinct from the all-tags option', () => {
    const onTagChange = vi.fn()
    renderToStaticMarkup(
      <DomainToolbar
        searchInput=""
        onSearchChange={vi.fn()}
        onSearchCompositionChange={vi.fn()}
        status="all"
        onStatusChange={vi.fn()}
        tag="all"
        onTagChange={onTagChange}
        site={null}
        onSiteChange={vi.fn()}
        sort="id"
        order="asc"
        onSortChange={vi.fn()}
        tags={[{ name: 'all', count: 1 }]}
        sites={[]}
        onCreate={vi.fn()}
      />,
    )

    // 标签名恰好叫 all：作为带前缀的选项进入候选，与「全部标签」项取值不同。
    const tagFacet = mocks.facets.find((facet) => facet.prefix === 'tag:')
    expect(tagFacet).toMatchObject({
      prefix: 'tag:',
      ariaLabel: '标签筛选',
      allLabel: '全部标签',
      value: 'all',
      options: [{ name: 'all', count: 1 }],
    })

    // 选「all」标签映射回标签名；选「全部标签」映射回 null。
    ;(tagFacet?.onChange as (value: string | null) => void)('all')
    ;(tagFacet?.onChange as (value: string | null) => void)(null)
    expect(onTagChange.mock.calls).toEqual([['all'], [null]])
  })
})
