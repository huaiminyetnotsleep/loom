import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  AccountToolbar,
  accountFiltersPanelClassName,
  accountFiltersPanelOrder,
  accountToolbarOrder,
  countActiveFilters,
  describeActiveFilters,
  resolveToolbarFocusFallback,
} from '../AccountToolbar'
import type { AccountToolbarProps } from '../AccountToolbar'

/** 取出指定筛选触发器的可见文字，避免被摘要里的同名文案误满足。 */
function triggerText(markup: string, ariaLabel: string): string {
  const escaped = ariaLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const button = markup.match(
    new RegExp(`<button[^>]*aria-label="${escaped}"[^>]*>([\\s\\S]*?)</button>`),
  )
  if (!button) throw new Error(`missing trigger: ${ariaLabel}`)
  return button[1].replace(/<[^>]*>/g, '').trim()
}

/** 取出筛选摘要区域的可见文字（不含清除按钮），与触发器分开断言。 */
function summaryText(markup: string): string {
  const status = markup.match(/<div[^>]*role="status"[^>]*>([\s\S]*?)<\/div>/)
  if (!status) throw new Error('missing filter summary')
  return status[1]
    .replace(/<button[\s\S]*?<\/button>/g, '')
    .replace(/<[^>]*>/g, '')
    .trim()
}

function renderToolbar(
  searchInput = '',
  tag: string | null = null,
  overrides: Partial<AccountToolbarProps> = {},
) {
  return renderToStaticMarkup(
    <AccountToolbar
      searchInput={searchInput}
      onSearchChange={vi.fn()}
      tag={tag}
      onTagChange={vi.fn()}
      site={null}
      onSiteChange={vi.fn()}
      email={null}
      onEmailChange={vi.fn()}
      active="all"
      onActiveChange={vi.fn()}
      tags={[]}
      sites={[]}
      emails={[]}
      sitesLoaded={false}
      emailsLoaded={false}
      onCreate={vi.fn()}
      desktopLayout={false}
      {...overrides}
    />,
  )
}

describe('AccountToolbar controls', () => {
  it('exposes accessible names for search, tag, site, email and status controls', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="account-search"')
    expect(markup).toContain('搜索名称、登录账号、邮箱或备注')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="站点筛选"')
    expect(markup).toContain('aria-label="邮箱筛选"')
    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('[&amp;&gt;span]:min-w-0 [&amp;&gt;span]:truncate')
    // 触发器直接显示当前项文案：未筛选时是「全部」项的文案；选项列表仍挂在打开后的浮层里。
    expect(markup).toContain('全部标签')
    expect(markup).toContain('全部站点')
    expect(markup).toContain('全部邮箱')
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    const filled = renderToolbar('github')

    expect(empty).not.toContain('aria-label="清除搜索"')
    expect(filled).toContain('aria-label="清除搜索"')
  })

  it('renders the create entry in the toolbar', () => {
    const markup = renderToolbar()

    expect(markup).toContain('新建账号')
    expect(markup).not.toContain('>添加')
  })
})

describe('AccountToolbar mobile filters', () => {
  it('keeps the facet controls mounted once under a collapsed panel by default', () => {
    const markup = renderToolbar()

    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('aria-controls="account-filters"')
    expect(markup).toContain('id="account-filters"')
    expect(markup).toContain('hidden')
    expect(markup).toContain('lg:contents')
    // 收起只是 display:none：四个下拉仍各挂载一次，展开不会重置或重建控件。
    expect(markup.match(/aria-label="标签筛选"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="站点筛选"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="邮箱筛选"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="状态筛选"/g)).toHaveLength(1)
  })

  it('switches the panel between collapsed and expanded classes', () => {
    expect(accountFiltersPanelClassName(false)).toContain('hidden')
    expect(accountFiltersPanelClassName(false)).toContain('lg:contents')
    expect(accountFiltersPanelClassName(false)).toContain('flex-wrap')
    expect(accountFiltersPanelClassName(true)).not.toContain('hidden')
    expect(accountFiltersPanelClassName(true)).toContain('flex')
  })

  it('lays the collapsed panel out as tag and status halves, then full-width email and site rows', () => {
    const markup = renderToolbar()

    // 第一行标签与状态各占一半，邮箱与站点 < sm 各自铺满整行（w-full 覆盖默认的半宽）。
    expect(markup).toContain('order-3 w-full sm:w-44 lg:order-4')
    expect(markup).toContain('order-4 w-full sm:w-44 lg:order-3')
    expect(markup).toContain('flex-wrap')
  })

  it('counts the tag, site, email and status facets on the collapsed toggle', () => {
    expect(countActiveFilters(null, null, null, 'all')).toBe(0)
    expect(countActiveFilters('work', null, null, 'all')).toBe(1)
    expect(countActiveFilters(null, 3, null, 'all')).toBe(1)
    expect(countActiveFilters(null, null, 'dev@example.com', 'all')).toBe(1)
    expect(countActiveFilters(null, null, null, 'inactive')).toBe(1)
    expect(countActiveFilters('work', 3, 'dev@example.com', 'active')).toBe(4)

    const none = renderToolbar()
    expect(none).toContain('aria-label="筛选"')
    const filtered = renderToolbar('search', 'work', { site: 3, active: 'inactive' })
    expect(filtered).toContain('aria-label="筛选，3 项已生效"')
    expect(filtered).toContain('>3</span>')
    const all = renderToolbar('search', 'work', {
      site: 3,
      email: 'dev@example.com',
      active: 'inactive',
    })
    expect(all).toContain('aria-label="筛选，4 项已生效"')
  })

  it('gives the clear action a 40px touch target on mobile', () => {
    const markup = renderToolbar('', 'work', { onClearFilters: vi.fn() })

    // 折叠状态下摘要与清除入口仍可见；移动端热区 40px，桌面保持紧凑高度。
    expect(markup).toContain('已筛选：标签「work」')
    expect(markup).toContain('清除筛选')
    expect(markup).toContain('h-10')
    expect(markup).toContain('lg:h-8')
  })
})

