import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '@/api'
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

function site(overrides: Partial<SiteRow> & Pick<SiteRow, 'id' | 'name'>): SiteRow {
  return {
    url: `https://${overrides.id}.example.com`,
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
    ...overrides,
  }
}

const handlers = {
  onEdit: vi.fn(),
  onDelete: vi.fn(),
}

function renderGroups(
  sites: SiteRow[],
  overrides: { filtered?: boolean; onClearFilters?: () => void } = {},
) {
  mocks.buttons = {}
  return renderToStaticMarkup(
    <SiteCategoryGroups
      sites={sites}
      onEdit={handlers.onEdit}
      onDelete={handlers.onDelete}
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
    expect(empty).toContain('点击「新建站点」添加第一个站点')
    expect(empty).not.toContain('清除筛选')
    expect(empty).not.toContain('aria-label="分类导航"')
  })
})
