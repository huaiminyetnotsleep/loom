import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AccountRow } from '@/api'
import { accountDisplayLabel } from '../account-label'
import { tableHeadAndRowTags } from '@/components/shared/__tests__/table-markup'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { ACCOUNT_TABLE_COLUMNS, AccountTable } from '../AccountTable'
import { makeAccount } from './account-fixture'

const account = makeAccount({
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
})

const mocks = vi.hoisted(() => ({
  copies: [] as { value: string; field: string; label: string }[],
}))

// 复制按钮用替身记录 props：验证复制的是实际字段值而不是展示名称。
vi.mock('../AccountCopyButton', () => ({
  AccountCopyButton: ({ value, field, label }: { value: string; field: string; label: string }) => {
    mocks.copies.push({ value, field, label })
    return (
      <button type="button" aria-label={label} data-copy-value={value} data-copy-field={field} />
    )
  },
}))

// DropdownMenu 的内容经 Portal 挂载，静态渲染输出为空；用透传替身验证菜单项文案。
vi.mock('@/components/ui/dropdown-menu', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) => <div data-stub={tag}>{children}</div>
  return {
    DropdownMenu: passthrough('menu'),
    DropdownMenuTrigger: passthrough('trigger'),
    DropdownMenuContent: passthrough('content'),
    DropdownMenuItem: passthrough('item'),
    DropdownMenuSeparator: passthrough('separator'),
  }
})

// Tooltip 的内容同样经 Portal 挂载；用透传替身展开悬浮提示文案。
vi.mock('@/components/ui/tooltip', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) => <div data-stub={tag}>{children}</div>
  return {
    Tooltip: passthrough('tooltip'),
    TooltipTrigger: passthrough('tooltip-trigger'),
    TooltipContent: passthrough('tooltip-content'),
    TooltipProvider: passthrough('tooltip-provider'),
  }
})

const noop = vi.fn()
const emailFilter = vi.fn()

function renderTable(
  overrides: Partial<Parameters<typeof AccountTable>[0]> = {},
  row: AccountRow = account,
): string {
  mocks.copies = []
  emailFilter.mockClear()
  return renderToStaticMarkup(
    <AccountTable
      accounts={[row]}
      onToggleActive={noop}
      togglingIds={new Set()}
      onEdit={noop}
      onCreateFrom={noop}
      onDelete={noop}
      onEmailFilter={emailFilter}
      {...overrides}
    />,
  )
}

describe('accountDisplayLabel', () => {
  it('uses the name only when it exists and differs from the identifier', () => {
    expect(accountDisplayLabel(account)).toBe('GitHub 工作号')
    expect(accountDisplayLabel({ ...account, name: null })).toBeNull()
    expect(accountDisplayLabel({ ...account, name: account.identifier })).toBeNull()
  })
})

describe('AccountTable columns', () => {
  it('renders the six streamlined columns in order, with actions last', () => {
    const markup = renderTable()

    const headerOrder = ['账号', '绑定邮箱', '站点', '密码库位置', '状态', '操作'].map((label) =>
      markup.indexOf(`${label}</th>`),
    )
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
    expect(markup).not.toContain('标签</th>')
    expect(markup).not.toContain('备注</th>')
  })

  it('offers copy, the active switch, editing and a more menu in every row', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="编辑 GitHub 工作号"')
    expect(markup).toContain('aria-label="更多操作：GitHub 工作号"')
    expect(markup).toContain('以此新建')
    expect(markup).toContain('删除')
    expect(markup).toContain('role="switch"')
  })

  it('labels the actions with the identifier when there is no display name', () => {
    const markup = renderTable({}, { ...account, name: null })

    expect(markup).toContain('aria-label="编辑 007-Dev@example.com"')
    expect(markup).toContain('aria-label="更多操作：007-Dev@example.com"')
    expect(markup).toContain('aria-label="复制 007-Dev@example.com 的登录账号"')
  })
})

