import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatExpiryCountdown } from '@/lib/domain-expiry'
import { DomainDetailSheet } from '../DomainDetailSheet'

// Sheet 依赖 Radix Portal，SSR 替身把打开态的内容直接渲染出来验证结构与信息完整性。
vi.mock('@/components/ui/sheet', async () => {
  const { sheetTestStubs } = await import('@/components/shared/__tests__/sheet-stubs')
  return sheetTestStubs
})

const domain: DomainRow = {
  id: 1,
  name: 'demo.example',
  expires_on: '2027-01-31',
  registered_on: '2020-02-01',
  notes: '完整备注第一行\n第二行内容',
  tags: ['prod', 'cloudflare'],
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

describe('DomainDetailSheet', () => {
  it('renders nothing when closed', () => {
    const markup = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2026-12-28"
        domain={null}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(markup).toBe('')
  })

  it('shows full domain metadata including dates, fees, linked accounts, tags and notes', () => {
    const markup = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2026-12-28"
        domain={domain}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(markup).toContain('demo.example')
    expect(markup).toContain('2027/01/31')
    expect(markup).toContain('2020/02/01')
    expect(markup).toContain('JP¥1,500')
    expect(markup).toContain('$10.44')
    expect(markup).toContain('Namecheap')
    expect(markup).toContain('reg@example.com')
    expect(markup).toContain('Cloudflare')
    expect(markup).toContain('dns@example.com')
    expect(markup).toContain('prod')
    expect(markup).toContain('cloudflare')
    expect(markup).toContain('完整备注第一行\n第二行内容')
    expect(markup).toContain('以此新建')
    expect(markup).toContain('编辑')
    expect(markup).toContain('删除')
  })

  it('covers every fee variant: free, unset, renewal-only and purchase-only', () => {
    const render = (overrides: Partial<DomainRow>) =>
      renderToStaticMarkup(
        <DomainDetailSheet
          localDate="2026-12-28"
          domain={{ ...domain, ...overrides }}
          onOpenChange={vi.fn()}
          onEdit={vi.fn()}
          onCreateFrom={vi.fn()}
          onDelete={vi.fn()}
        />,
      )

    // 免费：即使记录里带金额也只显示「免费」。
    expect(render({ is_free: true })).toContain('免费')

    // 未填写：两个金额都空，显示占位符。
    const unset = render({
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
    })
    expect(unset).toContain('text-muted-foreground/30')

    // 只填续费：显示续费金额，不显示购买。
    const renewalOnly = render({ purchase_amount: null, purchase_currency: null })
    expect(renewalOnly).toContain('JP¥1,500')
    expect(renewalOnly).toContain('续费')
    expect(renewalOnly).not.toContain('购买')

    // 只填购买：显示购买金额，不显示续费。
    const purchaseOnly = render({ renewal_amount: null, renewal_currency: null })
    expect(purchaseOnly).toContain('$10.44')
    expect(purchaseOnly).toContain('购买')
    expect(purchaseOnly).not.toContain('续费')
  })

  it('derives badge, countdown and progress from localDate and keeps pure dates unshifted', () => {
    const afterExpiry = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2027-02-01"
        domain={{ ...domain, status: 'active' }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(afterExpiry).toContain('已过期')
    expect(afterExpiry).toContain(formatExpiryCountdown('2027-01-31', '2027-02-01'))
    expect(afterExpiry).toContain('aria-label="当前周期已过去 100%"')
    expect(afterExpiry).toContain('2027/01/31')
    expect(afterExpiry).toContain('2020/02/01')
    expect(afterExpiry).not.toContain('正常')

    // localDate 未就绪时不猜日期、不回退旧 status，徽标、倒计时和进度都隐藏，纯日期字段仍原样展示。
    const beforeReady = renderToStaticMarkup(
      <DomainDetailSheet
        localDate={null}
        actionsDisabled
        domain={{ ...domain, expires_on: '2026-12-31', status: 'expiring_soon' }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(beforeReady).not.toContain('即将到期')
    expect(beforeReady).not.toContain('已过期')
    expect(beforeReady).not.toContain('>正常<')
    expect(beforeReady).toContain('2026/12/31')
    expect(beforeReady).not.toContain('今天到期')
    expect(beforeReady).not.toContain('还有')
    expect(beforeReady).not.toContain('当前周期进度')
    expect(beforeReady).not.toContain('当前周期已过去')
    expect(beforeReady.match(/aria-disabled="true"/g)?.length).toBeGreaterThanOrEqual(3)

    // 伪造的不可用日期同样不能回退旧状态或展示 NaN。
    const invalidDate = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="not-a-date"
        domain={{ ...domain, expires_on: '2026-12-31', status: 'expiring_soon' }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(invalidDate).not.toContain('即将到期')
    expect(invalidDate).not.toContain('NaN')
    expect(invalidDate).not.toContain('当前周期进度')
  })

  it('uses the server snapshot date for badge, countdown and progress, including reverse day changes', () => {
    const snapshotExpired = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2027-01-01"
        domain={{
          ...domain,
          expires_on: '2026-12-31',
          registered_on: '2020-01-01',
          status: 'expiring_soon',
        }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(snapshotExpired).toContain('已过期')
    expect(snapshotExpired).toContain('已过期 1 天')
    expect(snapshotExpired).not.toContain('即将到期')

    const snapshotBeforeBoundary = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2026-12-31"
        domain={{
          ...domain,
          expires_on: '2026-12-31',
          registered_on: '2020-01-01',
          status: 'expired',
        }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(snapshotBeforeBoundary).toContain('即将到期')
    expect(snapshotBeforeBoundary).toContain('今天到期')
    expect(snapshotBeforeBoundary).not.toContain('已过期')
  })

  it('bounds the header for a very long domain name while keeping the full title and copy target', () => {
    const longName = `${'a'.repeat(249)}.com`
    const markup = renderToStaticMarkup(
      <DomainDetailSheet
        localDate="2026-12-28"
        domain={{ ...domain, name: longName }}
        onOpenChange={vi.fn()}
        onEdit={vi.fn()}
        onCreateFrom={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    const headerClass = /<header class="([^"]+)">/.exec(markup)?.[1] ?? ''
    expect(headerClass).toContain('max-h-[min(12rem,calc(100dvh_-_10rem))]')
    expect(headerClass).toContain('shrink-0')
    expect(headerClass).toContain('overflow-y-auto')
    expect(markup).toContain('<div class="flex items-start gap-2">')
    expect(markup).toContain(
      `<h2 class="min-w-0 break-all font-mono text-base font-semibold">${longName}</h2>`,
    )
    expect(markup).toContain(`aria-label="复制域名 ${longName}"`)
  })
})
