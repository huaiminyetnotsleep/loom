import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { DomainCardList, CopyFeedback } from '../DomainCardList'

const domain: DomainRow = {
  id: 1,
  name: 'a-very-long-domain-name.example',
  expires_on: '2027-01-31',
  notes: '这是一段足够长的备注，用来说明卡片中会截断展示，且不会重复渲染正文内容。',
  tags: [],
  registered_on: null,
  registrar_site_id: null,
  registrar_account_id: null,
  dns_site_id: null,
  dns_account_id: null,
  is_free: false,
  purchase_amount: null,
  purchase_currency: null,
  renewal_amount: null,
  renewal_currency: null,
  registrar_site: null,
  registrar_account: null,
  dns_site: null,
  dns_account: null,
  status: 'active',
}

describe('DomainCardList', () => {
  it('renders domain header, expiry metadata, non-duplicated notes and mobile actions', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[domain]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain(domain.name)
    expect(markup).toContain(`dateTime="${domain.expires_on}"`)
    expect(markup).toContain(formatDomainDate(domain.expires_on))
    expect(markup).toContain(formatExpiryCountdown(domain.expires_on))
    expect(markup).toContain('正常')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
    expect(markup.match(new RegExp(domain.notes!, 'g'))).toHaveLength(1)
    expect(markup).toContain(`aria-label="复制域名 ${domain.name}"`)
    expect(markup).toContain(`aria-label="编辑 ${domain.name}"`)
    expect(markup).toContain('编辑')
    expect(markup).toContain(`aria-label="更多操作：${domain.name}"`)
  })

  it('renders a two-column date block when registered_on and tags are present', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[
          {
            ...domain,
            registered_on: '2020-02-01',
            tags: ['personal', 'cloudflare'],
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('注册日期')
    expect(markup).toContain('2020/02/01')
    expect(markup).toContain('到期日期')
    expect(markup).toContain('2027/01/31')
    expect(markup).toContain('personal')
    expect(markup).toContain('cloudflare')
  })

  it('applies status emphasis for expiring and expired domains', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[
          { ...domain, id: 1, status: 'expiring_soon' },
          { ...domain, id: 2, name: 'expired.example', status: 'expired' },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('即将到期')
    expect(markup).toContain('已过期')
    expect(markup).toContain('bg-amber-500/85')
    expect(markup).toContain('bg-red-500/85')
  })

  it('omits notes block when notes is null', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[{ ...domain, notes: null }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).not.toContain('line-clamp-2')
  })

  it('renders the four fee display states in a card line', () => {
    const renderCard = (overrides: Partial<DomainRow>) =>
      renderToStaticMarkup(
        <DomainCardList
          domains={[{ ...domain, ...overrides }]}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onCreateFrom={vi.fn()}
        />,
      )

    // 免费：只显示绿色描边的「免费」标签，记录里带的金额不展示。
    const free = renderCard({
      is_free: true,
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
    expect(free).toContain('免费')
    expect(free).toContain('border-emerald-500/40')
    expect(free).toContain('text-emerald-700')
    expect(free).not.toContain('$10.44')
    expect(free).not.toContain('购买')
    expect(free).not.toContain('续费')

    // 两种币种同时填写：一行内用间隔点分开，带全文 title 且允许截断。
    const both = renderCard({
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
    expect(both).toContain('购买')
    expect(both).toContain('$10.44')
    expect(both).toContain('续费')
    expect(both).toContain('JP¥1,500')
    expect(both).toContain('>·</span>')
    expect(both).toContain('title="购买 $10.44 · 续费 JP¥1,500"')
    expect(both).toContain('truncate')
    expect(both).toContain('text-blue-600')
    expect(both).toContain('tabular-nums')
    expect(both.indexOf('$10.44')).toBeLessThan(both.indexOf('续费'))

    // 只填一个：只显示填了的那项，title 也只有这一项。
    const purchaseOnly = renderCard({ purchase_amount: 1044, purchase_currency: 'USD' })
    expect(purchaseOnly).toContain('购买')
    expect(purchaseOnly).toContain('$10.44')
    expect(purchaseOnly).not.toContain('续费')
    expect(purchaseOnly).toContain('title="购买 $10.44"')

    const renewalOnly = renderCard({ renewal_amount: 1288, renewal_currency: 'USD' })
    expect(renewalOnly).toContain('续费')
    expect(renewalOnly).toContain('$12.88')
    expect(renewalOnly).not.toContain('购买')
    expect(renewalOnly).toContain('title="续费 $12.88"')

    // 金额为 0 照常显示。
    const zero = renderCard({ purchase_amount: 0, purchase_currency: 'USD' })
    expect(zero).toContain('购买')
    expect(zero).toContain('$0.00')

    // 不免费且没有金额：整行不渲染。
    const unset = renderCard({})
    expect(unset).not.toContain('购买')
    expect(unset).not.toContain('续费')
    expect(unset).not.toContain('免费')
  })

  it('places the fee line after the date block and before the link lines', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[
          {
            ...domain,
            registered_on: '2020-02-01',
            purchase_amount: 1044,
            purchase_currency: 'USD',
            registrar_site: { id: 3, name: 'Namecheap' },
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    const dateBlock = markup.indexOf('到期日期')
    const feeLine = markup.indexOf('购买')
    const registrarLine = markup.indexOf('注册商')
    expect(dateBlock).toBeGreaterThan(-1)
    expect(feeLine).toBeGreaterThan(dateBlock)
    expect(registrarLine).toBeGreaterThan(feeLine)
  })

  it('renders registrar and dns link lines with the site name and the account identifier', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[
          {
            ...domain,
            registrar_site: { id: 3, name: 'Namecheap' },
            registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
            dns_site: { id: 4, name: 'Cloudflare' },
            dns_account: null,
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    // 两行按注册商、DNS 的顺序出现；行内是站点名加登录账号，title 带全文。
    const registrarAt = markup.indexOf('注册商')
    const dnsAt = markup.indexOf('DNS')
    expect(registrarAt).toBeGreaterThan(-1)
    expect(registrarAt).toBeLessThan(dnsAt)
    expect(markup).toContain('Namecheap')
    expect(markup).toContain('ops@example.com')
    expect(markup).toContain('Cloudflare')
    expect(markup).toContain('title="Namecheap"')
    expect(markup).toContain('title="ops@example.com"')
    expect(markup).toContain('truncate')
  })

  it('omits a link line entirely when that group has neither site nor account', () => {
    const bothEmpty = renderToStaticMarkup(
      <DomainCardList
        domains={[domain]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(bothEmpty).not.toContain('注册商')
    expect(bothEmpty).not.toContain('DNS')

    const siteOnly = renderToStaticMarkup(
      <DomainCardList
        domains={[{ ...domain, dns_site: { id: 4, name: 'Cloudflare' } }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(siteOnly).not.toContain('注册商')
    expect(siteOnly).toContain('Cloudflare')
  })

  it('renders an empty state when there are no domains', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList domains={[]} onEdit={vi.fn()} onDelete={vi.fn()} onCreateFrom={vi.fn()} />,
    )

    expect(markup).toContain('还没有域名')
    expect(markup).not.toContain('编辑')
  })

  it('offers to clear filters when filtering returns no domains', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        domains={[]}
        filtered
        onClearFilters={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('没有符合条件的域名')
    expect(markup).toContain('清除筛选')
    expect(markup).not.toContain('还没有域名')
  })
})

describe('CopyFeedback', () => {
  it('shows progress immediately while copying', () => {
    const markup = renderToStaticMarkup(<CopyFeedback state="copying" />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('正在复制…')
    expect(markup).not.toContain('已复制域名')
  })

  it('announces success politely without an alert', () => {
    const markup = renderToStaticMarkup(<CopyFeedback state="success" />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('已复制域名')
    expect(markup).not.toContain('复制失败')
  })

  it('shows a destructive failure message instead of a success', () => {
    const markup = renderToStaticMarkup(<CopyFeedback state="failure" />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('复制失败，请重试')
    expect(markup).toContain('text-destructive')
    expect(markup).not.toContain('已复制域名')
  })
})
