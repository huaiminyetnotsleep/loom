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

describe('SiteTable', () => {
  it('renders the four columns in order', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[site]} />)

    const headerOrder = ['站点', '分类', '备注', '状态'].map((label) =>
      markup.indexOf(`${label}</th>`),
    )
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
  })

  it('opens the site link in a new tab and shows the URL as titled small text', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[site]} />)

    expect(markup).toContain('href="http://nas.local:5000"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('title="http://nas.local:5000"')
    expect(markup).toContain('truncate')
  })

  it('shows the category chip and the notes preview button', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[site]} />)

    expect(markup).toContain('家庭服务')
    expect(markup).toContain('bg-secondary')
    expect(markup).toContain('aria-label="查看 Home NAS 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
  })

  it('renders placeholders when category and notes are absent', () => {
    const markup = renderToStaticMarkup(
      <SiteTable sites={[{ ...site, category: null, notes: null }]} />,
    )

    expect(markup).toContain('—')
    expect(markup).not.toContain('的完整备注')
  })

  it('renders the active badge for enabled sites', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[site]} />)

    expect(markup).toContain('启用')
    expect(markup).not.toContain('已停用')
  })

  it('renders the muted badge for disabled sites', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[{ ...site, is_active: false }]} />)

    expect(markup).toContain('已停用')
    expect(markup).toContain('data-variant="secondary"')
    expect(markup).not.toContain('data-variant="default"')
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <SiteTable sites={[]} filtered onClearFilters={vi.fn()} />,
    )
    const empty = renderToStaticMarkup(<SiteTable sites={[]} />)

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('换个关键词、分类或状态再试试')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('新建后会显示在这里')
    expect(empty).not.toContain('清除筛选')
  })

  it('renders the empty state across all four columns', () => {
    const markup = renderToStaticMarkup(<SiteTable sites={[]} />)

    expect(markup).toContain('colSpan="4"')
  })
})
