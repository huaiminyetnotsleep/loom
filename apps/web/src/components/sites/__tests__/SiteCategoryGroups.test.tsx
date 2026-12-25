import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteListRow } from '@/api'
import type { FavoriteSortState } from '../site-favorite-order'
import { SiteCategoryGroups } from '../SiteCategoryGroups'

const mocks = vi.hoisted(() => ({
  buttons: {} as Record<string, (() => void) | undefined>,
}))

// Button 替身按 aria-label 记录点击回调并保留样式类，用来验证卡片编辑/删除的接线。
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

function site(overrides: Partial<SiteListRow> & Pick<SiteListRow, 'id' | 'name'>): SiteListRow {
  return {
    url: `https://${overrides.id}.example.com`,
    category: null,
    account_count: 0,
    icon_url: null,
    notes: null,
    is_active: true,
    ...overrides,
  }
}

const handlers = {
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onToggleFavorite: vi.fn(),
  onReorderFavorites: vi.fn(),
  onOpenAccounts: vi.fn(),
}

function renderGroups(
  sites: SiteListRow[],
  overrides: {
    filtered?: boolean
    onClearFilters?: () => void
    favoriteIds?: readonly number[]
    favoriteSort?: FavoriteSortState
    favoritingIds?: ReadonlySet<number>
    favoriteDisabled?: boolean
  } = {},
) {
  mocks.buttons = {}
  return renderToStaticMarkup(
    <SiteCategoryGroups
      sites={sites}
      onEdit={handlers.onEdit}
      onDelete={handlers.onDelete}
      onToggleFavorite={handlers.onToggleFavorite}
      onReorderFavorites={handlers.onReorderFavorites}
      onOpenAccounts={handlers.onOpenAccounts}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SiteCategoryGroups', () => {
  it('renders one section per category with the category name and its matched count', () => {
    const markup = renderGroups([
      site({ id: 1, name: 'a', category: '工具' }),
      site({ id: 2, name: 'b', category: '工具' }),
      site({ id: 3, name: 'c', category: '博客' }),
    ])

    expect(markup).toContain('id="site-category-工具"')
    expect(markup).toContain('id="site-category-博客"')
    expect(markup).toContain('>工具</h2>')
    expect(markup).toContain('>博客</h2>')
    // 计数来自当前筛选的命中数：工具 2、博客 1，各出现 3 次（横向导航、纵向导航、组标题）。
    expect(markup.match(/>2<\/span>/g)).toHaveLength(3)
    expect(markup.match(/>1<\/span>/g)).toHaveLength(3)
  })

  it('groups uncategorized sites under 未分类 with its own section', () => {
    const markup = renderGroups([
      site({ id: 1, name: 'no-cat' }),
      site({ id: 2, name: 'other', category: '博客' }),
    ])

    expect(markup).toContain('>未分类</h2>')
    expect(markup).toContain('id="site-category-未分类"')
  })

  it('shows the nav only when there are multiple groups and keeps no placeholder otherwise', () => {
    const multi = renderGroups([
      site({ id: 1, name: 'a', category: '工具' }),
      site({ id: 2, name: 'b', category: '博客' }),
    ])
    expect(multi).toContain('aria-label="分类导航"')
    expect(multi).toContain('lg:flex-row')

    const single = renderGroups([site({ id: 1, name: 'a', category: '工具' })])
    expect(single).not.toContain('aria-label="分类导航"')
    expect(single).not.toContain('lg:flex-row')
    expect(single).toContain('id="site-category-工具"')
  })

  it('pairs every nav item with exactly one section id and marks the active one', () => {
    const markup = renderGroups([
      site({ id: 1, name: 'a', category: 'a b' }),
      site({ id: 2, name: 'b', category: 'a-b' }),
    ])

    const sectionIds = [...markup.matchAll(/<section[^>]*id="([^"]+)"/g)].map((m) => m[1])
    const navIds = [...markup.matchAll(/data-category-id="([^"]+)"/g)].map((m) => m[1])
    // 重名 slug 生成不同 id，导航项与分组一一对应（横纵两套导航各出现一次）。
    expect(new Set(sectionIds).size).toBe(2)
    expect([...new Set(navIds)]).toEqual(sectionIds)
    // 静态渲染时第一组为当前项，带可访问的当前状态。
    expect(markup.match(/aria-current="true"/g)).toHaveLength(2)
  })

  it('renders both a horizontal mobile nav and a vertical desktop nav for the same groups', () => {
    const markup = renderGroups([
      site({ id: 1, name: 'a', category: '工具' }),
      site({ id: 2, name: 'b', category: '博客' }),
      site({ id: 3, name: 'c', category: '家庭' }),
    ])

    expect(markup).toContain('overflow-x-auto')
    expect(markup).toContain('lg:hidden')
    expect(markup).toContain('hidden w-44 shrink-0 lg:block')
    expect(markup).toContain('sticky top-16')
    // 分组标题预留顶栏高度，滚动定位不被遮挡。
    expect(markup).toContain('scroll-mt-[4.75rem]')
  })

  it('keeps every nav button at its fixed height inside the scrollable desktop nav', () => {
    // 回归：36 个分类复现桌面导航收缩——纵向 flex 容器限高后，子项默认
    // flex-shrink:1 会被压扁（32px→约 21px），容器 scrollHeight == clientHeight，
    // 无法独立滚动，useCategoryNavKeepVisible 也失去作用。
    const sites = Array.from({ length: 36 }, (_, index) =>
      site({ id: index + 1, name: `site-${index + 1}`, category: `分类${index + 1}` }),
    )
    const markup = renderGroups(sites)

    // 桌面导航容器保持「纵向 flex + 限高 + 滚动」契约。
    expect(markup).toContain(
      'sticky top-16 flex max-h-[calc(100dvh-4rem)] flex-col gap-0.5 overflow-y-auto',
    )
    // 横纵两套导航各 36 个按钮共 72 个，全部禁止收缩并保持 32px 高度档。
    const navButtons = [...markup.matchAll(/<button[^>]*data-category-id="[^"]*"[^>]*>/g)].map(
      (match) => match[0],
    )
    expect(navButtons).toHaveLength(72)
    for (const button of navButtons) {
      expect(button).toContain('h-8')
      expect(button).toContain('shrink-0')
    }
    // SSR 静态渲染无法量测真实几何：此处只验证类名契约，
    // 实际 32px 高度与独立滚动需浏览器复验。
  })

  it('reuses the compact card grid and wires edit and delete for every site', () => {
    const markup = renderGroups([
      site({ id: 1, name: 'alpha', category: '工具' }),
      site({ id: 2, name: 'beta', category: '工具' }),
    ])

    expect(markup).toContain('grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]')
    // 网格间距手机 12px、桌面 16px；标题与首行卡片 16px；分组区块间 32px。
    expect(markup).toContain('gap-3 lg:gap-4')
    expect(markup).toContain('mb-4')
    expect(markup).toContain('space-y-8')
    expect(markup).toContain('data-slot="card"')
    expect(markup).toContain('aria-label="编辑 alpha"')
    expect(markup).toContain('aria-label="删除 alpha"')
    expect(markup).toContain('aria-label="编辑 beta"')
    expect(markup).toContain('aria-label="删除 beta"')
    expect(markup.match(/aria-label="编辑 /g)).toHaveLength(2)

    mocks.buttons['编辑 alpha']?.()
    expect(handlers.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: 'alpha' }))
    mocks.buttons['删除 beta']?.()
    expect(handlers.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 2, name: 'beta' }))
  })

  it('keeps the card interactions for hover, keyboard and touch devices', () => {
    const markup = renderGroups([site({ id: 1, name: 'alpha', category: '工具' })])

    expect(markup).toContain('group-hover:opacity-100')
    expect(markup).toContain('group-focus-within:opacity-100')
    expect(markup).toContain('[@media(hover:hover)]:opacity-0')
    expect(markup).toContain('focus-visible:ring-2')
    expect(markup).toContain('target="_blank"')
  })

  it('distinguishes a filtered empty result from an empty library', () => {
    const filtered = renderGroups([], { filtered: true, onClearFilters: vi.fn() })
    const empty = renderGroups([])

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('添加第一个站点以集中管理入口与关联账号')
    expect(empty).not.toContain('清除筛选')
    expect(empty).not.toContain('aria-label="分类导航"')
  })

  it('wires the account count button to the page handler in every card path', () => {
    const withCount = renderGroups([
      site({ id: 1, name: 'alpha', category: '工具', account_count: 3 }),
      site({ id: 2, name: 'beta', category: '工具' }),
    ])

    // 有账号的卡片带按钮，没有账号的不带。
    expect(withCount).toContain('aria-label="查看 alpha 的账号（3 个）"')
    expect(withCount).not.toContain('aria-label="查看 beta 的账号')

    mocks.buttons['查看 alpha 的账号（3 个）']?.()
    expect(handlers.onOpenAccounts).toHaveBeenCalled()
  })

  it('keeps the account count button in the favorites group through both render paths', () => {
    const plain = renderGroups([site({ id: 1, name: 'alpha', account_count: 2 })], {
      favoriteIds: [1],
    })
    expect(plain).toContain('aria-label="查看 alpha 的账号（2 个）"')

    // 可排序网格路径（常用分组用 SiteFavoriteSortableGrid 渲染）同样保留入口。
    const sortable = renderGroups([site({ id: 1, name: 'alpha', account_count: 2 })], {
      favoriteIds: [1],
      favoriteSort: { status: 'ready' },
    })
    expect(sortable).toContain('aria-label="查看 alpha 的账号（2 个）"')
  })
})

