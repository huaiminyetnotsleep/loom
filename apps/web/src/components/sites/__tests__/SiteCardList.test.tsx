import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

const mocks = vi.hoisted(() => ({
  buttons: {} as Record<string, (() => void) | undefined>,
}))

// Button 替身按 aria-label 记录点击回调并保留样式类，用来验证编辑/删除的接线与可见性类。
vi.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    variant,
    size,
    ...props
  }: ComponentProps<'button'> & { variant?: string; size?: string }) => {
    const label = props['aria-label']
    if (typeof label === 'string' && typeof props.onClick === 'function') {
      mocks.buttons[label] = props.onClick as () => void
    }
    return (
      <button {...props} data-variant={variant} data-size={size}>
        {children}
      </button>
    )
  },
}))

const handlers = {
  onEdit: vi.fn(),
  onDelete: vi.fn(),
}

function renderCardList(overrides: Partial<Parameters<typeof SiteCardList>[0]> = {}, row = site) {
  mocks.buttons = {}
  return renderToStaticMarkup(
    <SiteCardList
      sites={[row]}
      onEdit={handlers.onEdit}
      onDelete={handlers.onDelete}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SiteCardList', () => {
  it('renders a compact card link with icon, name and URL and opens it in a new tab', () => {
    const markup = renderCardList()

    expect(markup).toContain('data-slot="card"')
    expect(markup).toContain('href="http://nas.local:5000"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('title="Home NAS"')
    expect(markup).toContain('title="http://nas.local:5000"')
    expect(markup).toContain('>Home NAS</span>')
    expect(markup).toContain('>http://nas.local:5000</span>')
  })

  it('reuses SiteIcon with its favicon source for the left icon', () => {
    const markup = renderCardList()

    expect(markup).toContain('src="http://nas.local:5000/favicon.ico"')
  })

  it('omits category, notes, active switch and status from the compact card', () => {
    const markup = renderCardList()

    expect(markup).not.toContain('家庭服务')
    expect(markup).not.toContain('bg-secondary')
    expect(markup).not.toContain('完整备注')
    expect(markup).not.toContain('第一行备注')
    expect(markup).not.toContain('line-clamp-2')
    expect(markup).not.toContain('aria-label="启用 Home NAS"')
    expect(markup).not.toContain('role="switch"')
    expect(markup).not.toContain('data-state=')
  })

  it('uses an adaptive multi-column grid with compact gaps and a 40px icon', () => {
    const markup = renderCardList()

    expect(markup).toContain('grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]')
    expect(markup).toContain('gap-2')
    expect(markup).toContain('py-3')
    expect(markup).toContain('size-10')
  })

  it('renders icon-only edit and delete buttons with Chinese accessible names outside the link', () => {
    const markup = renderCardList()
    const anchor = markup.match(/<a\b[\s\S]*?<\/a>/)?.[0] ?? ''

    expect(anchor).toContain('Home NAS')
    expect(anchor).not.toContain('<button')
    expect(anchor).not.toContain('aria-label="编辑')
    expect(anchor).not.toContain('aria-label="删除')

    expect(markup).toContain('aria-label="编辑 Home NAS"')
    expect(markup).toContain('aria-label="删除 Home NAS"')
    expect(markup).toContain('data-size="icon"')
    expect(markup).not.toContain('>编辑<')
    expect(markup).not.toContain('>删除<')
    expect(anchor).toContain('focus-visible:ring-2')
    expect(markup.match(/type="button"/g)).toHaveLength(2)
    expect(markup).toContain('aria-hidden="true"')
  })

  it('passes the whole site to edit and delete handlers', () => {
    renderCardList()

    mocks.buttons['编辑 Home NAS']?.()
    expect(handlers.onEdit).toHaveBeenCalledWith(site)

    mocks.buttons['删除 Home NAS']?.()
    expect(handlers.onDelete).toHaveBeenCalledWith(site)
  })

  it('hides actions by default only on hover-capable devices and reveals them on hover or focus', () => {
    const markup = renderCardList()
    const cardClass = markup.match(/data-slot="card"[^>]*class="([^"]*)"/)?.[1] ?? ''

    expect(cardClass.split(/\s+/)).toContain('group')
    expect(markup).toContain('opacity-100')
    expect(markup).toContain('pointer-events-auto')
    expect(markup).toContain('group-hover:opacity-100')
    expect(markup).toContain('group-hover:pointer-events-auto')
    expect(markup).toContain('group-focus-within:opacity-100')
    expect(markup).toContain('group-focus-within:pointer-events-auto')
    expect(markup).toContain('[@media(hover:hover)]:opacity-0')
    expect(markup).toContain('[@media(hover:hover)]:pointer-events-none')
    expect(markup).toContain('transition-opacity')
  })

  it('renders a non-link placeholder card when the URL is missing or invalid', () => {
    for (const url of ['', '   ', 'javascript:alert(1)', 'http:example.com']) {
      const markup = renderCardList({}, { ...site, url })

      expect(markup).not.toContain('<a ')
      expect(markup).not.toContain('href=')
      expect(markup).not.toContain('javascript:')
      expect(markup).toContain('暂无网址')
      expect(markup).toContain('>Home NAS</span>')
      expect(markup).toContain('aria-label="编辑 Home NAS"')
      expect(markup).toContain('aria-label="删除 Home NAS"')
    }
  })

  it('keeps long names and URLs accessible in full while truncating each line', () => {
    const longName = '一个非常非常长的站点名称用来检查单行省略与可访问完整名称'
    const longUrl = `https://example.com/${'path'.repeat(60)}`
    const markup = renderCardList({}, { ...site, name: longName, url: longUrl })

    expect(markup).toContain(`title="${longName}"`)
    expect(markup).toContain(longName)
    expect(markup).toContain(`title="${longUrl}"`)
    expect(markup).toContain(longUrl)
    expect(markup.match(/truncate/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <SiteCardList
        sites={[]}
        filtered
        onClearFilters={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    const empty = renderToStaticMarkup(
      <SiteCardList sites={[]} onEdit={vi.fn()} onDelete={vi.fn()} />,
    )

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('点击「新建站点」添加第一个站点')
    expect(empty).not.toContain('清除筛选')
  })
})
