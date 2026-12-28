import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { tableHeadAndRowTags } from '@/components/shared/__tests__/table-markup'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { DOMAIN_TABLE_COLUMNS, DomainTable, isTextTruncated } from '../DomainTable'

const domain: DomainRow = {
  id: 1,
  name: 'example.com',
  expires_on: '2027-01-31',
  notes: '第一行备注\n第二行备注，收拢在详情抽屉中。',
  tags: ['personal', 'prod'],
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

function renderFeeCell(overrides: Partial<DomainRow> = {}): string {
  const markup = renderToStaticMarkup(
    <DomainTable
      localDate="2026-12-28"
      domains={[{ ...domain, ...overrides }]}
      selectedIds={new Set()}
      onToggleDomain={vi.fn()}
      onTogglePage={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onCreateFrom={vi.fn()}
    />,
  )
  const cells = markup.match(/<td[\s>][\s\S]*?<\/td>/g) ?? []
  // 勾选、域名、到期日期、费用、注册商、DNS、操作。
  return cells[3] ?? ''
}

describe('DomainTable', () => {
  it('renders a clean 7-column table with status dot, always-visible actions and row click support', () => {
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
        onView={vi.fn()}
      />,
    )

    expect(markup).toContain('到期日期')
    expect(markup).toContain(`dateTime="${domain.expires_on}"`)
    expect(markup).toContain(formatDomainDate(domain.expires_on))
    expect(markup).toContain('sr-only">正常，</span>')
    // 状态、标签、备注与注册日期不占主表列，收敛到详情抽屉或悬停 Tooltip。
    expect(markup).not.toContain('状态</th>')
    expect(markup).not.toContain('标签</th>')
    expect(markup).not.toContain('备注</th>')
    expect(markup).not.toContain('2020/02/01')
    expect(markup).not.toContain(formatExpiryCountdown(domain.expires_on, '2026-12-28'))
    expect(markup).toContain('cursor-pointer')
    expect(markup).toContain('aria-label="编辑 example.com"')
    expect(markup).toContain('aria-label="删除 example.com"')

    const headerOrder = ['域名', '到期日期', '费用', '注册商', 'DNS', '操作'].map((label) =>
      markup.indexOf(`${label}</th>`),
    )
    expect(markup.match(/<th[\s>]/g) ?? []).toHaveLength(7)
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
  })

  it('offers create-from-template before the edit action in each row and keeps actions visible', () => {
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

    const createFrom = markup.indexOf(`aria-label="以 ${domain.name} 为模板新建"`)
    const edit = markup.indexOf(`aria-label="编辑 ${domain.name}"`)
    const del = markup.indexOf(`aria-label="删除 ${domain.name}"`)
    expect(createFrom).toBeGreaterThan(-1)
    expect(createFrom).toBeLessThan(edit)
    expect(edit).toBeLessThan(del)

    const cells = markup.match(/<td[\s>][\s\S]*?<\/td>/g) ?? []
    expect(cells[6] ?? '').not.toContain('opacity-0')
  })

  it('renders right-aligned compact fee states (renewal preferred, purchase fallback, free, unset)', () => {
    const free = renderFeeCell({
      is_free: true,
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
    expect(free).toContain('免费')
    expect(free).toContain('border-status-ok/35')
    expect(free).not.toContain('$10.44')

    const both = renderFeeCell({
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
    expect(both).toContain('JP¥1,500')
    expect(both).not.toContain('$10.44')
    expect(both).toContain('tabular-nums')
    expect(both).toContain('data-slot="tooltip-trigger"')

    const purchaseOnly = renderFeeCell({ purchase_amount: 1044, purchase_currency: 'USD' })
    expect(purchaseOnly).toContain('购')
    expect(purchaseOnly).toContain('$10.44')

    const unset = renderFeeCell()
    expect(unset).toContain('—')
    expect(unset).toContain('text-muted-foreground/30')
  })

  it('shows registrar/dns site name in the cell and account in tooltip (or account when site is empty)', () => {
    const linked = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[
          {
            ...domain,
            registrar_site: { id: 3, name: 'Namecheap' },
            registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
            dns_site: { id: 4, name: 'Cloudflare' },
          },
        ]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(linked).toContain('Namecheap')
    expect(linked).not.toContain('ops@example.com')
    expect(linked).toContain('Cloudflare')
    expect(linked).toContain('title="Namecheap"')

    const accountOnly = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[
          {
            ...domain,
            registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
          },
        ]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(accountOnly).toContain('ops@example.com')
  })

  it('distinguishes a filtered empty result from an empty list across all seven columns', () => {
    const filtered = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[]}
        filtered
        onClearFilters={vi.fn()}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    const empty = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(filtered).toContain('colSpan="7"')
    expect(filtered).toContain('没有符合条件的域名')
    expect(filtered).toContain('清除筛选')
    expect(empty).toContain('colSpan="7"')
    expect(empty).toContain('还没有域名')
    expect(empty).not.toContain('全选本页')
  })

  it('keeps the empty-state placeholder row free of sticky action column styles', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    const body = markup.slice(markup.indexOf('<tbody'))
    const rowTag = body.match(/<tr[^>]*>/)?.[0] ?? ''
    const cellTag = body.match(/<td[^>]*>/)?.[0] ?? ''

    expect(cellTag).toContain('colSpan="7"')
    expect(rowTag).not.toContain('group/row')
    expect(cellTag).not.toMatch(/\blg:(?:sticky|right-0|z-|bg-|w-\[|before:|after:|group-)/)
  })

  it('marks every header cell sticky and aligns the skeleton with the 7-column definition', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={DOMAIN_TABLE_COLUMNS} rows={1} />)
    const { heads, cells } = tableHeadAndRowTags(markup)

    expect(DOMAIN_TABLE_COLUMNS).toHaveLength(7)
    expect(DOMAIN_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'select',
      'name',
      'dates',
      'fee',
      'registrar',
      'dns',
      'actions',
    ])
    expect(heads).toHaveLength(7)
    expect(cells).toHaveLength(7)
    for (const head of heads) {
      expect(head).toContain('sticky top-0 z-10 bg-background')
    }
    expect(heads[3]).toContain('text-right')
    expect(cells[3]).toContain('text-right')
    expect(heads[6]).toContain('lg:right-0')
    expect(heads[6]).toContain('lg:w-[108px]')
    expect(heads[6]).not.toContain('before:')
    expect(cells[6]).toContain('lg:sticky')
    expect(cells[6]).not.toContain('before:')
  })

  it('keeps the domain name on a single truncating line with a copy button after it', () => {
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

    const checkbox = markup.indexOf(`aria-label="选择 ${domain.name}"`)
    const text = markup.indexOf(`>${domain.name}</span>`)
    const copy = markup.indexOf(`aria-label="复制域名 ${domain.name}"`)
    expect(checkbox).toBeLessThan(text)
    expect(text).toBeLessThan(copy)
    expect(markup).toContain('min-w-0 truncate rounded-sm font-mono')
  })

  it('derives row status and countdown from the provided system local date', () => {
    const before = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[{ ...domain, status: 'expired' }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(before).toContain('sr-only">正常，</span>')
    expect(before).toContain('bg-status-ok')
    expect(before).not.toContain('已过期')
    expect(before).not.toContain('bg-status-danger')

    const after = renderToStaticMarkup(
      <DomainTable
        localDate="2027-02-01"
        domains={[{ ...domain, status: 'active' }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(after).toContain('sr-only">已过期，</span>')
    expect(after).toContain('bg-status-danger')
    expect(after).toContain('2027/01/31')
    expect(after).not.toContain('sr-only">正常，</span>')
    expect(after).not.toContain('bg-status-ok')
  })

  it('renders the server snapshot status in both directions at the year boundary', () => {
    const before = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-31"
        domains={[
          { ...domain, id: 1, expires_on: '2026-12-31', status: 'expired' },
          { ...domain, id: 2, expires_on: '2027-01-30', status: 'active' },
        ]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(before).not.toContain('sr-only">已过期，</span>')
    expect(before.match(/sr-only">即将到期，<\/span>/g)).toHaveLength(2)
    expect(before).toContain('2026/12/31')
    expect(before).toContain('2027/01/30')

    const after = renderToStaticMarkup(
      <DomainTable
        localDate="2027-01-01"
        domains={[
          { ...domain, id: 1, expires_on: '2026-12-31', status: 'expiring_soon' },
          { ...domain, id: 2, expires_on: '2027-01-31', status: 'active' },
        ]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(after).toContain('sr-only">已过期，</span>')
    expect(after.match(/sr-only">即将到期，<\/span>/g)).toHaveLength(1)
    expect(after).toContain('2026/12/31')
    expect(after).toContain('2027/01/31')
  })

  it('handles header checkbox selection states cleanly', () => {
    const allSelected = renderToStaticMarkup(
      <DomainTable
        localDate="2026-12-28"
        domains={[domain]}
        selectedIds={new Set([domain.id])}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(allSelected).toContain('data-state="selected"')
    expect(allSelected).toContain('aria-checked="true"')
  })
})

describe('DomainTable detail entry', () => {
  it('keeps the row clickable and makes the domain name a named detail button when onView is provided', () => {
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
        onView={vi.fn()}
      />,
    )

    expect(markup).toContain('cursor-pointer')
    expect(markup).not.toContain('role="button"')
    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain(`aria-label="查看 ${domain.name} 详情"`)

    const detailButton =
      markup.match(
        /<button[^>]*data-dialog-opener=""[^>]*aria-label="查看 example\.com 详情"[^>]*>[\s\S]*?<\/button>/,
      )?.[0] ?? ''
    expect(detailButton).toContain('type="button"')
    expect(detailButton).toContain('min-w-0 truncate rounded-sm font-mono')
    expect(detailButton).toContain('>example.com</button>')
    expect(detailButton.replace(/^<button[^>]*>/, '')).not.toContain('<button')

    const rowTag = markup.match(/<tr[^>]*class="[^"]*group\/row[^"]*"[^>]*>/)?.[0] ?? ''
    expect(rowTag).not.toContain('role="button"')
    expect(rowTag).not.toContain('tabindex')

    // 复制、勾选、以此新建、编辑和删除保持各自入口。
    expect(markup).toContain(`aria-label="复制域名 ${domain.name}"`)
    expect(markup).toContain(`aria-label="选择 ${domain.name}"`)
    expect(markup).toContain(`aria-label="以 ${domain.name} 为模板新建"`)
    expect(markup).toContain(`aria-label="编辑 ${domain.name}"`)
    expect(markup).toContain(`aria-label="删除 ${domain.name}"`)
  })

  it('keeps the plain focusable name span when onView is omitted', () => {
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

    expect(markup).not.toContain('data-dialog-opener')
    expect(markup).not.toContain(`aria-label="查看 ${domain.name} 详情"`)
    expect(markup).toContain(`>${domain.name}</span>`)
  })
})

describe('isTextTruncated', () => {
  it('detects horizontal overflow by comparing scrollWidth with clientWidth', () => {
    expect(isTextTruncated({ scrollWidth: 100, clientWidth: 100 })).toBe(false)
    expect(isTextTruncated({ scrollWidth: 101, clientWidth: 100 })).toBe(true)
    expect(isTextTruncated({ scrollWidth: 0, clientWidth: 0 })).toBe(false)
  })
})
