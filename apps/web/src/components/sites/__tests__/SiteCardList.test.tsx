import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '@/api'
import { SiteCardList } from '../SiteCardList'

const site: SiteRow = {
  id: 1,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  icon_url: null,
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  is_active: true,
}

function renderCardList(overrides: Partial<Parameters<typeof SiteCardList>[0]> = {}, row = site) {
  return renderToStaticMarkup(
    <SiteCardList
      sites={[row]}
      onToggleActive={vi.fn()}
      togglingIds={new Set()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      {...overrides}
    />,
  )
}

describe('SiteCardList', () => {
  it('opens the site link in a new tab and shows the URL as titled monospace text', () => {
    const markup = renderCardList()

    expect(markup).toContain('href="http://nas.local:5000"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('title="http://nas.local:5000"')
    expect(markup).toContain('font-mono')
    expect(markup).toContain('truncate')
  })

  it('shows the category chip and the notes preview button', () => {
    const markup = renderCardList()

    expect(markup).toContain('家庭服务')
    expect(markup).toContain('bg-secondary')
    expect(markup).toContain('aria-label="查看 Home NAS 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
  })

  it('renders a dash instead of a category chip when the category is absent', () => {
    const markup = renderCardList({}, { ...site, category: null })

    expect(markup).toContain('—')
    expect(markup).not.toContain('bg-secondary')
  })

  it('omits the notes block when there are no notes', () => {
    const markup = renderCardList({}, { ...site, notes: null })

    expect(markup).not.toContain('的完整备注')
    expect(markup).not.toContain('line-clamp-2')
  })

  it('renders the switch with its accessible name and checked state', () => {
    const markup = renderCardList()

    expect(markup).toContain('aria-label="启用 Home NAS"')
    expect(markup).toContain('data-state="checked"')
  })

  it('marks the switch aria-disabled while its toggle request is in flight', () => {
    const markup = renderCardList({ togglingIds: new Set([site.id]) })

    expect(markup).toContain('aria-disabled="true"')
    // 与表格一致：不用 disabled，避免键盘焦点被甩到 body。
    expect(markup).not.toContain('disabled=""')
    expect(markup).not.toContain('data-disabled=""')
    expect(markup).toContain(' opacity-50')
  })

  it('renders edit and delete buttons with accessible names', () => {
    const markup = renderCardList()

    expect(markup).toContain('aria-label="编辑 Home NAS"')
    expect(markup).toContain('aria-label="删除 Home NAS"')
    expect(markup).toContain('>编辑</span>')
    expect(markup).toContain('>删除</span>')
    expect(markup).toContain('min-h-10')
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <SiteCardList
        sites={[]}
        filtered
        onClearFilters={vi.fn()}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    const empty = renderToStaticMarkup(
      <SiteCardList
        sites={[]}
        onToggleActive={vi.fn()}
        togglingIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('点击「新建站点」添加第一个站点')
    expect(empty).not.toContain('清除筛选')
  })
})