describe('AccountTable account cell', () => {
  it('shows the name as the title and the identifier as the mono subtitle', () => {
    const markup = renderTable()

    expect(markup).toContain('GitHub 工作号')
    expect(markup).toContain('title="GitHub 工作号"')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('title="007-Dev@example.com"')
    expect(markup).toContain('truncate font-mono text-xs')
  })

  it('shows only the identifier once when the name is missing, preserving case and leading zeros', () => {
    const markup = renderTable({}, { ...account, name: null, identifier: '007-Dev' })

    // 标签、备注与复制按钮的 aria-label 里也会出现登录账号，这里只数单元格正文的那一次。
    expect(markup.match(/>007-Dev<\/span>/g)).toHaveLength(1)
    expect(markup).not.toContain('title="GitHub 工作号"')
    expect(markup).toContain('007-Dev')
    expect(markup).toContain('break-all')
  })

  it('shows only the identifier once when the name equals it', () => {
    const markup = renderTable({}, { ...account, name: '007-Dev@example.com' })

    expect(markup.match(/007-Dev@example\.com</g)).toHaveLength(1)
    expect(markup).not.toContain('truncate font-mono text-xs')
  })

  it('places the copy button after the identifier on the second line, keeping the name first', () => {
    const markup = renderTable()

    const name = markup.indexOf('title="GitHub 工作号"')
    const identifier = markup.indexOf('>007-Dev@example.com</span>')
    const copy = markup.indexOf('aria-label="复制 GitHub 工作号 的登录账号"')
    expect(name).toBeGreaterThan(-1)
    expect(identifier).toBeGreaterThan(-1)
    expect(copy).toBeGreaterThan(-1)
    expect(name).toBeLessThan(identifier)
    expect(identifier).toBeLessThan(copy)
  })

  it('places the copy button after the identifier on a single line when there is no name', () => {
    const markup = renderTable({}, { ...account, name: null, identifier: '007-Dev' })

    const identifier = markup.indexOf('>007-Dev</span>')
    const copy = markup.indexOf('aria-label="复制 007-Dev 的登录账号"')
    expect(identifier).toBeGreaterThan(-1)
    expect(copy).toBeGreaterThan(-1)
    expect(identifier).toBeLessThan(copy)
    expect(markup).not.toContain('title="GitHub 工作号"')
  })
})

describe('AccountTable copy actions', () => {
  it('copies the identifier itself, never the display name', () => {
    renderTable()

    expect(mocks.copies).toContainEqual({
      value: '007-Dev@example.com',
      field: 'identifier',
      label: '复制 GitHub 工作号 的登录账号',
    })
  })

  it('copies the email only when there is one', () => {
    renderTable()

    expect(mocks.copies).toContainEqual({
      value: 'dev@example.com',
      field: 'email',
      label: '复制 GitHub 工作号 的绑定邮箱',
    })
  })

  it('offers no email copy when the email is empty', () => {
    renderTable({}, { ...account, email: null })

    expect(mocks.copies).toHaveLength(1)
    expect(mocks.copies[0]?.field).toBe('identifier')
  })

  it('keeps the full value as typed, leading zeros included', () => {
    renderTable({}, { ...account, name: null, identifier: '00912', email: '00lead@example.com' })

    expect(mocks.copies).toEqual([
      { value: '00912', field: 'identifier', label: '复制 00912 的登录账号' },
      { value: '00lead@example.com', field: 'email', label: '复制 00912 的绑定邮箱' },
    ])
  })
})

describe('AccountTable optional columns', () => {
  it('shows the email with the full text as its title', () => {
    const markup = renderTable()

    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('title="dev@example.com"')
    expect(markup).toContain('truncate')
  })

  it('renders the email as a filter button readable as "filter by this email"', () => {
    const markup = renderTable()

    // 点邮箱把列表筛选到该邮箱：可访问名称说明动作，悬浮提示保留完整邮箱。
    expect(markup).toContain('aria-label="按邮箱 dev@example.com 筛选"')
    expect(markup).toContain('title="dev@example.com"')
  })

  it('renders no email filter button when the email is empty', () => {
    const markup = renderTable({}, { ...account, email: null })

    expect(markup).not.toContain('aria-label="按邮箱')
    expect(markup).toContain('>—</span>')
  })

  it('renders placeholders for missing email, sites and password location', () => {
    const markup = renderTable({}, { ...account, email: null, tags: [], password_location: null })

    expect((markup.match(/—/g) ?? []).length).toBe(3)
    expect(markup).not.toContain('aria-label="GitHub 工作号 的站点"')
  })

  it('renders site chips capped at two with an overflow count tooltip', () => {
    const row = makeAccount({
      sites: [
        { id: 1, name: 'GitHub' },
        { id: 2, name: 'Vercel' },
        { id: 3, name: 'Cloudflare' },
        { id: 4, name: 'Netlify' },
      ],
    })
    const markup = renderTable({}, row)

    expect(markup).toContain('aria-label="GitHub 工作号 的站点"')
    expect(markup).toContain('>GitHub</span>')
    expect(markup).toContain('>Vercel</span>')
    // 最多显示 2 个，其余收进 +N，完整名单在悬浮提示里。
    expect(markup).not.toContain('>Cloudflare</span>')
    expect(markup).toContain('>+2</span>')
    expect(markup).toContain('GitHub、Vercel、Cloudflare、Netlify')
    expect(markup).toContain('aria-label="GitHub 工作号 还有 2 个站点"')
  })

  it('keeps site names reachable through the title attribute', () => {
    const row = makeAccount({ sites: [{ id: 1, name: '很长的站点名称'.repeat(6) }] })
    const markup = renderTable({}, row)

    expect(markup).toContain(
      'title="很长的站点名称很长的站点名称很长的站点名称很长的站点名称很长的站点名称很长的站点名称"',
    )
  })

  it('shows the password location as plain text', () => {
    const markup = renderTable()

    expect(markup).toContain('1Password / 工作保险库')
    expect(markup).toContain('title="1Password / 工作保险库"')
    expect(markup).toContain('truncate')
  })
})

