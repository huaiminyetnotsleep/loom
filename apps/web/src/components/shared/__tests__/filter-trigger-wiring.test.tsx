import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode, RefObject } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountToolbar } from '@/components/accounts/AccountToolbar'
import { DomainToolbar } from '@/components/domains/DomainToolbar'
import { SiteToolbar } from '@/components/sites/SiteToolbar'

interface MockProps {
  children?: ReactNode
  [key: string]: unknown
}

const captured = vi.hoisted(() => ({
  popovers: [] as MockProps[],
  chips: [] as MockProps[],
  facets: [] as MockProps[],
}))

vi.mock('@/components/shared/ListFilterPopover', () => ({
  ListFilterPopover: (props: MockProps) => {
    captured.popovers.push(props)
    return <div data-stub="filter-popover">{props.children}</div>
  },
}))
vi.mock('@/components/shared/ListFilterChips', () => ({
  ListFilterChips: (props: MockProps) => {
    captured.chips.push(props)
    return null
  },
}))
vi.mock('@/components/shared/ListFacetSelect', () => ({
  ListFacetSelect: (props: MockProps) => {
    captured.facets.push(props)
    return <div data-stub="facet" aria-label={String(props['ariaLabel'])} />
  },
}))
vi.mock('@/components/sites/SiteViewToggle', () => ({ SiteViewToggle: () => null }))
vi.mock('@/components/ui/select', () => ({
  Select: (props: MockProps) => <div>{props.children}</div>,
  SelectContent: (props: MockProps) => <div>{props.children}</div>,
  SelectItem: (props: MockProps) => <div>{props.children}</div>,
  SelectTrigger: (props: MockProps) => <div>{props.children}</div>,
  SelectValue: () => null,
}))

const filterTriggerRef: RefObject<HTMLButtonElement | null> = { current: null }

beforeEach(() => {
  captured.popovers = []
  captured.chips = []
  captured.facets = []
})

describe('filter trigger ref wiring', () => {
  it('connects the email filter focus ref to the persistent popover trigger and chip fallback', () => {
    renderToStaticMarkup(
      <AccountToolbar
        searchInput=""
        onSearchChange={vi.fn()}
        onSearchCompositionChange={vi.fn()}
        tag={null}
        onTagChange={vi.fn()}
        site={null}
        onSiteChange={vi.fn()}
        email={null}
        onEmailChange={vi.fn()}
        active="all"
        onActiveChange={vi.fn()}
        tags={[]}
        sites={[]}
        emails={[]}
        sitesLoaded={false}
        emailsLoaded={false}
        onCreate={vi.fn()}
        filterTriggerRef={filterTriggerRef}
      />,
    )

    expect(captured.popovers.at(-1)?.triggerRef).toBe(filterTriggerRef)
    expect(captured.chips.at(-1)?.fallbackFocusRef).toBe(filterTriggerRef)
    // 邮箱筛选下拉在关闭的浮层里未挂载，不能再把页面回焦目标系在它身上。
    expect(captured.facets.find((facet) => facet.ariaLabel === '邮箱筛选')?.triggerRef).toBe(
      undefined,
    )
  })

  it('gives the site toolbar one persistent filter ref for popover trigger and chips fallback', () => {
    renderToStaticMarkup(
      <SiteToolbar
        searchInput=""
        onSearchChange={vi.fn()}
        onSearchCompositionChange={vi.fn()}
        category={null}
        onCategoryChange={vi.fn()}
        active="all"
        onActiveChange={vi.fn()}
        categories={[]}
        onCreate={vi.fn()}
        view="card"
        onViewChange={vi.fn()}
        desktopLayout={false}
      />,
    )

    const triggerRef = captured.popovers.at(-1)?.triggerRef
    expect(triggerRef).toBeDefined()
    expect(captured.chips.at(-1)?.fallbackFocusRef).toBe(triggerRef)
    expect(captured.facets.find((facet) => facet.ariaLabel === '分类筛选')?.triggerRef).toBe(
      undefined,
    )
  })

  it('gives the domain toolbar one persistent filter ref for popover trigger and chips fallback', () => {
    renderToStaticMarkup(
      <DomainToolbar
        searchInput=""
        onSearchChange={vi.fn()}
        onSearchCompositionChange={vi.fn()}
        status="all"
        onStatusChange={vi.fn()}
        tag={null}
        onTagChange={vi.fn()}
        site={null}
        onSiteChange={vi.fn()}
        sort="id"
        order="asc"
        onSortChange={vi.fn()}
        tags={[]}
        sites={[]}
        onCreate={vi.fn()}
      />,
    )

    const triggerRef = captured.popovers.at(-1)?.triggerRef
    expect(triggerRef).toBeDefined()
    expect(captured.chips.at(-1)?.fallbackFocusRef).toBe(triggerRef)
    expect(captured.facets.every((facet) => facet.triggerRef === undefined)).toBe(true)
  })
})