describe('AccountToolbar keyboard order', () => {
  it('keeps the narrow-screen create entry before the collapsible filter panel', () => {
    expect(accountToolbarOrder(false)).toEqual(['search', 'toggle', 'create', 'panel', 'summary'])
  })

  it('puts the tag, site and status filters before create on desktop', () => {
    expect(accountToolbarOrder(true)).toEqual(['search', 'toggle', 'panel', 'summary', 'create'])
  })

  it('renders the desktop DOM in visual order with the facets before create', () => {
    const markup = renderToolbar('', null, { desktopLayout: true })

    // 桌面视觉是搜索 → 标签 → 站点 → 邮箱 → 状态 → 新建，Tab 顺序必须与 DOM 顺序一致。
    expect(markup.indexOf('aria-label="标签筛选"')).toBeLessThan(
      markup.indexOf('aria-label="站点筛选"'),
    )
    expect(markup.indexOf('aria-label="站点筛选"')).toBeLessThan(
      markup.indexOf('aria-label="邮箱筛选"'),
    )
    expect(markup.indexOf('aria-label="邮箱筛选"')).toBeLessThan(
      markup.indexOf('aria-label="状态筛选"'),
    )
    expect(markup.indexOf('aria-label="状态筛选"')).toBeLessThan(markup.indexOf('新建账号'))
  })

  it('renders the narrow DOM in visual order', () => {
    const markup = renderToolbar()

    expect(markup.indexOf('新建账号')).toBeLessThan(markup.indexOf('aria-label="标签筛选"'))
  })

  it('orders the narrow panel DOM as tag, status, email, site to match the visual rows', () => {
    expect(accountFiltersPanelOrder(false)).toEqual(['tag', 'status', 'email', 'site'])
  })

  it('orders the desktop panel DOM as tag, site, email, status to match the visual row', () => {
    expect(accountFiltersPanelOrder(true)).toEqual(['tag', 'site', 'email', 'status'])
  })

  it('renders the narrow panel DOM in visual order with the email facet after the status', () => {
    const markup = renderToolbar()

    // 窄屏第一行是标签与状态、邮箱与站点各自铺满一行；Tab 顺序跟随 DOM，必须与之一致。
    expect(markup.indexOf('aria-label="标签筛选"')).toBeLessThan(
      markup.indexOf('aria-label="状态筛选"'),
    )
    expect(markup.indexOf('aria-label="状态筛选"')).toBeLessThan(
      markup.indexOf('aria-label="邮箱筛选"'),
    )
    expect(markup.indexOf('aria-label="邮箱筛选"')).toBeLessThan(
      markup.indexOf('aria-label="站点筛选"'),
    )
  })

  it('renders the desktop panel DOM in visual order with the email facet after the site', () => {
    const markup = renderToolbar('', null, { desktopLayout: true })

    // 桌面四个下拉同一行，顺序是标签、站点、邮箱、状态。
    expect(markup.indexOf('aria-label="标签筛选"')).toBeLessThan(
      markup.indexOf('aria-label="站点筛选"'),
    )
    expect(markup.indexOf('aria-label="站点筛选"')).toBeLessThan(
      markup.indexOf('aria-label="邮箱筛选"'),
    )
    expect(markup.indexOf('aria-label="邮箱筛选"')).toBeLessThan(
      markup.indexOf('aria-label="状态筛选"'),
    )
  })
})

