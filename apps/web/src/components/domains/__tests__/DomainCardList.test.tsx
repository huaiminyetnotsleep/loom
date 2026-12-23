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
