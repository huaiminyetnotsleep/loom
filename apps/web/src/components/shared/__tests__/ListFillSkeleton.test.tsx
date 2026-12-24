import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Skeleton } from '@/components/ui/skeleton'
import { ListFillSkeleton } from '../ListFillSkeleton'
import type { TableColumnDef } from '../TableSkeleton'

const COLUMNS: readonly TableColumnDef[] = [
  { key: 'name', label: '名称', placeholder: <Skeleton className="h-4 w-24" /> },
]

/** 取包含 marker 的最内层 div 开始标签，避免把外层容器的类名一起断言进来。 */
function openingTagOf(markup: string, marker: string): string {
  const at = markup.indexOf(marker)
  return markup.slice(markup.lastIndexOf('<div', at), markup.indexOf('>', at) + 1)
}

describe('ListFillSkeleton', () => {
  it('shows the page card skeleton below lg and hides the table slot there', () => {
    const markup = renderToStaticMarkup(
      <ListFillSkeleton columns={COLUMNS} cardSkeleton={<div data-slot="page-card-skeleton" />} />,
    )

    expect(markup).toContain('<div class="lg:hidden"><div data-slot="page-card-skeleton">')
    expect(openingTagOf(markup, 'lg:min-h-0')).toContain('hidden lg:flex')
    // 卡片骨架在表格槽位之前，两者按断点互斥显示。
    expect(markup.indexOf('page-card-skeleton')).toBeLessThan(markup.indexOf('lg:min-h-0'))
  })

  it('omits the card skeleton and keeps the table slot visible when none is provided', () => {
    const markup = renderToStaticMarkup(<ListFillSkeleton columns={COLUMNS} />)

    expect(markup).not.toContain('lg:hidden')
    expect(markup).not.toContain('page-card-skeleton')
    expect(openingTagOf(markup, 'lg:min-h-0')).not.toContain('hidden')
    expect(markup).toContain('data-slot="table"')
  })
})
