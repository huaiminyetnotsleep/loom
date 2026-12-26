import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { SiteToolbar } from '../SiteToolbar'
import type { SiteToolbarProps } from '../SiteToolbar'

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

const captured = vi.hoisted(() => ({
  searchInput: undefined as CapturedSearchInputProps | undefined,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    captured.searchInput = props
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

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

function renderToolbar(searchInput = '', overrides: Partial<SiteToolbarProps> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <SiteToolbar
        searchInput={searchInput}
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
        {...overrides}
      />
    </QueryClientProvider>,
  )
}

describe('SiteToolbar', () => {
  it('renders unified segmented status tabs, search, filter popover and create button', () => {
    const markup = renderToolbar()

    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('>全部</button>')
    expect(markup).toContain('>启用</button>')
    expect(markup).toContain('>已停用</button>')
    expect(markup).toContain('for="site-search"')
    expect(markup).toContain('aria-label="筛选"')
    expect(markup).toContain('aria-label="分类筛选"')
    expect(markup).toContain('新建站点')
    expect(markup).not.toContain('aria-label="已生效筛选"')
  })

  it('shows active category chip and badge count when category filter is set', () => {
    const markup = renderToolbar('', {
      category: '工具',
      categories: [{ name: '工具', count: 2 }],
    })

    expect(markup).toContain('aria-label="筛选，1 项已生效"')
    expect(markup).toContain('aria-label="移除分类筛选"')
    expect(markup).toContain('工具')
    expect(markup).toContain('清除筛选')
  })

  it('shows the clear-search action only when there is input', () => {
    expect(renderToolbar()).not.toContain('aria-label="清除搜索"')
    expect(renderToolbar('example')).toContain('aria-label="清除搜索"')
  })

  it('hides the view switch on narrow screens and renders it before create on desktop', () => {
    const mobile = renderToolbar()
    expect(mobile).not.toContain('aria-label="站点视图切换"')

    const desktop = renderToolbar('', { desktopLayout: true, view: 'table' })
    const group = desktop.indexOf('aria-label="站点视图切换"')
    const createButton = desktop.indexOf('新建站点')
    expect(group).toBeGreaterThanOrEqual(0)
    expect(group).toBeLessThan(createButton)
  })

  it('forwards composition boundaries from the search input to onSearchCompositionChange', () => {
    const onSearchCompositionChange = vi.fn<(composing: boolean) => void>()
    renderToolbar('', { onSearchCompositionChange })

    captured.searchInput?.onCompositionStart?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(true)
    captured.searchInput?.onCompositionEnd?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(false)
  })
})
