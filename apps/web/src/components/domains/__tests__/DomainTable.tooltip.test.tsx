import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatExpiryCountdown } from '@/lib/domain-expiry'
import { DomainTable } from '../DomainTable'

// Tooltip 内容经 Portal 延迟挂载；静态渲染用透传替身展开账号文字检查换行约束。
vi.mock('@/components/ui/tooltip', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>
  return {
    TooltipProvider: Pass,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: ({ children }: { children?: ReactNode }) => (
      <span data-testid="tooltip-content">{children}</span>
    ),
  }
})

const domain: DomainRow = {
  id: 1,
  name: 'example.com',
  expires_on: '2027-01-31',
  registered_on: '2020-02-01',
  notes: null,
  tags: [],
  registrar_site_id: 3,
  registrar_account_id: 7,
  dns_site_id: null,
  dns_account_id: null,
  is_free: false,
  purchase_amount: null,
  purchase_currency: null,
  renewal_amount: null,
  renewal_currency: null,
  registrar_site: { id: 3, name: 'Namecheap' },
  registrar_account: { id: 7, name: '主账号', identifier: 'a'.repeat(254) },
  dns_site: null,
  dns_account: null,
  status: 'active',
}

describe('DomainTable link tooltip', () => {
  it('wraps a long account identifier inside the tooltip instead of overflowing it', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    const longIdentifier = 'a'.repeat(254)
    expect(markup).toContain('data-testid="tooltip-content"')
    expect(markup).toContain(
      `<span class="max-w-full break-all font-mono text-xs">${longIdentifier}</span>`,
    )
    expect(markup).toContain(formatExpiryCountdown(domain.expires_on, '2026-12-28'))
  })
})