describe('SiteCategoryGroups favorites', () => {
  it('prepends the favorites group first and counts it in both navs', () => {
    const markup = renderGroups(
      [site({ id: 1, name: 'a', category: '工具' }), site({ id: 2, name: 'b', category: '博客' })],
      { favoriteIds: [2] },
    )

    expect(markup).toContain('<section id="site-favorites"')
    expect(markup).toContain('>常用站点</h2>')
    expect(markup.indexOf('<section id="site-favorites"')).toBeLessThan(
      markup.indexOf('<section id="site-category-工具"'),
    )
    // 导航项与分组一一对应，常用分组计入导航与计数（横纵两套导航 + 组标题）。
    const sectionIds = [...markup.matchAll(/<section[^>]*id="([^"]+)"/g)].map((m) => m[1])
    const navIds = [
      ...new Set([...markup.matchAll(/data-category-id="([^"]+)"/g)].map((m) => m[1])),
    ]
    expect(navIds).toEqual(sectionIds)
    expect(markup.match(/>1<\/span>/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('renders favorite-only cards without edit and delete in the favorites group', () => {
    const markup = renderGroups(
      [site({ id: 1, name: 'alpha', category: '工具' }), site({ id: 2, name: 'beta' })],
      { favoriteIds: [1] },
    )

    const favoritesSection = markup.slice(
      markup.indexOf('<section id="site-favorites"'),
      markup.indexOf('<section id="site-category-工具"'),
    )
    expect(favoritesSection).toContain('aria-label="取消常用 alpha"')
    expect(favoritesSection).not.toContain('aria-label="编辑 alpha"')
    expect(favoritesSection).not.toContain('aria-label="删除 alpha"')
    // 普通分类组保留同一站点及全部操作，星标为已收藏态。
    const normalSection = markup.slice(markup.indexOf('<section id="site-category-工具"'))
    expect(normalSection).toContain('aria-label="编辑 alpha"')
    expect(normalSection).toContain('aria-label="取消常用 alpha"')
    // 未收藏站点只有加入常用星标。
    expect(normalSection).toContain('aria-label="加入常用 beta"')
  })

  it('keeps the favorites group out when no favorite matches or favorites are unknown', () => {
    const none = renderGroups([site({ id: 1, name: 'a', category: '工具' })], { favoriteIds: [] })
    const unknown = renderGroups([site({ id: 1, name: 'a', category: '工具' })])

    expect(none).not.toContain('id="site-favorites"')
    expect(unknown).not.toContain('id="site-favorites"')
    // 收藏未知时星标不可操作；已知时可用。
    expect(unknown).toContain('aria-disabled="true"')
    expect(none).not.toContain('aria-disabled="true"')
  })

  it('marks the in-flight star aria-disabled and blocks duplicate clicks', () => {
    const markup = renderGroups([site({ id: 1, name: 'alpha', category: '工具' })], {
      favoriteIds: [],
      favoritingIds: new Set([1]),
    })

    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')

    // 进行中的星标点击被拦截，不转发给页面。
    handlers.onToggleFavorite.mockClear()
    mocks.buttons['加入常用 alpha']?.()
    expect(handlers.onToggleFavorite).not.toHaveBeenCalled()
  })

  it('gates stars in every section while a reorder save is in flight', () => {
    const markup = renderGroups(
      [
        site({ id: 1, name: 'alpha', category: '工具' }),
        site({ id: 2, name: 'beta' }),
        site({ id: 3, name: 'gamma' }),
      ],
      { favoriteIds: [1, 2], favoriteDisabled: true },
    )

    // 常用区与普通分组的星标同时进入不可操作态：aria-disabled + 点击拦截，
    // 且不用 disabled 属性（保留键盘焦点）。可排序网格（提供 favoriteSort）与
    // 普通渲染（未提供）两条路径都覆盖。
    const gated = renderGroups(
      [site({ id: 1, name: 'alpha', category: '工具' }), site({ id: 2, name: 'beta' })],
      { favoriteIds: [1, 2], favoriteSort: { status: 'ready' }, favoriteDisabled: true },
    )
    for (const m of [markup, gated]) {
      expect(m).toContain('aria-disabled="true"')
      expect(m).not.toContain('disabled=""')
      expect(m).toContain('aria-label="取消常用 alpha"')
    }
    // 未收藏站点（普通分组）的加入常用星标同样被禁用。
    expect(markup).toContain('aria-label="加入常用 gamma"')

    // 拦截在星标控件内部完成：点击不转发给页面（buttons 记录的是最后渲染的普通分组星标，
    // 可排序网格与它共用同一 SiteFavoriteStar 拦截逻辑）。
    handlers.onToggleFavorite.mockClear()
    mocks.buttons['取消常用 alpha']?.()
    expect(handlers.onToggleFavorite).not.toHaveBeenCalled()
  })

  it('wires an idle star click to the page-level toggle handler', () => {
    renderGroups([site({ id: 1, name: 'alpha', category: '工具' })], { favoriteIds: [] })

    mocks.buttons['加入常用 alpha']?.()
    expect(handlers.onToggleFavorite).toHaveBeenCalled()
  })

  it('renders drag handles with the ordering hint when favorites are sortable', () => {
    const markup = renderGroups([site({ id: 1, name: 'alpha' }), site({ id: 2, name: 'beta' })], {
      favoriteIds: [1, 2],
      favoriteSort: { status: 'ready' },
    })

    expect(markup).toContain('aria-label="拖动调整「alpha」的顺序"')
    expect(markup).toContain('aria-label="拖动调整「beta」的顺序"')
    expect(markup).toContain('aria-roledescription="可排序卡片"')
    expect(markup).toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
  })

  it('keeps handles mounted but disabled with the hidden-favorites reason when filters hide favorites', () => {
    const reason = '部分常用站点被当前筛选隐藏，暂时无法调整顺序。'
    const markup = renderGroups([site({ id: 1, name: 'alpha' }), site({ id: 2, name: 'beta' })], {
      favoriteIds: [1, 2],
      favoriteSort: { status: 'hidden', reason },
    })

    expect(markup).toContain(reason)
    // 禁用手柄保留在原位（aria-disabled + 拦截），不隐藏、不移除。
    expect(markup).toContain('aria-label="拖动调整「alpha」的顺序"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
  })

  it('keeps single-favorite groups and unconfigured callers free of drag handles', () => {
    const single = renderGroups([site({ id: 1, name: 'alpha' })], {
      favoriteIds: [1],
      favoriteSort: { status: 'single' },
    })
    expect(single).not.toContain('拖动调整')

    const legacy = renderGroups([site({ id: 1, name: 'alpha' }), site({ id: 2, name: 'beta' })], {
      favoriteIds: [1, 2],
    })
    expect(legacy).not.toContain('拖动调整')
    expect(legacy).toContain('aria-label="取消常用 alpha"')
  })
})