describe('AccountToolbar breakpoint focus', () => {
  it('moves focus from a collapsing filter control to the filter toggle', () => {
    for (const focused of ['tag', 'site', 'email', 'status'] as const) {
      expect(
        resolveToolbarFocusFallback({ desktopLayout: false, filtersOpen: false, focused }),
      ).toBe('toggle')
    }
  })

  it('keeps the filter control when the panel stays open', () => {
    expect(
      resolveToolbarFocusFallback({ desktopLayout: false, filtersOpen: true, focused: 'tag' }),
    ).toBeNull()
    expect(
      resolveToolbarFocusFallback({ desktopLayout: false, filtersOpen: true, focused: 'site' }),
    ).toBeNull()
    expect(
      resolveToolbarFocusFallback({ desktopLayout: false, filtersOpen: true, focused: 'email' }),
    ).toBeNull()
  })

  it('moves focus off the disappearing filter toggle at desktop', () => {
    expect(
      resolveToolbarFocusFallback({ desktopLayout: true, filtersOpen: false, focused: 'toggle' }),
    ).toBe('tag')
  })

  it('leaves visible controls alone', () => {
    expect(
      resolveToolbarFocusFallback({ desktopLayout: true, filtersOpen: false, focused: 'status' }),
    ).toBeNull()
    expect(
      resolveToolbarFocusFallback({ desktopLayout: false, filtersOpen: true, focused: 'toggle' }),
    ).toBeNull()
  })
})

describe('AccountToolbar active filter summary', () => {
  it('describes only the tag, site, email and status facets, never the search term', () => {
    expect(describeActiveFilters(null, null, null, 'all')).toBeNull()
    expect(describeActiveFilters('work', null, null, 'all')).toBe('已筛选：标签「work」')
    expect(describeActiveFilters(null, '站点「GitHub」', null, 'all')).toBe(
      '已筛选：站点「GitHub」',
    )
    expect(describeActiveFilters(null, null, '邮箱「dev@example.com」', 'all')).toBe(
      '已筛选：邮箱「dev@example.com」',
    )
    expect(describeActiveFilters(null, null, null, 'inactive')).toBe('已筛选：已停用')
    expect(
      describeActiveFilters('work', '站点「GitHub」', '邮箱「dev@example.com」', 'active'),
    ).toBe('已筛选：标签「work」 · 站点「GitHub」 · 邮箱「dev@example.com」 · 启用')
    // 选中的站点已无账号时按固定文案显示，不再包一层「站点「」」。
    expect(describeActiveFilters(null, '站点（已无账号）', null, 'all')).toBe(
      '已筛选：站点（已无账号）',
    )
    // 选中的邮箱已无账号时同样按固定文案显示。
    expect(describeActiveFilters(null, null, '邮箱（已无账号）', 'all')).toBe(
      '已筛选：邮箱（已无账号）',
    )
  })

  it('shows the summary and a clear entry only when a facet filter is active', () => {
    const none = renderToolbar()
    expect(none).not.toContain('已筛选')
    expect(none).not.toContain('清除筛选')

    const tagged = renderToolbar('', 'work', { onClearFilters: vi.fn() })
    expect(tagged).toContain('已筛选：标签「work」')
    expect(tagged).toContain('清除筛选')
    expect(tagged).toContain('role="status"')
  })

  it('shows the email in the summary when an email filter is set and counts it as a facet', () => {
    // 候选里有这个邮箱（大小写不同也算同一个）：摘要显示候选的原始写法。
    const markup = renderToolbar('', null, {
      email: 'dev@example.com',
      emails: [{ email: 'Dev@Example.com', count: 1 }],
      emailsLoaded: true,
      onClearFilters: vi.fn(),
    })

    expect(markup).toContain('已筛选：邮箱「Dev@Example.com」')
    expect(markup).toContain('aria-label="筛选，1 项已生效"')
  })

  it('marks a selected email missing from the authoritative candidates in the trigger and summary', () => {
    const markup = renderToolbar('', null, {
      email: 'gone@example.com',
      emails: [{ email: 'Dev@Example.com', count: 1 }],
      emailsLoaded: true,
      onClearFilters: vi.fn(),
    })

    expect(triggerText(markup, '邮箱筛选')).toBe('邮箱（已无账号）')
    expect(summaryText(markup)).toBe('已筛选：邮箱（已无账号）')
    expect(markup).toContain('清除筛选')
  })

  it('keeps the raw email value instead of marking it missing while candidates are unavailable', () => {
    // 尚无可用快照（无缓存的初始加载、失败或重试中）：不清筛选，也不把未取到数据当成不存在。
    const markup = renderToolbar('', null, {
      email: 'dev@example.com',
      emails: [],
      emailsLoaded: false,
      onClearFilters: vi.fn(),
    })

    expect(triggerText(markup, '邮箱筛选')).toBe('邮箱「dev@example.com」')
    expect(summaryText(markup)).toBe('已筛选：邮箱「dev@example.com」')
    expect(markup).not.toContain('已无账号')
    expect(markup).toContain('清除筛选')
  })

  it('shows the status-only summary when only the active filter is set', () => {
    const markup = renderToolbar('', null, { active: 'inactive', onClearFilters: vi.fn() })

    expect(markup).toContain('已筛选：已停用')
  })

  it('omits the clear entry without a handler while keeping the summary', () => {
    const markup = renderToolbar('', 'work')

    expect(markup).toContain('已筛选：标签「work」')
    expect(markup).not.toContain('清除筛选')
  })
})

