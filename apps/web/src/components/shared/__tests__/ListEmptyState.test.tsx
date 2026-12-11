import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Globe, SearchX } from 'lucide-react'
import { ListEmptyState } from '../ListEmptyState'

const baseProps = {
  emptyIcon: Globe,
  emptyTitle: '还没有内容',
  emptyDescription: '先添加第一条',
  filteredIcon: SearchX,
  filteredTitle: '没有符合条件的内容',
  filteredDescription: '换个条件再试试',
}

describe('ListEmptyState', () => {
  it('renders the empty state with icon, title and description', () => {
    const markup = renderToStaticMarkup(<ListEmptyState filtered={false} {...baseProps} />)

    expect(markup).toContain('还没有内容')
    expect(markup).toContain('先添加第一条')
    expect(markup).toContain('size-8 text-muted-foreground/50')
    expect(markup).not.toContain('清除筛选')
    expect(markup).not.toContain('没有符合条件的内容')
  })

  it('renders the filtered state with a clear-filters action when provided', () => {
    const withAction = renderToStaticMarkup(
      <ListEmptyState filtered onClearFilters={vi.fn()} {...baseProps} />,
    )
    const withoutAction = renderToStaticMarkup(<ListEmptyState filtered {...baseProps} />)

    expect(withAction).toContain('没有符合条件的内容')
    expect(withAction).toContain('换个条件再试试')
    expect(withAction).toContain('清除筛选')
    expect(withoutAction).not.toContain('清除筛选')
    expect(withoutAction).not.toContain('还没有内容')
  })

  it('appends the caller-provided className to the container', () => {
    // cn/tailwind-merge 会用调用方的 min-h-36 覆盖默认的 min-h-40。
    const markup = renderToStaticMarkup(
      <ListEmptyState filtered={false} className="min-h-36 py-6" {...baseProps} />,
    )

    expect(markup).toContain('min-h-36')
    expect(markup).not.toContain('min-h-40')
    expect(markup).toContain('flex flex-col')
  })
})