describe('AccountTable status column', () => {
  it('renders an enabled switch for active accounts instead of a read-only badge', () => {
    const markup = renderTable()

    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('aria-label="切换 GitHub 工作号 的启用状态"')
    expect(markup).not.toContain('bg-emerald-100')
    expect(markup).not.toContain('已停用')
  })

  it('renders an unchecked switch for disabled accounts', () => {
    const markup = renderTable({}, { ...account, is_active: false })

    expect(markup).toContain('data-state="unchecked"')
    expect(markup).not.toContain('data-state="checked"')
  })

  it('blocks editing only on the row whose toggle is pending', () => {
    const other: AccountRow = { ...account, id: 2, identifier: 'ops@example.com', name: null }
    const markup = renderToStaticMarkup(
      <AccountTable
        accounts={[account, other]}
        onToggleActive={noop}
        togglingIds={new Set([2])}
        onEdit={noop}
        onCreateFrom={noop}
        onDelete={noop}
        onEmailFilter={emailFilter}
      />,
    )

    // 正在启停的行：开关与编辑按钮都不可用；其他行的编辑不受影响。
    expect(/aria-disabled="true"[^>]*aria-label="编辑 ops@example\.com"/.test(markup)).toBe(true)
    expect(/aria-disabled="true"[^>]*aria-label="编辑 GitHub 工作号"/.test(markup)).toBe(false)
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(2)
  })

  it('keeps every edit button available when nothing is toggling', () => {
    const markup = renderTable()

    expect(markup).not.toContain('aria-disabled="true"')
  })
})

describe('AccountTable layout', () => {
  it('keeps the actions reachable and marks each row for focus checks', () => {
    const markup = renderTable()

    // shadcn Table 的内层容器才是横向滚动容器；更窄时从这里滚动，内容不被裁切。
    expect(markup).toContain('overflow-x-auto')
    expect(markup).toContain('data-account-row="1"')
    // 常用桌面内容宽度（约 704–736px）下，收紧后的最小列宽不再把操作列顶出右边界。
    expect(markup).not.toContain('min-w-48')
    expect(markup).not.toContain('min-w-36')
    expect(markup).toContain('min-w-44')
  })
})

