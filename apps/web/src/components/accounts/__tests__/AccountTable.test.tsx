import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import { AccountTable, accountDisplayLabel } from '../AccountTable'

const account: AccountRow = {
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: 'dev@example.com',
  tags: ['work', '代码托管'],
  password_location: '1Password / 工作保险库',
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

function renderTable(
  overrides: Partial<Parameters<typeof AccountTable>[0]> = {},
  row = account,
): string {
  return renderToStaticMarkup(<AccountTable accounts={[row]} onEdit={vi.fn()} {...overrides} />)
}

describe('accountDisplayLabel', () => {
  it('uses the name only when it exists and differs from the identifier', () => {
    expect(accountDisplayLabel(account)).toBe('GitHub 工作号')
    expect(accountDisplayLabel({ ...account, name: null })).toBeNull()
    expect(accountDisplayLabel({ ...account, name: account.identifier })).toBeNull()
  })
})

describe('AccountTable columns', () => {
  it('renders the seven columns in order, with actions last', () => {
    const markup = renderTable()

    const headerOrder = ['账号', '绑定邮箱', '标签', '密码库位置', '备注', '状态', '操作'].map(
      (label) => markup.indexOf(`${label}</th>`),
    )
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
  })

  it('offers row editing but keeps delete, toggling and create out of the table', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="编辑 GitHub 工作号"')
    expect(markup).not.toContain('aria-label="删除')
    expect(markup).not.toContain('data-state="checked"')
    expect(markup).not.toContain('data-state="unchecked"')
    expect(markup).not.toContain('新建')
    expect(markup).not.toContain('switch')
  })

  it('labels the edit action with the identifier when there is no display name', () => {
    const markup = renderTable({}, { ...account, name: null })

    expect(markup).toContain('aria-label="编辑 007-Dev@example.com"')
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
    const markup = renderTable({}, { ...account, name: null })

    // 标签与备注的 aria-label 里也会出现登录账号，这里只数单元格正文的那一次。
    expect(markup.match(/>007-Dev@example\.com<\/span>/g)).toHaveLength(1)
    expect(markup).not.toContain('title="GitHub 工作号"')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('break-all')
  })

  it('shows only the identifier once when the name equals it', () => {
    const markup = renderTable({}, { ...account, name: '007-Dev@example.com' })

    expect(markup.match(/007-Dev@example\.com</g)).toHaveLength(1)
    expect(markup).not.toContain('truncate font-mono text-xs')
  })
})

describe('AccountTable optional columns', () => {
  it('shows the email with the full text as its title', () => {
    const markup = renderTable()

    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('title="dev@example.com"')
    expect(markup).toContain('truncate')
  })

  it('renders placeholders for missing email, tags and password location', () => {
    const markup = renderTable({}, { ...account, email: null, tags: [], password_location: null })

    expect((markup.match(/—/g) ?? []).length).toBe(3)
    expect(markup).not.toContain('aria-label="GitHub 工作号 的标签"')
  })

  it('renders tag chips with full content reachable and an aria label', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="GitHub 工作号 的标签"')
    expect(markup).toContain('>work</span>')
    expect(markup).toContain('>代码托管</span>')
    expect(markup).toContain('break-all')
  })

  it('uses the identifier for the tag label when there is no display name', () => {
    const markup = renderTable({}, { ...account, name: null })

    expect(markup).toContain('aria-label="007-Dev@example.com 的标签"')
  })

  it('previews notes with the full text behind the dialog', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="查看 GitHub 工作号 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('whitespace-pre-wrap')
  })

  it('labels the notes button with the identifier when there is no display name', () => {
    const markup = renderTable({}, { ...account, name: null })

    expect(markup).toContain('aria-label="查看 007-Dev@example.com 的完整备注"')
  })

  it('shows the password location as plain text', () => {
    const markup = renderTable()

    expect(markup).toContain('1Password / 工作保险库')
    expect(markup).toContain('break-all')
  })
})

describe('AccountTable status column', () => {
  it('marks active accounts as 启用', () => {
    const markup = renderTable()

    expect(markup).toContain('启用')
    expect(markup).not.toContain('已停用')
  })

  it('marks disabled accounts as 已停用', () => {
    const markup = renderTable({}, { ...account, is_active: false })

    expect(markup).toContain('已停用')
    expect(markup).not.toContain('>启用</span>')
  })
})

describe('AccountTable empty states', () => {
  it('invites the first account when the list is empty', () => {
    const markup = renderTable({ accounts: [] })

    expect(markup).toContain('还没有账号')
    expect(markup).not.toContain('没有符合条件的账号')
  })

  it('offers clearing filters when a filtered list has no rows', () => {
    const markup = renderTable({ accounts: [], filtered: true, onClearFilters: vi.fn() })

    expect(markup).toContain('没有符合条件的账号')
    expect(markup).toContain('清除筛选')
  })

  it('shows no clearing button without a clear handler', () => {
    const markup = renderTable({ accounts: [], filtered: true })

    expect(markup).toContain('没有符合条件的账号')
    expect(markup).not.toContain('清除筛选')
  })
})

describe('AccountTable rows', () => {
  it('renders one row per account', () => {
    const other: AccountRow = { ...account, id: 2, identifier: 'ops@example.com', name: null }
    const markup = renderToStaticMarkup(
      <AccountTable accounts={[account, other]} onEdit={vi.fn()} />,
    )

    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('ops@example.com')
    expect(markup.match(/<tr/g)).toHaveLength(3)
  })
})
