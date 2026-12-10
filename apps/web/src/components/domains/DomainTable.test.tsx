import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatExpiryCountdown } from '@/lib/domain-expiry'
import { DomainTable } from './DomainTable'

const domain: DomainRow = {
  id: 1,
  name: 'example.com',
  expires_on: '2027-01-31',
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  tags: [],
  registered_on: null,
  status: 'active',
}

describe('DomainTable', () => {
  it('renders a notes preview with a view action and the expiry countdown', () => {
    const markup = renderToStaticMarkup(
      <DomainTable domains={[domain]} onEdit={vi.fn()} onDelete={vi.fn()} />,
    )

    expect(markup).toContain('备注')
    expect(markup).toContain('第一行备注')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('查看')
    expect(markup).toContain('aria-label="查看 example.com 的完整备注"')
    expect(markup).toContain('注册日期 - 到期日期')
    expect(markup).toContain(domain.expires_on)
    expect(markup).toContain(formatExpiryCountdown(domain.expires_on))
  })

  it('renders tags in their own column and a placeholder when there are none', () => {
    const tagged = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, tags: ['personal', 'very-long-'.repeat(4)] }]}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    const untagged = renderToStaticMarkup(
      <DomainTable domains={[domain]} onEdit={vi.fn()} onDelete={vi.fn()} />,
    )

    expect(tagged).toContain('标签</th>')
    expect(tagged).toContain('personal')
    expect(tagged).toContain('break-all')
    expect(untagged).toContain('—')
  })

  it('shows a placeholder when a domain has no notes', () => {
    const markup = renderToStaticMarkup(
      <DomainTable domains={[{ ...domain, notes: null }]} onEdit={vi.fn()} onDelete={vi.fn()} />,
    )

    expect(markup).toContain('—')
    expect(markup).not.toContain('的完整备注')
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderToStaticMarkup(
      <DomainTable
        domains={[]}
        filtered
        onClearFilters={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    const empty = renderToStaticMarkup(
      <DomainTable domains={[]} onEdit={vi.fn()} onDelete={vi.fn()} />,
    )

    expect(filtered).toContain('没有符合条件的域名')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有域名')
    expect(empty).toContain('还没有域名')
    expect(empty).not.toContain('清除筛选')
  })
})
