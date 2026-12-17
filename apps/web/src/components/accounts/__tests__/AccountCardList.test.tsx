import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'
import type { AccountRow } from '@/api'
import { AccountCardList } from '../AccountCardList'
import { makeAccount } from './account-fixture'

const account = makeAccount({
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
})

const mocks = vi.hoisted(() => ({
  copies: [] as { value: string; field: string; label: string; className?: string }[],
  switchProps: undefined as
    | {
        account: AccountRow
        toggling: boolean
        label: string
        className?: string
        onToggle: (account: AccountRow) => void
      }
    | undefined,
  buttons: {} as Record<string, (() => void) | undefined>,
  menuItems: [] as { select?: () => void }[],
  menuContent: undefined as { onCloseAutoFocus?: (event: Event) => void } | undefined,
}))

// 复制按钮用替身记录 props：验证复制的是实际字段值而不是展示名称。
vi.mock('../AccountCopyButton', () => ({
  AccountCopyButton: ({
    value,
    field,
    label,
    className,
  }: {
    value: string
    field: string
    label: string
    className?: string
  }) => {
    mocks.copies.push({ value, field, label, className })
    return (
      <button type="button" aria-label={label} data-copy-value={value} data-copy-field={field} />
    )
  },
}))

// 开关用替身记录 props；启用状态与请求中标记由真实组件负责，卡片的接线在这里验证。
vi.mock('../AccountActiveSwitch', () => ({
  AccountActiveSwitch: (props: {
    account: AccountRow
    toggling: boolean
    label: string
    className?: string
    onToggle: (account: AccountRow) => void
  }) => {
    mocks.switchProps = props
    return (
      <button
        type="button"
        role="switch"
        aria-label={props.label}
        aria-disabled={props.toggling || undefined}
        data-toggling={String(props.toggling)}
      />
    )
  },
}))

// Button 替身按 aria-label 记录 onClick，用来验证编辑按钮把整条账号传回页面。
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

// DropdownMenu 的内容经 Portal 挂载，静态渲染输出为空；用替身记录菜单项与关闭时机。
vi.mock('@/components/ui/dropdown-menu', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) => <div data-stub={tag}>{children}</div>
  return {
    DropdownMenu: passthrough('menu'),
    DropdownMenuTrigger: passthrough('trigger'),
    DropdownMenuContent: ({
      children,
      onCloseAutoFocus,
    }: {
      children?: ReactNode
      onCloseAutoFocus?: (event: Event) => void
    }) => {
      mocks.menuContent = { onCloseAutoFocus }
      return <div data-stub="content">{children}</div>
    },
    DropdownMenuItem: ({
      children,
      onSelect,
      variant,
    }: {
      children?: ReactNode
      onSelect?: () => void
      variant?: string
    }) => {
      mocks.menuItems.push({ select: onSelect })
      return (
        <div data-stub="item" data-variant={variant}>
          {children}
        </div>
      )
    },
    DropdownMenuSeparator: passthrough('separator'),
  }
})

const handlers = {
  onToggleActive: vi.fn(),
  onEdit: vi.fn(),
  onCreateFrom: vi.fn(),
  onDelete: vi.fn(),
  onEmailFilter: vi.fn(),
}

function renderList(
  overrides: Partial<Parameters<typeof AccountCardList>[0]> = {},
  row: AccountRow = account,
): string {
  mocks.copies = []
  mocks.switchProps = undefined
  mocks.buttons = {}
  mocks.menuItems = []
  mocks.menuContent = undefined
  return renderToStaticMarkup(
    <AccountCardList accounts={[row]} togglingIds={new Set()} {...handlers} {...overrides} />,
  )
}

