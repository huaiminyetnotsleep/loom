import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { AppLayout } from '@/components/layout/AppLayout'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import {
  TABLE_FILL_BODY_CLASS,
  TABLE_FILL_PAGE_CLASS,
  TABLE_FILL_SLOT_CLASS,
  TABLE_STICKY_HEAD_CLASS,
  tableFillsViewport,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '../list-layout'

describe('tableFillsViewport', () => {
  const base = { isError: false, loading: false, total: 0, tableView: true }

  it('fills when the table view has data', () => {
    expect(tableFillsViewport({ ...base, total: 20 })).toBe(true)
    expect(tableFillsViewport({ ...base, total: 1 })).toBe(true)
  })

  it('fills while loading even before the total is known', () => {
    expect(tableFillsViewport({ ...base, loading: true, total: undefined })).toBe(true)
  })

  it('does not fill an empty settled list', () => {
    expect(tableFillsViewport({ ...base, total: 0 })).toBe(false)
    expect(tableFillsViewport({ ...base, total: undefined })).toBe(false)
  })

  it('does not fill the error state regardless of loading or total', () => {
    expect(tableFillsViewport({ ...base, isError: true, loading: true, total: 20 })).toBe(false)
    expect(tableFillsViewport({ ...base, isError: true, total: 20 })).toBe(false)
  })

  it('does not fill outside the table view', () => {
    expect(tableFillsViewport({ ...base, tableView: false, total: 20 })).toBe(false)
    expect(tableFillsViewport({ ...base, tableView: false, loading: true })).toBe(false)
  })
})

describe('fill class names', () => {
  it('computes the page height from the shell variables', () => {
    // 两处尺寸都来自 AppLayout 的单点定义：header 流高度（含底边线，由
    // --loom-header-height 派生）与内容区上下内边距（各减一次）。
    expect(TABLE_FILL_PAGE_CLASS).toContain('var(--loom-header-flow)')
    expect(TABLE_FILL_PAGE_CLASS).toContain('var(--loom-content-padding)')
    // 只在桌面生效。
    expect(TABLE_FILL_PAGE_CLASS).toMatch(/^lg:/)
    expect(TABLE_FILL_PAGE_CLASS).toContain('lg:flex')
    expect(TABLE_FILL_PAGE_CLASS).toContain('lg:flex-col')
  })

  it('keeps the body, slot and sticky head contract', () => {
    expect(TABLE_FILL_BODY_CLASS).toContain('lg:flex-1')
    expect(TABLE_FILL_BODY_CLASS).toContain('lg:min-h-40')
    // 内容容器不再用 min-h-0，窗口特别矮时由 min-h-40 兜底让页面整体滚动。
    expect(TABLE_FILL_BODY_CLASS).not.toContain('lg:min-h-0')
    // 表格槽位不放大（短表按内容收边、分页紧跟表格），但允许收缩并在内部滚动。
    expect(TABLE_FILL_SLOT_CLASS).toContain('lg:flex')
    expect(TABLE_FILL_SLOT_CLASS).toContain('lg:min-h-0')
    expect(TABLE_FILL_SLOT_CLASS).not.toContain('lg:flex-1')
    expect(TABLE_FILL_SLOT_CLASS).not.toContain('lg:min-h-40')
    // 吸顶、不透明背景不变；底线画在单元格的 ::after 伪元素上——折叠边框模式
    // 把单元格边框画在表格网格线上，不会跟着吸顶的单元格走，所以不能再带 border-b。
    expect(TABLE_STICKY_HEAD_CLASS).toContain('sticky top-0')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('bg-background')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:pointer-events-none')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:absolute')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:inset-x-0')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:bottom-0')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:h-px')
    expect(TABLE_STICKY_HEAD_CLASS).toContain('after:bg-border')
    expect(TABLE_STICKY_HEAD_CLASS).toContain("after:content-['']")
    expect(TABLE_STICKY_HEAD_CLASS).not.toContain('border-b')
  })

  it('keeps the fixed actions column classes desktop-only, opaque and width-matched', () => {
    for (const [size, width, scrollPadding] of [
      ['twoActions', 'lg:w-[76px]', 'lg:scroll-pr-[76px]'],
      ['threeActions', 'lg:w-[108px]', 'lg:scroll-pr-[108px]'],
    ] as const) {
      const head = tableStickyActionsHeadClass(size)
      const cell = tableStickyActionsCellClass(size)

      // 表头沿用吸顶类（z-10），在 lg 及以上固定到右侧。
      expect(head).toContain(TABLE_STICKY_HEAD_CLASS)
      expect(head).toContain('lg:right-0')
      // 列体只固定在右侧、层级低于表头，背景完全不透明。
      expect(cell).toContain('lg:sticky')
      expect(cell).toContain('lg:right-0')
      expect(cell).toContain('lg:z-[1]')
      expect(cell).toContain('lg:bg-background')
      expect(cell).toContain(
        'lg:group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
      )
      expect(cell).toContain(
        'lg:group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
      )
      expect(cell).toContain('lg:group-data-[state=selected]/row:bg-muted')
      // 列体与行共用相同的颜色过渡节奏。
      expect(cell).toContain('lg:transition-colors')
      // 左边缘分隔线画在 ::before 上，表头与列体都有，且不占宽度；不额外画纵向边框。
      for (const target of [head, cell]) {
        expect(target).toContain('lg:before:pointer-events-none')
        expect(target).toContain('lg:before:absolute')
        expect(target).toContain('lg:before:inset-y-0')
        expect(target).toContain('lg:before:left-0')
        expect(target).toContain('lg:before:w-px')
        expect(target).toContain('lg:before:bg-border')
        expect(target).toContain("lg:before:content-['']")
        expect(target).not.toContain('border-l')
      }
      // 列体自己用 ::after 画底边线，避免被折叠边框模式下的行边线丢失；最后一行不画。
      expect(cell).toContain('lg:after:pointer-events-none')
      expect(cell).toContain('lg:after:absolute')
      expect(cell).toContain('lg:after:inset-x-0')
      expect(cell).toContain('lg:after:bottom-0')
      expect(cell).toContain('lg:after:h-px')
      expect(cell).toContain('lg:after:bg-border')
      expect(cell).toContain("lg:after:content-['']")
      expect(cell).toContain('lg:group-last/row:after:hidden')
      expect(cell).not.toContain('border-b')
      // 新的固定列类全部带 lg: 前缀，移动端卡片不受影响。
      for (const token of cell.split(' ')) expect(token.startsWith('lg:')).toBe(true)
      for (const token of head.split(' ').filter((t) => t.includes('before:'))) {
        expect(token.startsWith('lg:')).toBe(true)
      }
      // 表头与列体、外框滚动留白三处同宽。
      expect(head).toContain(width)
      expect(cell).toContain(width)
      expect(tableStickyActionsScrollPaddingClass(size)).toBe(scrollPadding)
    }
  })

  it('defines both shell variables on the rendered AppLayout', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const markup = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AppLayout />
          </ThemeProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    )

    // header 流高度由内容高派生（+1px 底边线），不与 header 的 border 脱钩。
    expect(markup).toContain('[--loom-header-height:3.5rem]')
    expect(markup).toContain('[--loom-header-flow:calc(var(--loom-header-height)_+_1px)]')
    expect(markup).toContain('[--loom-content-padding:1.5rem]')
  })
})
