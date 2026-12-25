import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AccountRow } from '@/api'
import { makeAccount } from './account-fixture'
import { AccountCardList } from '../AccountCardList'
import type { AccountCardListProps } from '../AccountCardList'

const mocks = vi.hoisted(() => ({
  copies: [] as { value: string; field: string; label: string }[],
  switches: [] as { label: string; toggling: boolean; active: boolean }[],
}))

vi.mock('../AccountCopyButton', () => ({
  AccountCopyButton: (props: { value: string; field: string; label: string }) => {
    mocks.copies.push(props)
    return <button type="button" aria-label={props.label} />
  },
}))

vi.mock('../AccountActiveSwitch', () => ({
  AccountActiveSwitch: (props: { account: AccountRow; toggling: boolean; label: string }) => {
    mocks.switches.push({
      label: props.label,
      toggling: props.toggling,
      active: props.account.is_active,
    })
    return <button type="button" role="switch" aria-label={props.label} />
  },
}))

vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
}))

const account = makeAccount({
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注',
  is_active: true,
})

const noop = vi.fn()

function renderCards(
  overrides: Partial<AccountCardListProps> = {},
  row: AccountRow = account,
): string {
  return renderToStaticMarkup(
    <AccountCardList
      accounts={[row]}
      onToggleActive={noop}
      togglingIds={new Set()}
      onEdit={noop}
      onCreateFrom={noop}
      onDelete={noop}
      onEmailFilter={noop}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  mocks.copies = []
  mocks.switches = []
})

describe('AccountCardList', () => {
  it('renders a compact 3-line card with name, identifier, email, sites summary and actions', () => {
    const markup = renderCards(
      { onView: noop },
      makeAccount({
        ...account,
        sites: [
          { id: 1, name: 'GitHub' },
          { id: 2, name: 'Vercel' },
        ],
      }),
    )

    expect(markup).toContain('GitHub 工作号')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('GitHub · Vercel')
    expect(markup).toContain('aria-label="查看 GitHub 工作号 详情"')
    // 标签、密码库位置和备注收敛进详情抽屉。
    expect(markup).not.toContain('代码托管')
    expect(markup).not.toContain('1Password / 工作保险库')
    expect(markup).not.toContain('第一行备注')
    expect(markup).toContain('aria-label="复制 GitHub 工作号 的登录账号"')
    expect(markup).toContain('aria-label="编辑 GitHub 工作号"')
    expect(markup).toContain('aria-label="更多操作：GitHub 工作号"')
  })

  it('keeps the detail trigger and active switch as separate controls', () => {
    const markup = renderCards({ onView: noop })

    expect(markup).not.toContain('role="button"')
    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain('aria-label="查看 GitHub 工作号 详情"')
    // 详情触发器是空按钮，不包裹开关；开关是独立控件。
    expect(markup).toMatch(/<button type="button" data-dialog-opener=""[^>]*><\/button>/)
    expect(markup).toContain('role="switch"')
  })

  it('shows only the identifier once when the name is missing or matches it', () => {
    const missing = renderCards({}, { ...account, name: null, identifier: '007-Dev' })
    expect(missing.match(/>007-Dev<\/span>/g)).toHaveLength(1)

    const equal = renderCards({}, { ...account, name: '007-Dev@example.com' })
    expect(equal.match(/>007-Dev@example\.com<\/span>/g)).toHaveLength(1)
  })

  it('falls back to password location on the second line when email is absent', () => {
    const markup = renderCards({}, { ...account, email: null })
    expect(markup).toContain('1Password / 工作保险库')
  })

  it('wires copy and active switch with accessible labels', () => {
    renderCards({ togglingIds: new Set([1]) })

    expect(mocks.copies).toMatchObject([
      {
        value: '007-Dev@example.com',
        field: 'identifier',
        label: '复制 GitHub 工作号 的登录账号',
      },
    ])
    expect(mocks.switches).toEqual([
      { label: '切换 GitHub 工作号 的启用状态', toggling: true, active: true },
    ])
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const empty = renderCards({ accounts: [], onCreate: noop })
    expect(empty).toContain('还没有账号')
    expect(empty).toContain('新建账号')
    expect(empty).not.toContain('清除筛选')

    const filtered = renderCards({ accounts: [], filtered: true, onClearFilters: noop })
    expect(filtered).toContain('没有符合条件的账号')
    expect(filtered).toContain('清除筛选')
  })
})
