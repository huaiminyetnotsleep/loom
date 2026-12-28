import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { DomainCardList, CopyFeedback } from '../DomainCardList'

const domain: DomainRow = {
  id: 1,
  name: 'a-very-long-domain-name.example',
  expires_on: '2027-01-31',
  notes: '这是一段足够长的备注，移到详情抽屉展示。',
  tags: ['personal', 'cloudflare'],
  registered_on: '2020-02-01',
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
  it('renders a compact 3-line card with domain, expiry/countdown and mobile actions', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        localDate="2026-12-28"
        domains={[domain]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
        onView={vi.fn()}
      />,
    )

    expect(markup).toContain(domain.name)
    expect(markup).toContain(`dateTime="${domain.expires_on}"`)
    expect(markup).toContain(formatDomainDate(domain.expires_on))
    expect(markup).toContain(formatExpiryCountdown(domain.expires_on, '2026-12-28'))
    expect(markup).toContain('正常')
    expect(markup).toContain('还有 34 天到期')
    expect(markup).toContain(`aria-label="查看 ${domain.name} 详情"`)
    // 注册日期、标签和备注收敛进详情抽屉，不再堆在卡片里。
    expect(markup).not.toContain('2020/02/01')
    expect(markup).not.toContain('personal')
    expect(markup).not.toContain(domain.notes!)
    expect(markup).toContain(`aria-label="复制域名 ${domain.name}"`)
    expect(markup).toContain(`aria-label="编辑 ${domain.name}"`)
    expect(markup).toContain(`aria-label="更多操作：${domain.name}"`)
  })

  it('offers a named focusable detail button when onView is provided and omits it otherwise', () => {
    const withView = renderToStaticMarkup(
      <DomainCardList
        localDate="2026-12-28"
        domains={[domain]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
        onView={vi.fn()}
      />,
    )
    expect(withView).not.toContain('role="button"')
    expect(withView).toContain('data-dialog-opener=""')
    expect(withView).toContain(`aria-label="查看 ${domain.name} 详情"`)
    expect(withView).toMatch(/<button type="button" data-dialog-opener=""[^>]*><\/button>/)
    // 底栏复制、编辑和更多操作保持原有入口。
    expect(withView).toContain(`aria-label="复制域名 ${domain.name}"`)
    expect(withView).toContain(`aria-label="编辑 ${domain.name}"`)
    expect(withView).toContain(`aria-label="更多操作：${domain.name}"`)

    const withoutView = renderToStaticMarkup(
      <DomainCardList
        localDate="2026-12-28"
        domains={[domain]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(withoutView).not.toContain('data-dialog-opener')
    expect(withoutView).not.toContain('role="button"')
  })

  it('derives expiring and expired emphasis from localDate, ignoring stale row status', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        localDate="2027-01-20"
        domains={[
          { ...domain, id: 1, expires_on: '2027-02-05', status: 'active' },
          { ...domain, id: 2, name: 'expired.example', expires_on: '2027-01-19', status: 'active' },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('即将到期')
    expect(markup).toContain('已过期')
    expect(markup).toContain('还有 16 天到期')
    expect(markup).toContain('已过期 1 天')
    expect(markup).toContain('2027/02/05')
    expect(markup).toContain('2027/01/19')
    expect(markup).toContain('bg-status-warn/80')
    expect(markup).toContain('bg-status-danger/80')
    expect(markup).not.toContain('正常')
  })

  it('renders the server snapshot date as authoritative in both directions at the year boundary', () => {
    const before = renderToStaticMarkup(
      <DomainCardList
        localDate="2026-12-31"
        domains={[
          { ...domain, id: 1, expires_on: '2026-12-31', status: 'expired' },
          {
            ...domain,
            id: 2,
            name: 'soon-before.example',
            expires_on: '2027-01-30',
            status: 'active',
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(before).toContain('即将到期')
    expect(before).toContain('还有 30 天到期')
    expect(before).toContain('今天到期')
    expect(before).not.toContain('已过期 1 天')
    expect(before).not.toContain('>正常<')

    const after = renderToStaticMarkup(
      <DomainCardList
        localDate="2027-01-01"
        domains={[
          { ...domain, id: 1, expires_on: '2026-12-31', status: 'expiring_soon' },
          {
            ...domain,
            id: 2,
            name: 'soon-after.example',
            expires_on: '2027-01-31',
            status: 'active',
          },
        ]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(after).toContain('已过期 1 天')
    expect(after).toContain('还有 30 天到期')
    expect(after).not.toContain('今天到期')
  })

  it('renders compact fee and registrar on the third metadata line', () => {
    const renderCard = (overrides: Partial<DomainRow>) =>
      renderToStaticMarkup(
        <DomainCardList
          localDate="2026-12-28"
          domains={[{ ...domain, ...overrides }]}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onCreateFrom={vi.fn()}
        />,
      )

    const free = renderCard({ is_free: true, renewal_amount: 1500, renewal_currency: 'JPY' })
    expect(free).toContain('免费')
    expect(free).not.toContain('JP¥1,500')

    const renewal = renderCard({
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
      registrar_site: { id: 3, name: 'Namecheap' },
    })
    expect(renewal).toContain('JP¥1,500')
    expect(renewal).toContain('Namecheap')
    expect(renewal).toContain('>·</span>')
    expect(renewal).not.toContain('$10.44')

    const purchaseOnly = renderCard({ purchase_amount: 1044, purchase_currency: 'USD' })
    expect(purchaseOnly).toContain('购 $10.44')

    const accountOnly = renderCard({
      registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
    })
    expect(accountOnly).toContain('ops@example.com')

    const unset = renderCard({})
    expect(unset).not.toContain('免费')
    expect(unset).not.toContain('>·</span>')
  })

  it('renders the empty state when there are no domains', () => {
    const markup = renderToStaticMarkup(
      <DomainCardList
        localDate="2026-12-28"
        domains={[]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('还没有域名')
  })
})

describe('CopyFeedback', () => {
  it('renders copying, success and failure status announcements', () => {
    expect(renderToStaticMarkup(<CopyFeedback state="copying" />)).toContain('正在复制…')
    expect(renderToStaticMarkup(<CopyFeedback state="success" />)).toContain('已复制域名')
    expect(renderToStaticMarkup(<CopyFeedback state="failure" />)).toContain('复制失败，请重试')
  })
})
