import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TableSkeleton } from '../TableSkeleton'

const COLUMNS = ['w-8', 'flex-1', 'w-24'] as const

describe('TableSkeleton', () => {
  it('renders the requested number of body rows with one bar per column', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} rows={5} />)

    // 表体行数与 rows 一致。
    const bodyRows = markup.match(/class="flex h-11 items-center gap-3 border-b px-2"/g) ?? []
    expect(bodyRows).toHaveLength(5)
    // 表头一行加 5 行表体，每行一根占位条对应一列。
    expect(markup.match(/data-slot="skeleton"/g)).toHaveLength((1 + 5) * COLUMNS.length)
  })

  it('defaults to 24 body rows so tall screens stay filled', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} />)
    const bodyRows = markup.match(/class="flex h-11 items-center gap-3 border-b px-2"/g) ?? []
    expect(bodyRows).toHaveLength(24)
    expect(markup.match(/data-slot="skeleton"/g)).toHaveLength((1 + 24) * COLUMNS.length)
  })

  it('exposes a busy status with screen-reader text and the table frame classes', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={COLUMNS} />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('加载中…')
    // 占位条统一带「减少动态效果」偏好下的关闭动画。
    expect(markup).toContain('motion-reduce:animate-none')
    // 与真实表格一致的框架，以及放进填满布局槽位的占满类。
    expect(markup).toContain('overflow-hidden rounded-lg border')
    expect(markup).toContain('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
  })
})