describe('AccountToolbar site facet', () => {
  const sites = [
    { id: 11, name: 'GitHub', count: 3 },
    { id: 4, name: 'Vercel', count: 1 },
  ]

  it('shows the selected site name in the summary and counts it as a facet', () => {
    const markup = renderToolbar('', null, {
      site: 11,
      sites,
      sitesLoaded: true,
      onClearFilters: vi.fn(),
    })

    expect(markup).toContain('已筛选：站点「GitHub」')
    expect(markup).toContain('aria-label="筛选，1 项已生效"')
  })

  it('marks a selected site missing from the authoritative candidates in the trigger and summary', () => {
    // 编号 99 不在已成功取得的候选里：该站点已无账号或已被删除。
    const markup = renderToolbar('', null, {
      site: 99,
      sites,
      sitesLoaded: true,
      onClearFilters: vi.fn(),
    })

    expect(triggerText(markup, '站点筛选')).toBe('站点（已无账号）')
    expect(summaryText(markup)).toBe('已筛选：站点（已无账号）')
    expect(markup).toContain('清除筛选')
  })

  it('keeps the site number in the trigger and summary while candidates are unavailable', () => {
    // 尚无可用快照（无缓存的初始加载、失败或重试中）：筛选保留，触发器与摘要都不用「已无账号」。
    const markup = renderToolbar('', null, {
      site: 99,
      sites: [],
      sitesLoaded: false,
      onClearFilters: vi.fn(),
    })

    expect(triggerText(markup, '站点筛选')).toBe('站点 #99')
    expect(summaryText(markup)).toBe('已筛选：站点 #99')
    expect(markup).not.toContain('已无账号')
    expect(markup).toContain('清除筛选')
  })
})

describe('AccountToolbar email facet', () => {
  const emails = [
    { email: 'Dev@Example.com', count: 3 },
    { email: 'ops@example.com', count: 1 },
  ]

  it('matches the lower-case selected email case-insensitively and shows the candidate original casing', () => {
    const markup = renderToolbar('', null, {
      email: 'dev@example.com',
      emails,
      emailsLoaded: true,
      onClearFilters: vi.fn(),
    })

    expect(triggerText(markup, '邮箱筛选')).toBe('Dev@Example.com')
    expect(summaryText(markup)).toBe('已筛选：邮箱「Dev@Example.com」')
    expect(markup).not.toContain('已无账号')
  })

  it('keeps the email value in the trigger while unavailable instead of the missing label', () => {
    const markup = renderToolbar('', null, {
      email: 'gone@example.com',
      emails: [],
      emailsLoaded: false,
    })

    expect(triggerText(markup, '邮箱筛选')).toBe('邮箱「gone@example.com」')
    expect(summaryText(markup)).toBe('已筛选：邮箱「gone@example.com」')
    expect(markup).not.toContain('已无账号')
  })
})

describe('AccountToolbar candidate errors', () => {
  it('does not render candidate error rows or alerts inside the toolbar', () => {
    const markup = renderToolbar('', 'work', {
      tags: [{ name: 'work', count: 2 }],
      sites: [{ id: 11, name: 'GitHub', count: 3 }],
      emails: [{ email: 'Dev@Example.com', count: 1 }],
      sitesLoaded: true,
      emailsLoaded: true,
    })

    // 候选失败提示由页面在工具栏外统一展示；工具栏控件之间不再出现错误行。
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="站点筛选"')
    expect(markup).toContain('aria-label="邮箱筛选"')
    expect(markup).not.toContain('role="alert"')
    expect(markup).not.toContain('加载失败')
  })
})
