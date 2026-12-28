import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { DomainDetailSheet } from '../DomainDetailSheet'

// 测试环境只有静态渲染：每次渲染都会新建 hook 状态，没有 DOM 与客户端渲染器来驱动真实
// useLastNonNull 的二次渲染。这里用带外部状态的替身模拟「先有行、随后传入 null」的顺序，
// 验证抽屉渲染的是 useLastNonNull 的返回值而不是直接使用传入的 domain。
const mocks = vi.hoisted(() => ({
  useLastNonNull: vi.fn<(value: DomainRow | null) => DomainRow | null>(),
  retained: null as DomainRow | null,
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

const domain: DomainRow = {
  id: 1,
  name: 'demo.example',
  expires_on: '2027-01-31',
  registered_on: '2020-02-01',
  notes: '完整备注',
  tags: ['prod'],
  registrar_site_id: 1,
  registrar_account_id: 2,
  dns_site_id: 3,
  dns_account_id: 4,
  is_free: false,
  purchase_amount: 1044,
  purchase_currency: 'USD',
  renewal_amount: 1500,
  renewal_currency: 'JPY',
  registrar_site: { id: 1, name: 'Namecheap' },
  registrar_account: { id: 2, name: '主账号', identifier: 'reg@example.com' },
  dns_site: { id: 3, name: 'Cloudflare' },
  dns_account: { id: 4, name: 'DNS 账号', identifier: 'dns@example.com' },
  status: 'active',
}

describe('DomainDetailSheet last non-null row wiring', () => {
  beforeEach(() => {
    mocks.retained = null
    mocks.useLastNonNull.mockReset()
    mocks.useLastNonNull.mockImplementation((value) => {
      if (value !== null) mocks.retained = value
      return mocks.retained
    })
  })

  it('keeps rendering the last non-null domain when the prop later becomes null', () => {
    const render = (value: DomainRow | null) =>
      renderToStaticMarkup(
        <DomainDetailSheet
          localDate="2026-12-28"
          domain={value}
          onOpenChange={vi.fn()}
          onEdit={vi.fn()}
          onCreateFrom={vi.fn()}
          onDelete={vi.fn()}
        />,
      )

    expect(render(domain)).toContain('demo.example')
    const closedMarkup = render(null)

    expect(mocks.useLastNonNull).toHaveBeenLastCalledWith(null)
    expect(closedMarkup).toContain('demo.example')
    expect(closedMarkup).toContain('JP¥1,500')
    expect(closedMarkup).toContain('Namecheap')
  })
})
