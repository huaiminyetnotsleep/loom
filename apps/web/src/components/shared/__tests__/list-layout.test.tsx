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
