import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Pagination } from '../Pagination'

const pageSizeSelects = vi.hoisted(() => ({
  props: [] as { value: string; onValueChange: (value: string) => void }[],
}))

vi.mock('@/components/ui/select', () => ({
  Select: (props: {
    value: string
    onValueChange: (value: string) => void
    children: React.ReactNode
  }) => {
    pageSizeSelects.props.push(props)
    return <div data-value={props.value}>{props.children}</div>
  },
  SelectContent: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { value: string; children: React.ReactNode }) => (
    <div data-value={props.value}>{props.children}</div>
  ),
  SelectTrigger: (props: {
    'aria-label'?: string
    className?: string
    children: React.ReactNode
  }) => (
    <div aria-label={props['aria-label']} className={props.className}>
      {props.children}
    </div>
  ),
  SelectValue: (props: { children?: React.ReactNode }) => <>{props.children}</>,
}))

describe('Pagination', () => {
  it('labels the nav region and reports the current range on the first page', () => {
    const markup = renderToStaticMarkup(
      <Pagination label="站点列表分页" page={1} pageSize={20} total={41} onPageChange={vi.fn()} />,
    )

    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('第 1 / 3 页 · 共 41 条')
    expect(markup).toContain('第 1 / 3 页，第 1–20 条，共 41 条')
    expect(markup).toContain('flex-nowrap')
    expect(markup).toContain('aria-label="上一页"')
    expect(markup).toContain('aria-label="下一页"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toMatch(/disabled[^>]*>[\s\S]*?上一页|上一页[\s\S]*?disabled/)
    expect(markup).not.toMatch(/下一页[\s\S]*?disabled/)
  })

  it('reports the final range and disables next on the last page', () => {
    const markup = renderToStaticMarkup(
      <Pagination label="站点列表分页" page={3} pageSize={20} total={41} onPageChange={vi.fn()} />,
    )

    expect(markup).toContain('第 3 / 3 页，第 41–41 条，共 41 条')
    expect(markup).toMatch(/disabled[^>]*>[\s\S]*?下一页|下一页[\s\S]*?disabled/)
  })
})

describe('Pagination page size select', () => {
  it('renders no page size select without the optional props', () => {
    const markup = renderToStaticMarkup(
      <Pagination label="站点列表分页" page={1} pageSize={50} total={60} onPageChange={vi.fn()} />,
    )

    expect(markup).not.toContain('aria-label="每页条数"')
    expect(markup).not.toContain('每页 50 条')
  })

  it('renders the select only when both optional props are given', () => {
    const onPageChange = vi.fn()
    const markup = renderToStaticMarkup(
      <Pagination
        label="站点列表分页"
        page={1}
        pageSize={50}
        total={60}
        onPageChange={onPageChange}
        pageSizeOptions={[20, 50, 100]}
      />,
    )
    expect(markup).not.toContain('aria-label="每页条数"')

    pageSizeSelects.props = []
    const onPageSizeChange = vi.fn()
    const withBoth = renderToStaticMarkup(
      <Pagination
        label="站点列表分页"
        page={1}
        pageSize={50}
        total={60}
        onPageChange={onPageChange}
        pageSizeOptions={[20, 50, 100]}
        onPageSizeChange={onPageSizeChange}
      />,
    )
    expect(markup).not.toContain('每页 50 条')
    expect(withBoth).toContain('每页 50 条')
  })

  it('shows the options, screen-reader label and current value', () => {
    pageSizeSelects.props = []
    const onPageSizeChange = vi.fn()
    const markup = renderToStaticMarkup(
      <Pagination
        label="域名列表分页"
        page={2}
        pageSize={50}
        total={120}
        onPageChange={vi.fn()}
        pageSizeOptions={[20, 50, 100]}
        onPageSizeChange={onPageSizeChange}
      />,
    )

    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 20 条')
    expect(markup).toContain('每页 50 条')
    expect(markup).toContain('每页 100 条')
    // 触发器显示当前值，选项列表在触发器之后。
    const triggerEnd = markup.indexOf('aria-label="每页条数"')
    expect(markup.slice(triggerEnd)).toContain('data-value="50">每页 50 条')
    expect(markup.indexOf('每页条数')).toBeLessThan(markup.indexOf('aria-label="上一页"'))

    const select = pageSizeSelects.props.at(-1)
    expect(select?.value).toBe('50')
    select?.onValueChange('100')
    expect(onPageSizeChange).toHaveBeenCalledWith(100)
  })

  it('hides the select container on narrow screens with a responsive class', () => {
    const markup = renderToStaticMarkup(
      <Pagination
        label="站点列表分页"
        page={1}
        pageSize={50}
        total={60}
        onPageChange={vi.fn()}
        pageSizeOptions={[20, 50, 100]}
        onPageSizeChange={vi.fn()}
      />,
    )

    expect(markup).toContain('hidden items-center lg:flex')
  })
})
