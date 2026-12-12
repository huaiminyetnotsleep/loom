import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import { AccountActiveSwitch } from '../AccountActiveSwitch'

const account: AccountRow = {
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: null,
  tags: [],
  password_location: null,
  notes: null,
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

describe('AccountActiveSwitch', () => {
  it('renders checked for an active account with a state-neutral label', () => {
    const markup = renderToStaticMarkup(
      <AccountActiveSwitch
        account={account}
        toggling={false}
        onToggle={vi.fn()}
        label="切换 GitHub 工作号 的启用状态"
      />,
    )

    expect(markup).toContain('role="switch"')
    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('aria-label="切换 GitHub 工作号 的启用状态"')
    expect(markup).not.toContain('aria-disabled')
  })

  it('renders unchecked for a disabled account', () => {
    const markup = renderToStaticMarkup(
      <AccountActiveSwitch
        account={{ ...account, is_active: false }}
        toggling={false}
        onToggle={vi.fn()}
        label="切换 GitHub 工作号 的启用状态"
      />,
    )

    expect(markup).toContain('data-state="unchecked"')
    expect(markup).not.toContain('data-state="checked"')
  })

  it('marks the switch as unavailable while its own request is pending', () => {
    const markup = renderToStaticMarkup(
      <AccountActiveSwitch
        account={account}
        toggling={true}
        onToggle={vi.fn()}
        label="切换 GitHub 工作号 的启用状态"
      />,
    )

    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('opacity-50')
    // checked 状态保持请求发起前的值，不闪烁。
    expect(markup).toContain('data-state="checked"')
  })
})
