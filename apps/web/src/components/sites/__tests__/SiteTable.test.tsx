import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '@/api'
import { SiteTable } from '../SiteTable'

const site: SiteRow = {
  id: 1,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  icon_url: null,
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  is_active: true,
}

function renderTable(overrides: Partial<Parameters<typeof SiteTable>[0]> = {}, row = site) {
  return renderToStaticMarkup(
    <SiteTable
      sites={[row]}
      onToggleActive={vi.fn()}
      togglingIds={new Set()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onOpenNotes={vi.fn()}
      {...overrides}
    />,
  )
}

describe('SiteTable', () => {
  it('renders the five columns in order', () => {
    const markup = renderTable()

    const headerOrder = ['站点', '分类', '备注', '状态', '操作'].map((label) =>
      markup.indexOf(`${label}</th>`),
    )
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
  })

  it('opens the site link in a new tab and shows the URL as titled small text', () => {
    const markup = renderTable()

    expect(markup).toContain('href="http://nas.local:5000"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('title="http://nas.local:5000"')
    expect(markup).toContain('truncate')
  })

  it('shows the category chip and the notes preview button', () => {
    const markup = renderTable()

    expect(markup).toContain('家庭服务')
    expect(markup).toContain('bg-secondary')
    expect(markup).toContain('aria-label="查看 Home NAS 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
  })

  it('renders placeholders when category and notes are absent', () => {
    const markup = renderTable({}, { ...site, category: null, notes: null })

    expect(markup).toContain('—')
    expect(markup).not.toContain('的完整备注')
  })

  it('renders an enabled switch with the accessible name for enabled sites', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="启用 Home NAS"')
    expect(markup).toContain('data-state="checked"')
    expect(markup).not.toContain('已停用')
  })

  it('renders an unchecked switch for disabled sites', () => {
    const markup = renderTable({}, { ...site, is_active: false })

    expect(markup).toContain('data-state="unchecked"')
    expect(markup).not.toContain('data-state="checked"')
  })

  it('marks the switch aria-disabled while its toggle request is in flight', () => {
    const markup = renderTable({ togglingIds: new Set([site.id]) })

    expect(markup).toContain('aria-disabled="true"')
    // 不再用 disabled：禁用会把键盘焦点甩到 body。
    expect(markup).not.toContain('disabled=""')
    expect(markup).not.toContain('data-disabled=""')
    // 半透明外观与原先的 disabled 样式一致（类名里的 data-disabled:opacity-50 不会以空格开头）。
    expect(markup).toContain(' opacity-50')
  })

  it('keeps the other rows interactive while one row is toggling', () => {
    const other: SiteRow = { ...site, id: 2, name: 'V2EX' }
    const markup = renderToStaticMarkup(
      <SiteTable
        sites={[site, other]}
        onToggleActive={vi.fn()}
        togglingIds={new Set([site.id])}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )

    // 只有进行中的那一行带 aria-disabled，其他行可以正常切换。
    expect(markup.split('aria-disabled="true"').length - 1).toBe(1)
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('aria-label="启用 Home NAS"')
    expect(markup).toContain('aria-label="启用 V2EX"')
  })

  it('renders edit and delete icon buttons with accessible names at the row end', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="编辑 Home NAS"')
    expect(markup).toContain('aria-label="删除 Home NAS"')
    expect(markup).not.toContain('>编辑</span>')
    expect(markup).not.toContain('>删除</span>')
    const edit = markup.indexOf('aria-label="编辑 Home NAS"')
    const del = markup.indexOf('aria-label="删除 Home NAS"')
    const notes = markup.indexOf('aria-label="查看 Home NAS 的完整备注"')
    const status = markup.indexOf('aria-label="启用 Home NAS"')
    expect(edit).toBeGreaterThan(status)
    expect(edit).toBeGreaterThan(notes)
    expect(del).toBeGreaterThan(edit)
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <SiteTable
        sites={[]}
        filtered
        onClearFilters={vi.fn()}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )
    const empty = renderToStaticMarkup(
      <SiteTable
        sites={[]}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('换个关键词、分类或状态再试试')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('点击「新建站点」添加第一个站点')
    expect(empty).not.toContain('清除筛选')
  })

  it('renders the empty state across all five columns', () => {
    const markup = renderToStaticMarkup(
      <SiteTable
        sites={[]}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )

    expect(markup).toContain('colSpan="5"')
  })
})
