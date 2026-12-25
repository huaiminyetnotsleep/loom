import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import { makeAccount } from './account-fixture'
import { AccountDetailSheet } from '../AccountDetailSheet'

// 测试环境只有静态渲染：每次渲染都会新建 hook 状态，没有 DOM 与客户端渲染器来驱动真实
// useLastNonNull 的二次渲染。这里用带外部状态的替身模拟「先有行、随后传入 null」的顺序，
// 验证抽屉渲染的是 useLastNonNull 的返回值而不是直接使用传入的 account。
const mocks = vi.hoisted(() => ({
  useLastNonNull: vi.fn<(value: AccountRow | null) => AccountRow | null>(),
  retained: null as AccountRow | null,
}))

vi.mock('@/components/shared/DetailSheet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/DetailSheet')>()
  return { ...actual, useLastNonNull: mocks.useLastNonNull }
})

// Sheet 替身像退出动画帧一样在 open=false 时仍渲染内容，才能看到关闭时的最后一次非空行。
vi.mock('@/components/ui/sheet', () => {
  const Wrapper =
    (Tag: 'div' | 'header' | 'footer' | 'h2') =>
    ({ children, className }: { children?: ReactNode; className?: string }) => (
      <Tag className={className}>{children}</Tag>
    )
  return {
    Sheet: Wrapper('div'),
    SheetContent: Wrapper('div'),
    SheetFooter: Wrapper('footer'),
    SheetHeader: Wrapper('header'),
    SheetTitle: Wrapper('h2'),
    SheetDescription: Wrapper('div'),
  }
})

describe('AccountDetailSheet last non-null row wiring', () => {
  beforeEach(() => {
    mocks.retained = null
    mocks.useLastNonNull.mockReset()
    mocks.useLastNonNull.mockImplementation((value) => {
      if (value !== null) mocks.retained = value
      return mocks.retained
    })
  })

  it('keeps rendering the last non-null account when the prop later becomes null', () => {
    const account = makeAccount({
      id: 7,
      name: 'GitHub 工作号',
      identifier: '007-Dev@example.com',
      email: 'dev@example.com',
    })
    const render = (value: AccountRow | null) =>
      renderToStaticMarkup(
        <AccountDetailSheet
          account={value}
          onOpenChange={vi.fn()}
          onToggleActive={vi.fn()}
          onEmailFilter={vi.fn()}
          onEdit={vi.fn()}
          onCreateFrom={vi.fn()}
          onDelete={vi.fn()}
        />,
      )

    expect(render(account)).toContain('GitHub 工作号')
    const closedMarkup = render(null)

    expect(mocks.useLastNonNull).toHaveBeenLastCalledWith(null)
    expect(closedMarkup).toContain('GitHub 工作号')
    expect(closedMarkup).toContain('007-Dev@example.com')
    expect(closedMarkup).toContain('dev@example.com')
  })
})
