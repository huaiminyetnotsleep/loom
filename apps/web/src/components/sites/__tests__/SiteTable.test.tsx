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
      favoritingIds={new Set()}
      onToggleFavorite={vi.fn()}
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
        favoriteIds={new Set<number>()}
        favoritingIds={new Set()}
        onToggleFavorite={vi.fn()}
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
        favoritingIds={new Set()}
        onToggleFavorite={vi.fn()}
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
        favoritingIds={new Set()}
        onToggleFavorite={vi.fn()}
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
        favoritingIds={new Set()}
        onToggleFavorite={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )

    expect(markup).toContain('colSpan="5"')
  })

  it('renders an accessible favorite star with the unfavorited label by default', () => {
    const markup = renderTable({ favoriteIds: new Set<number>() })

    expect(markup).toContain('aria-label="加入常用 Home NAS"')
    expect(markup).not.toContain('aria-label="取消常用 Home NAS"')
    expect(markup).not.toContain('aria-disabled="true"')
    expect(markup).toContain('data-site-favorite="1"')
    // 未收藏：不填色。
    expect(markup).not.toContain('fill-amber-400')
  })

  it('shows the filled star and the removal label for favorited sites', () => {
    const markup = renderTable({ favoriteIds: new Set([site.id]) })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('fill-amber-400')
    expect(markup).not.toContain('aria-disabled="true"')
  })

  it('keeps the star inert while favorite data is unavailable', () => {
    // favoriteIds 缺省 = 收藏数据未就绪：未知不当作未收藏，星标不可操作。
    const unknown = renderTable()
    expect(unknown).toContain('aria-label="加入常用 Home NAS"')
    expect(unknown).toContain('aria-disabled="true"')
    expect(unknown).toContain('opacity-50')

    // 进行中的星标同样不可重复操作。
    const pending = renderTable({
      favoriteIds: new Set<number>(),
      favoritingIds: new Set([site.id]),
    })
    expect(pending).toContain('aria-disabled="true"')
    expect(pending).not.toContain('disabled=""')
  })

  it('gates the star while a reorder save is in flight without dropping focus', () => {
    // 排序保存期间（含切换到表格视图后）：已收藏星标也进入不可操作态，
    // aria-disabled + 拦截，不用 disabled 属性（保留键盘焦点）。
    const markup = renderTable({ favoriteIds: new Set([site.id]), favoriteDisabled: true })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
  })

  it('passes the whole site to the favorite toggle handler', () => {
    const onToggleFavorite = vi.fn()
    const markup = renderToStaticMarkup(
      <SiteTable
        sites={[site]}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        favoriteIds={new Set<number>()}
        favoritingIds={new Set()}
        onToggleFavorite={onToggleFavorite}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenNotes={vi.fn()}
      />,
    )
    // 静态渲染下无法触发事件，这里只断言接线属性齐全；点击转发由 SitesPage 层验证。
    expect(markup).toContain('data-site-favorite="1"')
    expect(onToggleFavorite).not.toHaveBeenCalled()
  })

  it('marks every header cell sticky for the scrollable table view', () => {
    const markup = renderTable()

    // 吸顶类：位置固定、不透明背景；底线由单元格的 ::after 伪元素画出——折叠
    // 边框模式把单元格边框画在表格网格线上，不跟着吸顶走，单元格不带 border-b。
    // `<th` 后必须跟空白或 `>`，避免把 `<thead>` 也算进表头单元格。
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    expect(heads).toHaveLength(5)
    for (const head of heads) {
      expect(head).toContain('sticky top-0 z-10 bg-background')
      expect(head).toContain(
        'after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border',
      )
      expect(head).not.toContain('border-b')
    }
    // 表头行不再画折叠边框（那条线会跟着表头滚走），只剩伪元素一条线，不会双线。
    // renderToStaticMarkup 会把属性值里的 `&` 转义成 `&amp;`。
    const theadClass = markup.match(/<thead[^>]*class="([^"]*)"/)?.[1] ?? ''
    expect(theadClass).toContain('[&amp;_tr]:border-b-0')
    expect(theadClass.replace('[&amp;_tr]:border-b-0', '')).not.toContain('border-b')
  })
})
