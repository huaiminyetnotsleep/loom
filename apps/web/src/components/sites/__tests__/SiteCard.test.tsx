import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteListRow } from '@/api'
import { SiteCard } from '../SiteCard'

const site: SiteListRow = {
  id: 1,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  icon_url: null,
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  is_active: true,
  account_count: 0,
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
  onToggleFavorite: vi.fn(),
  onOpenAccounts: vi.fn(),
}

function renderCard(row = site, overrides: Partial<ComponentProps<typeof SiteCard>> = {}) {
  mocks.buttons = {}
  return renderToStaticMarkup(
    <SiteCard
      site={row}
      onEdit={handlers.onEdit}
      onDelete={handlers.onDelete}
      onOpenAccounts={handlers.onOpenAccounts}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SiteCard', () => {
  it('renders a compact card link with icon, name and URL and opens it in a new tab', () => {
    const markup = renderCard()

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
    const markup = renderCard()

    expect(markup).toContain('src="http://nas.local:5000/favicon.ico"')
  })

  it('omits category, notes, active switch and status from the compact card', () => {
    const markup = renderCard()

    expect(markup).not.toContain('家庭服务')
    expect(markup).not.toContain('bg-secondary')
    expect(markup).not.toContain('完整备注')
    expect(markup).not.toContain('第一行备注')
    expect(markup).not.toContain('line-clamp-2')
    expect(markup).not.toContain('aria-label="启用 Home NAS"')
    expect(markup).not.toContain('role="switch"')
    expect(markup).not.toContain('data-state=')
  })

  it('keeps the approved compact card metrics (72px layout height, 16px side padding, 14px icon gap)', () => {
    const markup = renderCard()

    // 布局总高 72px = py-4×2 + 图标 40px；ring 是视觉边，不参与布局。
    expect(markup).toContain('py-4')
    expect(markup).not.toContain('py-[15px]')
    expect(markup).toContain('px-4')
    expect(markup).toContain('gap-3.5')
    expect(markup).toContain('size-10')
  })

  it('softens the resting border and keeps moderate hover and keyboard emphasis', () => {
    const markup = renderCard()
    const cardClass = markup.match(/data-slot="card"[^>]*class="([^"]*)"/)?.[1] ?? ''

    // 静置边框走 border token（暗色为更淡的白线），hover/focus 仍以 foreground/20 适度突出。
    expect(cardClass.split(/\s+/)).toContain('ring-border/60')
    expect(cardClass.split(/\s+/)).toContain('hover:ring-foreground/20')
    expect(cardClass.split(/\s+/)).toContain('focus-within:ring-foreground/20')
    expect(markup).toContain('hover:bg-accent/40')
  })

  it('renders icon-only edit and delete buttons with Chinese accessible names outside the link', () => {
    const markup = renderCard()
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
    // 星标、编辑、删除三个按钮：星标是收藏切换，编辑/删除保持原行为。
    expect(markup.match(/type="button"/g)).toHaveLength(3)
    expect(markup).toContain('aria-hidden="true"')
  })

  it('passes the whole site to edit and delete handlers', () => {
    renderCard()

    mocks.buttons['编辑 Home NAS']?.()
    expect(handlers.onEdit).toHaveBeenCalledWith(site)

    mocks.buttons['删除 Home NAS']?.()
    expect(handlers.onDelete).toHaveBeenCalledWith(site)
  })

  it('hides actions by default only on hover-capable devices and reveals them on hover or focus', () => {
    const markup = renderCard()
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
      const markup = renderCard({ ...site, url })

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
    const markup = renderCard({ ...site, name: longName, url: longUrl })

    expect(markup).toContain(`title="${longName}"`)
    expect(markup).toContain(longName)
    expect(markup).toContain(`title="${longUrl}"`)
    expect(markup).toContain(longUrl)
    expect(markup.match(/truncate/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('renders an accessible favorite star outside the link with hover reveal while unfavorited', () => {
    const markup = renderCard(site, { favorite: false })
    const anchor = markup.match(/<a\b[\s\S]*?<\/a>/)?.[0] ?? ''

    // 星标在链接外，可访问名称用「加入常用」。
    expect(anchor).not.toContain('加入常用')
    expect(markup).toContain('aria-label="加入常用 Home NAS"')
    expect(markup).toContain('data-site-favorite="1"')
    expect(markup).not.toContain('aria-disabled="true"')
    // 未收藏：与编辑/删除同样在桌面 hover / focus-within 显现，触屏直接可见。
    expect(markup).toContain('group-hover:opacity-100')
    expect(markup).toContain('[@media(hover:hover)]:opacity-0')
    expect(markup).not.toContain('fill-amber-400')
  })

  it('keeps the favorited star always visible with the filled style and removal label', () => {
    const markup = renderCard(site, { favorite: true })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('fill-amber-400')
    // 已收藏的星标始终可见：按钮本身不再带悬停显隐类。
    const starArea = markup.slice(markup.indexOf('data-site-favorite="1"'))
    expect(starArea).toContain('opacity-100')
    expect(markup).not.toContain('aria-disabled="true"')
  })

  it('keeps the star inert and dimmed while favorite state is unknown or pending', () => {
    const unknown = renderCard(site, { favorite: undefined })
    expect(unknown).toContain('aria-disabled="true"')
    expect(unknown).toContain('aria-label="加入常用 Home NAS"')
    expect(unknown).toContain('opacity-50')

    const pending = renderCard(site, { favorite: false, favoritePending: true })
    expect(pending).toContain('aria-disabled="true"')
    expect(pending).not.toContain('disabled=""')
  })

  it('renders the favorite-only card without edit and delete actions', () => {
    const markup = renderCard(site, { favoriteOnly: true, favorite: true })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).not.toContain('aria-label="编辑 Home NAS"')
    expect(markup).not.toContain('aria-label="删除 Home NAS"')
    expect(markup.match(/type="button"/g)).toHaveLength(1)
    expect(markup).toContain('href="http://nas.local:5000"')
  })

  it('wires the star click to the toggle handler via the recorded aria-label', () => {
    renderCard(site, { favorite: false, onToggleFavorite: handlers.onToggleFavorite })

    mocks.buttons['加入常用 Home NAS']?.()
    expect(handlers.onToggleFavorite).toHaveBeenCalledWith(site)
  })

  it('intercepts star clicks while a reorder save is in flight and keeps focus', () => {
    // 排序保存期间：已收藏星标也进入不可操作态（aria-disabled + 拦截），
    // 不用 disabled 属性（保留键盘焦点）。
    const markup = renderCard(site, { favorite: true, favoriteDisabled: true })
    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')

    renderCard(site, {
      favorite: true,
      favoriteDisabled: true,
      onToggleFavorite: handlers.onToggleFavorite,
    })
    handlers.onToggleFavorite.mockClear()
    mocks.buttons['取消常用 Home NAS']?.()
    expect(handlers.onToggleFavorite).not.toHaveBeenCalled()
  })

  it('renders the account count button before the star, always visible and out of the link', () => {
    const markup = renderCard({ ...site, account_count: 3 }, { favorite: false })
    const anchor = markup.match(/<a\b[\s\S]*?<\/a>/)?.[0] ?? ''

    expect(markup).toContain('aria-label="查看 Home NAS 的账号（3 个）"')
    expect(markup).toContain('>3</span>')
    expect(anchor).not.toContain('查看 Home NAS 的账号')
    // 一直可见：不带悬停显隐类（星标的显隐类不影响这一判断）。
    const buttonStart = markup.indexOf('aria-label="查看 Home NAS 的账号')
    const buttonTag = markup.slice(markup.lastIndexOf('<button', buttonStart), buttonStart)
    expect(buttonTag).not.toContain('[@media(hover:hover)]')
    expect(buttonTag).not.toContain('group-hover:opacity-0')
    // 在星标之前。
    expect(buttonStart).toBeLessThan(markup.indexOf('data-site-favorite="1"'))
    // 高度与 icon 操作按钮一致：不传 size（默认档 h-8，与 size="icon" 的 32px 同高）。
    expect(buttonTag).not.toContain('data-size')
  })

  it('omits the account count button when the site has no accounts', () => {
    const markup = renderCard({ ...site, account_count: 0 }, { favorite: false })

    expect(markup).not.toContain('的账号（')
    expect(markup).not.toContain('aria-label="查看')
    expect(markup).toContain('aria-label="加入常用 Home NAS"')
  })

  it('wires the account count button click to the page handler with the whole site', () => {
    renderCard({ ...site, account_count: 3 })

    mocks.buttons['查看 Home NAS 的账号（3 个）']?.()
    expect(handlers.onOpenAccounts).toHaveBeenCalledWith(undefined, { ...site, account_count: 3 })
  })

  it('keeps the account count button on favorite-only cards', () => {
    const markup = renderCard({ ...site, account_count: 2 }, { favoriteOnly: true, favorite: true })

    expect(markup).toContain('aria-label="查看 Home NAS 的账号（2 个）"')
    expect(markup.match(/type="button"/g)).toHaveLength(2)
    expect(markup).not.toContain('aria-label="编辑 Home NAS"')
  })
})
