import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Skeleton } from '@/components/ui/skeleton'
import { SkeletonText, TableSkeleton, type TableColumnDef } from '../TableSkeleton'

const COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'select',
    label: '',
    headClassName: 'w-10 pr-0',
    cellClassName: 'w-10 pr-0',
    placeholder: <Skeleton className="size-4" />,
  },
  {
    key: 'name',
    label: '域名',
    headClassName: 'max-w-56',
    cellClassName: 'max-w-56',
    placeholder: <Skeleton className="h-4 w-48" />,
  },
  {
    key: 'actions',
    label: '操作',
    headClassName: 'lg:w-[108px] text-right',
    cellClassName: 'lg:w-[108px]',
    placeholder: <Skeleton className="size-7" />,
  },
]

function bodyOf(markup: string): string {
  return markup.slice(markup.indexOf('<tbody'))
}

describe('SkeletonText', () => {
  it('keeps typical content invisible for layout and overlays a bar inside it', () => {
    const markup = renderToStaticMarkup(
      <SkeletonText
        className="block w-fit max-w-56 truncate font-medium"
        contentClassName="line-clamp-2"
        barClassName="top-0 translate-y-0"
      >
        典型内容
      </SkeletonText>,
    )

    expect(markup).toMatch(/^<span class="relative block w-fit max-w-56 truncate font-medium">/)
    expect(markup).toContain('<span class="invisible line-clamp-2">典型内容</span>')
    // 占位条绝对定位，不参与列宽行高计算，覆盖范围受外层内容盒约束。
    expect(markup).toContain('data-slot="skeleton"')
    expect(markup).toContain('absolute inset-x-0 h-4 top-0 translate-y-0')
    expect(markup).not.toContain('inline-block')
  })
})

describe('TableSkeleton', () => {
  it('renders a real table with one header cell per column carrying its sticky and width classes', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} rows={5} />)
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    expect(heads).toHaveLength(COLUMNS.length)
    for (const head of heads) {
      expect(head).toContain('sticky top-0 z-10 bg-background')
      expect(head).toContain(
        'after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border',
      )
      expect(head).not.toContain('border-b')
      expect(head).toContain('h-10')
    }
    expect(heads[0]).toContain('w-10 pr-0')
    expect(heads[1]).toContain('max-w-56')
    expect(heads[2]).toContain('lg:w-[108px]')
    expect(heads[2]).toContain('text-right')

    const headContents = markup.match(/<th[^>]*>.*?<\/th>/g) ?? []
    expect(headContents).toHaveLength(COLUMNS.length)
    // 有文字的列：真实列名不可见但保留布局宽度，灰色占位条只盖在文字宽度上。
    expect(headContents[1]).toContain('<span class="invisible">域名</span>')
    expect(headContents[1]).toContain('relative inline-block')
    expect(headContents[1]).toContain('data-slot="skeleton"')
    expect(headContents[1]).toContain('absolute inset-x-0 top-1/2 h-4 -translate-y-1/2')
    expect(headContents[2]).toContain('<span class="invisible">操作</span>')
    expect(headContents[2]).toContain('data-slot="skeleton"')
    // 没有文字的列：直接放该列的占位内容（勾选框大小的方块）。
    expect(headContents[0]).not.toContain('invisible')
    expect(headContents[0]).toContain('data-slot="skeleton"')
    expect(headContents[0]).toContain('size-4')

    // 表头行关掉折叠边框，底线只走单元格伪元素。
    const thead = markup.slice(markup.indexOf('<thead'), markup.indexOf('<tbody'))
    expect(thead).toContain('[&amp;_tr]:border-b-0')
    expect(thead.match(/<tr[\s>]/g) ?? []).toHaveLength(1)
  })

  it('renders the requested number of body rows with the column classes and placeholders', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} rows={5} />)
    const body = bodyOf(markup)

    const rowTags = body.match(/<tr[\s>][^>]*>/g) ?? []
    expect(rowTags).toHaveLength(5)
    for (const row of rowTags) {
      // 行高由占位单元格的内容撑出，不再写死 h-11。
      expect(row).not.toContain('h-11')
      // 固定操作列最后一行靠命名组隐藏 ::after 底线；行自身不随悬停变色。
      expect(row).toContain('group/row')
      expect(row).toContain('hover:bg-transparent')
    }

    const cells = body.match(/<td[\s>][^>]*>/g) ?? []
    expect(cells).toHaveLength(5 * COLUMNS.length)
    expect(cells[0]).toContain('w-10 pr-0')
    expect(cells[1]).toContain('max-w-56')
    expect(cells[2]).toContain('lg:w-[108px]')

    const cellContents = body.match(/<td[^>]*>.*?<\/td>/g) ?? []
    expect(cellContents).toHaveLength(5 * COLUMNS.length)
    // 第一行各列的占位内容。
    expect(cellContents[0]).toContain('data-slot="skeleton"')
    expect(cellContents[0]).toContain('size-4')
    expect(cellContents[1]).toContain('h-4 w-48')
    expect(cellContents[2]).toContain('size-7')
    expect(body.match(/data-slot="skeleton"/g)).toHaveLength(5 * COLUMNS.length)
  })

  it('defaults to 24 body rows so tall screens stay filled', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} />)
    const body = bodyOf(markup)
    expect(body.match(/<tr[\s>]/g) ?? []).toHaveLength(24)
    expect(body.match(/<td[\s>]/g) ?? []).toHaveLength(24 * COLUMNS.length)
  })

  it('uses the table structure without flex placeholder columns', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} rows={2} />)

    for (const slot of [
      'table-container',
      'table',
      'table-header',
      'table-body',
      'table-row',
      'table-head',
      'table-cell',
    ]) {
      expect(markup).toContain(`data-slot="${slot}"`)
    }
    // 不再出现旧 Flex 行的占位列；所有占位条都不带 flex-1。
    expect(markup).not.toContain('flex h-11 items-center gap-3 border-b px-2')
    const skeletons = markup.match(/<div[^>]*data-slot="skeleton"[^>]*>/g) ?? []
    expect(skeletons.length).toBeGreaterThan(0)
    for (const skeleton of skeletons) {
      expect(skeleton).not.toContain('flex-1')
    }
  })

  it('exposes a busy status with screen-reader text, frame classes and a decorative table', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} />)

    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    // 占位条统一带「减少动态效果」偏好下的关闭动画。
    expect(markup).toContain('motion-reduce:animate-none')
    // 与真实表格一致的框架，以及放进填满布局槽位的占满类。
    expect(markup).toContain('overflow-hidden rounded-lg border')
    expect(markup).toContain('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
    // 内层表格容器不自己滚动，超出部分由外框裁掉。
    expect(markup).toContain('[&amp;_[data-slot=table-container]]:overflow-visible')
    // 整张骨架表格对读屏隐藏，只留根节点的「加载中…」；也不触发悬停态
    // （固定操作列单元格自带 group-hover 背景，不能让骨架行被悬停）。
    const tableTag = markup.match(/<table[^>]*>/)?.[0] ?? ''
    expect(tableTag).toContain('aria-hidden="true"')
    expect(tableTag).toContain('pointer-events-none')
  })
})