/** 模拟菜单关闭；真实 Radix 会在关闭动画结束后调用 onCloseAutoFocus。 */
function closeMenu() {
  mocks.menuContent?.onCloseAutoFocus?.({ preventDefault: vi.fn() } as unknown as Event)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('AccountCardList fields', () => {
  it('shows the name, identifier, email, tags, password location and notes preview', () => {
    const markup = renderList()

    expect(markup).toContain('GitHub 工作号')
    expect(markup).toContain('title="GitHub 工作号"')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('title="007-Dev@example.com"')
    expect(markup).toContain('绑定邮箱')
    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('title="dev@example.com"')
    expect(markup).toContain('aria-label="GitHub 工作号 的标签"')
    expect(markup).toContain('>work</span>')
    expect(markup).toContain('>代码托管</span>')
    expect(markup).toContain('密码库位置')
    expect(markup).toContain('1Password / 工作保险库')
    expect(markup).toContain('aria-label="查看 GitHub 工作号 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('whitespace-pre-wrap')
  })

  it('marks each card for the toggle focus fallback and lays cards in one or two columns', () => {
    const markup = renderList()

    expect(markup).toContain('data-account-row="1"')
    expect(markup).toContain('md:grid-cols-2')
    expect(markup).toContain('min-h-10')
  })

  it('shows only the identifier once when the name is missing', () => {
    const markup = renderList({}, { ...account, name: null })

    expect(markup.match(/>007-Dev@example\.com</g)).toHaveLength(1)
    expect(markup).toContain('font-mono text-[15px]')
    expect(markup).toContain('break-all')
    expect(markup).not.toContain('title="GitHub 工作号"')
  })

  it('shows only the identifier once when the name equals it', () => {
    const markup = renderList({}, { ...account, name: '007-Dev@example.com' })

    expect(markup.match(/>007-Dev@example\.com</g)).toHaveLength(1)
    expect(markup).toContain('font-mono text-[15px]')
  })

  it('shows the sites line joined with dots and the full list as the title', () => {
    const row = makeAccount({
      sites: [
        { id: 1, name: 'GitHub' },
        { id: 2, name: 'Vercel' },
        { id: 3, name: 'Cloudflare' },
      ],
    })
    const markup = renderList({}, row)

    expect(markup).toContain('>站点</span>')
    expect(markup).toContain('GitHub · Vercel · Cloudflare')
    expect(markup).toContain('title="GitHub · Vercel · Cloudflare"')
    // 超长时整行截断，完整内容靠 title 提示。
    expect(markup).toContain('truncate text-foreground/85')
  })

  it('hides the sites line when the account has no sites', () => {
    const markup = renderList({}, { ...account, sites: [] })

    expect(markup).not.toContain('>站点</span>')
  })

  it('hides optional fields instead of showing placeholders', () => {
    const markup = renderList(
      {},
      { ...account, name: null, email: null, tags: [], password_location: null, notes: null },
    )

    expect(markup).not.toContain('绑定邮箱')
    expect(markup).not.toContain(' 的标签"')
    expect(markup).not.toContain('密码库位置')
    expect(markup).not.toContain('的完整备注')
    expect(markup).not.toContain('—')
    // 没有邮箱就没有筛选入口。
    expect(markup).not.toContain('aria-label="按邮箱')
    expect(mocks.copies).toHaveLength(1)
  })

  it('keeps long values reachable through titles or wrapping classes', () => {
    const email = 'very-long-mailbox-address-for-truncation-coverage@example.com'
    const markup = renderList({}, { ...account, email })

    // 名称与登录账号用省略号并保留完整 title；绑定邮箱是筛选按钮，文字块截断而
    // title 与读屏名称保留完整邮箱；标签、密码位置换行；备注在弹窗看全文。
    expect(markup).toContain('truncate font-medium')
    expect(markup).toContain('truncate font-mono text-xs')
    expect(markup).toContain('break-all rounded-full')
    expect(markup).toContain(`aria-label="按邮箱 ${email} 筛选"`)
    expect(markup).toContain(`title="${email}"`)
    expect(markup).toContain(`<span class="min-w-0 truncate">${email}</span>`)
  })
})

describe('AccountCardList actions', () => {
  it('copies the actual identifier and email, preserving leading zeros and case', () => {
    renderList({}, { ...account, name: null, identifier: '00912', email: '00Lead@Example.com' })

    expect(mocks.copies).toEqual([
      {
        value: '00912',
        field: 'identifier',
        label: '复制 00912 的登录账号',
        className: 'size-8 -mr-1.5',
      },
      {
        value: '00Lead@Example.com',
        field: 'email',
        label: '复制 00912 的绑定邮箱',
        className: 'size-8 -mr-1.5',
      },
    ])
  })

  it('offers no email copy when the email is empty', () => {
    renderList({}, { ...account, email: null })

    expect(mocks.copies.map((copy) => copy.field)).toEqual(['identifier'])
  })

  it('filters by the clicked email through a button readable as such', () => {
    renderList({}, { ...account, email: 'Dev@Example.com' })

    // 可访问名称说明动作；点击把原始邮箱（大小写原样）交回页面，归一小写由页面统一处理。
    expect(mocks.buttons['按邮箱 Dev@Example.com 筛选']).toEqual(expect.any(Function))
    mocks.buttons['按邮箱 Dev@Example.com 筛选']?.()
    expect(handlers.onEmailFilter).toHaveBeenCalledWith('Dev@Example.com')
  })

  it('wires the switch with its label, pending marker and toggle payload', () => {
    renderList({ togglingIds: new Set([1]) })

    expect(mocks.switchProps).toMatchObject({
      label: '切换 GitHub 工作号 的启用状态',
      toggling: true,
    })
    expect(mocks.switchProps?.className).toContain('mt-0.5')
    mocks.switchProps?.onToggle(account)
    expect(handlers.onToggleActive).toHaveBeenCalledWith(account)
  })

  it('passes the whole account to edit', () => {
    renderList()

    mocks.buttons['编辑 GitHub 工作号']?.()
    expect(handlers.onEdit).toHaveBeenCalledWith(account)
  })

  it('blocks editing on a toggling card while other cards stay operable', () => {
    const other: AccountRow = { ...account, id: 2, identifier: 'ops@example.com', name: null }
    const markup = renderList({ accounts: [account, other], togglingIds: new Set([1]) })

    // 正在启停的卡片：编辑按钮带 aria-disabled 且点击被拦截；其他卡片照常打开编辑。
    expect(/aria-disabled="true"[^>]*aria-label="编辑 GitHub 工作号"/.test(markup)).toBe(true)
    mocks.buttons['编辑 GitHub 工作号']?.()
    expect(handlers.onEdit).not.toHaveBeenCalled()

    mocks.buttons['编辑 ops@example.com']?.()
    expect(handlers.onEdit).toHaveBeenCalledWith(other)
  })

  it('opens create-from and delete only after the menu closes, passing the account', () => {
    renderList()

    mocks.menuItems[0]?.select?.()
    expect(handlers.onCreateFrom).not.toHaveBeenCalled()
    closeMenu()
    expect(handlers.onCreateFrom).toHaveBeenCalledWith(account)

    mocks.menuItems[1]?.select?.()
    expect(handlers.onDelete).not.toHaveBeenCalled()
    closeMenu()
    expect(handlers.onDelete).toHaveBeenCalledWith(account)
  })

  it('offers the more menu with create-from and delete entries', () => {
    const markup = renderList()

    expect(markup).toContain('aria-label="更多操作：GitHub 工作号"')
    expect(markup).toContain('以此新建')
    expect(markup).toContain('删除')
  })
})

describe('AccountCardList empty states', () => {
  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <AccountCardList
        accounts={[]}
        filtered
        onClearFilters={vi.fn()}
        togglingIds={new Set()}
        {...handlers}
      />,
    )
    const empty = renderToStaticMarkup(
      <AccountCardList accounts={[]} togglingIds={new Set()} {...handlers} />,
    )

    expect(filtered).toContain('没有符合条件的账号')
    expect(filtered).toContain('清除筛选')
    expect(empty).toContain('还没有账号')
    expect(empty).toContain('点击「新建账号」添加第一个账号')
    expect(empty).not.toContain('清除筛选')
  })
})