describe('AccountTable empty states', () => {
  it('invites the first account when the list is empty', () => {
    const markup = renderTable({ accounts: [] })

    expect(markup).toContain('还没有账号')
    expect(markup).not.toContain('没有符合条件的账号')
  })

  it('offers clearing filters when a filtered list has no rows', () => {
    const markup = renderTable({ accounts: [], filtered: true, onClearFilters: noop })

    expect(markup).toContain('没有符合条件的账号')
    expect(markup).toContain('清除筛选')
  })

  it('shows no clearing button without a clear handler', () => {
    const markup = renderTable({ accounts: [], filtered: true })

    expect(markup).toContain('没有符合条件的账号')
    expect(markup).not.toContain('清除筛选')
  })

  it('keeps the empty-state placeholder row free of sticky action column styles', () => {
    const markup = renderTable({ accounts: [] })
    const body = markup.slice(markup.indexOf('<tbody'))
    const rowTag = body.match(/<tr[^>]*>/)?.[0] ?? ''
    const cellTag = body.match(/<td[^>]*>/)?.[0] ?? ''

    expect(cellTag).toContain('colSpan="6"')
    expect(rowTag).not.toContain('group/row')
    expect(cellTag).not.toMatch(/\blg:(?:sticky|right-0|z-|bg-|w-\[|before:|after:|group-)/)
  })
})

describe('AccountTable detail entry', () => {
  it('keeps the row clickable and adds a focusable named detail button without nesting controls', () => {
    const markup = renderTable({ onView: vi.fn() })

    expect(markup).toContain('cursor-pointer')
    expect(markup).not.toContain('role="button"')
    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain('aria-label="查看 GitHub 工作号 详情"')

    const rowTag = markup.match(/<tr[^>]*data-account-row="1"[^>]*>/)?.[0] ?? ''
    expect(rowTag).not.toContain('role="button"')
    expect(rowTag).not.toContain('tabindex')

    const detailButton =
      markup.match(
        /<button[^>]*data-dialog-opener=""[^>]*aria-label="查看 GitHub 工作号 详情"[^>]*>[\s\S]*?<\/button>/,
      )?.[0] ?? ''
    expect(detailButton).toContain('type="button"')
    expect(detailButton).toContain('>GitHub 工作号</button>')
    expect(detailButton.replace(/^<button[^>]*>/, '')).not.toContain('<button')
    expect(detailButton).not.toContain('<span')

    // 复制、邮箱筛选、开关、编辑和更多菜单保持各自的界面入口。
    expect(markup).toContain('aria-label="复制 GitHub 工作号 的登录账号"')
    expect(markup).toContain('aria-label="按邮箱 dev@example.com 筛选"')
    expect(markup).toContain('aria-label="切换 GitHub 工作号 的启用状态"')
    expect(markup).toContain('aria-label="编辑 GitHub 工作号"')
    expect(markup).toContain('aria-label="更多操作：GitHub 工作号"')
  })

  it('names the identifier as the detail button when there is no display name', () => {
    const markup = renderTable({ onView: vi.fn() }, { ...account, name: null })

    expect(markup).toContain('aria-label="查看 007-Dev@example.com 详情"')
    const detailButton =
      markup.match(
        /<button[^>]*data-dialog-opener=""[^>]*aria-label="查看 007-Dev@example\.com 详情"[^>]*>007-Dev@example\.com<\/button>/,
      )?.[0] ?? ''
    expect(detailButton).toContain('type="button"')
    expect(markup).toContain('aria-label="复制 007-Dev@example.com 的登录账号"')
  })

  it('omits the detail button when onView is not provided', () => {
    const markup = renderTable()

    expect(markup).not.toContain('data-dialog-opener')
    expect(markup).not.toContain('aria-label="查看 GitHub 工作号 详情"')
  })
})

describe('AccountTable rows', () => {
  it('renders one row per account', () => {
    const other: AccountRow = { ...account, id: 2, identifier: 'ops@example.com', name: null }
    const markup = renderToStaticMarkup(
      <AccountTable
        accounts={[account, other]}
        onToggleActive={noop}
        togglingIds={new Set()}
        onEdit={noop}
        onCreateFrom={noop}
        onDelete={noop}
        onEmailFilter={emailFilter}
      />,
    )

    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('ops@example.com')
    expect(markup.match(/<tr/g)).toHaveLength(3)
  })

  it('marks every header cell sticky for the scrollable table view', () => {
    const markup = renderToStaticMarkup(
      <AccountTable
        accounts={[account]}
        onToggleActive={noop}
        togglingIds={new Set()}
        onEdit={noop}
        onCreateFrom={noop}
        onDelete={noop}
        onEmailFilter={emailFilter}
      />,
    )

    // 吸顶类：位置固定、不透明背景；底线由单元格的 ::after 伪元素画出——折叠
    // 边框模式把单元格边框画在表格网格线上，不跟着吸顶走，单元格不带 border-b。
    // `<th` 后必须跟空白或 `>`，避免把 `<thead>` 也算进表头单元格。
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    expect(heads).toHaveLength(6)
    expect(ACCOUNT_TABLE_COLUMNS).toHaveLength(heads.length)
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

  it('drives the real header and cell classes from the six-column definition in order', () => {
    const markup = renderTable()
    const { heads, cells } = tableHeadAndRowTags(markup)

    expect(ACCOUNT_TABLE_COLUMNS).toHaveLength(6)
    expect(ACCOUNT_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'identifier',
      'email',
      'sites',
      'passwordLocation',
      'status',
      'actions',
    ])
    expect(ACCOUNT_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '账号',
      '绑定邮箱',
      '站点',
      '密码库位置',
      '状态',
      '操作',
    ])
    expect(heads).toHaveLength(ACCOUNT_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(ACCOUNT_TABLE_COLUMNS.length)
    // 表头与第一行单元格的宽度类逐列来自同一份列定义。
    ACCOUNT_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })
    // 操作列的表头和单元格带固定列类名与同一宽度。
    expect(heads[5]).toContain('lg:right-0')
    expect(heads[5]).toContain('lg:w-[76px]')
    expect(cells[5]).toContain('lg:sticky')
    expect(cells[5]).toContain('lg:right-0')
    expect(cells[5]).toContain('lg:w-[76px]')
  })

  it('fixes the actions header and cells to the right with the same opaque width on desktop', () => {
    const markup = renderTable()

    expect(markup.match(/<th[^>]*lg:right-0[^>]*>/g)).toHaveLength(1)
    const opsHead = markup.match(/<th[^>]*>操作<\/th>/)?.[0] ?? ''
    expect(opsHead).toContain('sticky top-0 z-10')
    expect(opsHead).toContain('lg:right-0')
    expect(opsHead).toContain('lg:w-[76px]')
    expect(opsHead).not.toContain('before:')

    expect(markup.match(/<td[^>]*lg:sticky[^>]*>/g)).toHaveLength(1)
    const opsCell = markup.match(/<td[^>]*lg:sticky[^>]*>/)?.[0] ?? ''
    expect(opsCell).toContain('lg:right-0')
    expect(opsCell).toContain('lg:z-[1]')
    expect(opsCell).toContain('lg:bg-background')
    expect(opsCell).toContain('lg:transition-colors')
    expect(opsCell).toContain(
      'lg:group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
    )
    expect(opsCell).toContain(
      'lg:group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
    )
    expect(opsCell).toContain('lg:group-data-[state=selected]/row:bg-muted')
    expect(opsCell).not.toContain('before:')
    expect(opsCell).not.toContain('border-l')
    // 固定列自己画底边线，最后一行不画；不依赖折叠边框模式下的行边线。
    for (const line of [
      'lg:after:pointer-events-none',
      'lg:after:absolute',
      'lg:after:inset-x-0',
      'lg:after:bottom-0',
      'lg:after:h-px',
      'lg:after:bg-border',
      'lg:after:content-[&#x27;&#x27;]',
      'lg:group-last/row:after:hidden',
    ]) {
      expect(opsCell).toContain(line)
    }
    expect(opsCell).not.toContain('border-b')

    const headWidth = opsHead.match(/lg:w-\[(\d+)px\]/)?.[1]
    const cellWidth = opsCell.match(/lg:w-\[(\d+)px\]/)?.[1]
    expect(headWidth).toBe('76')
    expect(cellWidth).toBe(headWidth)

    const rowTag = markup.match(/<tr[^>]*data-account-row="[^"]*"[^>]*>/)?.[0] ?? ''
    expect(rowTag).toContain('group/row')

    expect(markup).toMatch(/class="[^"]*\blg:scroll-pr-\[76px\]/)
  })

  it('renders the skeleton from the same column definitions with invisible typical content', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={ACCOUNT_TABLE_COLUMNS} rows={1} />)
    const body = markup.slice(markup.indexOf('<tbody'))

    // 表头与表体逐列沿用同一份列定义的宽度类。
    const { heads, cells } = tableHeadAndRowTags(markup)
    expect(heads).toHaveLength(ACCOUNT_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(ACCOUNT_TABLE_COLUMNS.length)
    ACCOUNT_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })

    // 随内容变宽的列保留不可见的典型内容，由它撑出与真实单元格一致的列宽和行高。
    for (const content of [
      '用户-账号',
      'user-account',
      'user@example.com',
      '域名-注册商',
      '域名-DNS',
      '密码库位置',
    ]) {
      expect(body).toContain(`<span class="invisible">${content}</span>`)
    }
    // 状态列用开关尺寸的占位条，操作列两个按钮方块。
    expect(body).toContain('h-[18.4px] w-8 shrink-0 rounded-full')
    expect(body.match(/size-7/g)).toHaveLength(2)
    // 行高由占位内容撑出，不再写死 h-11。
    for (const row of body.match(/<tr[\s>][^>]*>/g) ?? []) {
      expect(row).not.toContain('h-11')
    }
  })
})
