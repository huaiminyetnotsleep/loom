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
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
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

/** 渲染只有一条记录的表格并取出「费用」单元格的 HTML。 */
function renderFeeCell(overrides: Partial<DomainRow> = {}): string {
  const markup = renderToStaticMarkup(
    <DomainTable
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
  // 数据行的单元格顺序：勾选、域名、状态、日期、费用、注册商、DNS、标签、备注、操作。
  return cells[4] ?? ''
}

describe('DomainTable', () => {
  it('renders clickable notes preview without a separate view button and shows expiry tooltip trigger', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('备注')
    expect(markup).toContain('第一行备注')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).not.toContain('>查看<')
    expect(markup).toContain('aria-label="查看 example.com 的完整备注"')
    expect(markup).toContain('注册日期 - 到期日期')
    expect(markup).toContain(`dateTime="${domain.expires_on}"`)
    expect(markup).toContain(formatDomainDate(domain.expires_on))
    expect(markup).not.toContain('–')
    expect(markup).toContain('data-slot="tooltip-trigger"')
    expect(markup).not.toContain(formatExpiryCountdown(domain.expires_on))
    expect(markup).toContain('aria-label="编辑 example.com"')
    expect(markup).toContain('aria-label="删除 example.com"')
    expect(markup).not.toContain('>编辑<')
    expect(markup).not.toContain('>删除<')

    const headerOrder = [
      '域名',
      '状态',
      '注册日期 - 到期日期',
      '费用',
      '注册商',
      'DNS',
      '标签',
      '备注',
      '操作',
    ].map((label) => markup.indexOf(`${label}</th>`))
    expect(markup.match(/<th[\s>]/g) ?? []).toHaveLength(10)
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
  })

  it('offers create-from-template before the edit action in each row', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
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
  })

  it('formats registered_on and expires_on cleanly when both are present', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, registered_on: '2020-02-01' }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('2020/02/01')
    expect(markup).toContain('2027/01/31')
    expect(markup).toContain('–')
  })

  it('renders tags in their own column and a placeholder when there are none', () => {
    const tagged = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, tags: ['personal', 'very-long-'.repeat(4)] }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    const untagged = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(tagged).toContain('标签</th>')
    expect(tagged).toContain('personal')
    expect(tagged).toContain('break-all')
    expect(untagged).toContain('—')
  })

  it('renders the four fee display states in the fee cell', () => {
    const free = renderFeeCell({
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

    const both = renderFeeCell({
      purchase_amount: 1044,
      purchase_currency: 'USD',
      renewal_amount: 1500,
      renewal_currency: 'JPY',
    })
    expect(both).toContain('购买')
    expect(both).toContain('$10.44')
    expect(both).toContain('续费')
    expect(both).toContain('JP¥1,500')
    expect(both).toContain('text-blue-600')
    expect(both).toContain('text-muted-foreground')
    expect(both).toContain('tabular-nums')
    expect(both).toContain('flex-col')
    expect(both.indexOf('购买')).toBeLessThan(both.indexOf('$10.44'))
    expect(both.indexOf('$10.44')).toBeLessThan(both.indexOf('续费'))
    expect(both).not.toContain('免费')

    const renewalOnly = renderFeeCell({
      renewal_amount: 1288,
      renewal_currency: 'USD',
    })
    expect(renewalOnly).toContain('续费')
    expect(renewalOnly).toContain('$12.88')
    expect(renewalOnly).not.toContain('购买')

    const zero = renderFeeCell({ purchase_amount: 0, purchase_currency: 'USD' })
    expect(zero).toContain('购买')
    expect(zero).toContain('$0.00')

    const unset = renderFeeCell()
    expect(unset).toContain('—')
    expect(unset).toContain('text-muted-foreground')
    expect(unset).not.toContain('购买')
    expect(unset).not.toContain('续费')
    expect(unset).not.toContain('免费')
  })

  it('shows a placeholder when a domain has no notes', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, notes: null }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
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
        domains={[]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(filtered).toContain('没有符合条件的域名')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有域名')
    expect(empty).toContain('还没有域名')
    expect(empty).not.toContain('清除筛选')
  })

  it('renders header and row checkboxes with accessible names', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('aria-label="全选本页"')
    expect(markup).toContain('aria-label="选择 example.com"')
    expect(markup).toContain('aria-checked="false"')
    expect(markup).not.toContain('data-state="selected"')
  })

  it('marks partially selected pages with an indeterminate header checkbox', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain, { ...domain, id: 2, name: 'other.com' }]}
        selectedIds={new Set([1])}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).toContain('data-state="indeterminate"')
    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('data-state="selected"')
    expect(markup).toContain('aria-selected="true"')
    expect(markup).toContain('aria-selected="false"')
  })

  it('renders link columns with the site name and the account identifier beneath it', () => {
    const linked = renderToStaticMarkup(
      <DomainTable
        domains={[
          {
            ...domain,
            registrar_site: { id: 3, name: 'Namecheap' },
            registrar_account: { id: 7, name: '主账号', identifier: 'ops@example.com' },
            dns_site: { id: 4, name: 'Cloudflare' },
            dns_account: null,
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

    // 表头两列在日期之后、标签之前；单元格里站点名一行、登录账号小字一行，
    // 截断样式与 title 全文齐备。
    expect(linked).toContain('Namecheap')
    expect(linked).toContain('ops@example.com')
    expect(linked).toContain('Cloudflare')
    expect(linked).toContain('title="Namecheap"')
    expect(linked).toContain('title="ops@example.com"')
    expect(linked).toContain('truncate')

    // 只填了站点：只有站点名一行，没有账号小字（该格没有第二行）。
    const siteOnly = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, dns_site: { id: 4, name: 'Cloudflare' } }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(siteOnly).toContain('Cloudflare')

    // 两组都没填：显示占位符。
    const unlinked = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    expect(unlinked).toContain('—')
  })

  it('renders the empty state across all ten columns without a header checkbox', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect(markup).not.toContain('全选本页')
    expect(markup).toContain('colSpan="10"')
  })

  it('keeps the empty-state placeholder row free of sticky action column styles', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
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

    expect(cellTag).toContain('colSpan="10"')
    expect(rowTag).not.toContain('group/row')
    expect(cellTag).not.toMatch(/\blg:(?:sticky|right-0|z-|bg-|w-\[|before:|after:|group-)/)
  })

  it('marks every header cell sticky for the scrollable table view', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    // 吸顶类：位置固定、不透明背景；底线由单元格的 ::after 伪元素画出——折叠
    // 边框模式把单元格边框画在表格网格线上，不跟着吸顶走，单元格不带 border-b。
    // `<th` 后必须跟空白或 `>`，避免把 `<thead>` 也算进表头单元格。
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    expect(heads).toHaveLength(10)
    for (const head of heads) {
      expect(head).toContain('sticky top-0 z-10 bg-background')
      expect(head).toContain(
        'after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border',
      )
      expect(head).not.toContain('border-b')
    }
    // 表头行不再画折叠边框（那条线会跟着表头滚走），只剩伪元素一条线，不会双线。
    // renderToStaticMarkup 会把属性值里的 `&` 转义成 `&amp;`。
    const theadClass = markup.match(/<thead[^>]*class="([^"]*)"/)?.[1] ?? ''
    expect(theadClass).toContain('[&amp;_tr]:border-b-0')
    expect(theadClass.replace('[&amp;_tr]:border-b-0', '')).not.toContain('border-b')
  })

  it('keeps the domain name on a single truncating line with a copy button', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    // 列宽上限 max-w-56（224px）：域名不再逐字折行，内层文字块单行截断，
    // 超出部分靠省略号消化，列不会把表格撑宽。
    expect(markup).toContain('max-w-56')
    // 域名文字块单行截断，不再逐字折行；左侧是固定复制按钮，右侧是可收缩文字。
    expect(markup).toContain('flex min-w-0 items-center gap-0.5')
    expect(markup).toContain('min-w-0 truncate font-mono')
    expect(markup).toContain('>example.com</span>')
    // 悬停全文走 Tooltip，不用原生 title。
    expect(markup).not.toContain('title="example.com"')
    // 初始按未截断渲染（截断状态在 effect 里测，静态渲染测不到），全文只出现在
    // 文字块本身：`>example.com<` 仅命中一次，即悬停全文在未确认截断前不渲染。
    expect(markup.match(/>example\.com</g) ?? []).toHaveLength(1)
    // 复制按钮写明复制的是哪个域名。
    expect(markup).toContain('aria-label="复制域名 example.com"')
  })

  it('places the copy button before the domain text, with the checkbox still leftmost', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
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
    const copy = markup.indexOf(`aria-label="复制域名 ${domain.name}"`)
    const text = markup.indexOf(`>${domain.name}</span>`)
    expect(checkbox).toBeGreaterThan(-1)
    expect(copy).toBeGreaterThan(-1)
    expect(text).toBeGreaterThan(-1)
    expect(checkbox).toBeLessThan(copy)
    expect(copy).toBeLessThan(text)
  })

  it('keeps ten columns and the tags column untouched when the domain cell changes', () => {
    const tagged = renderToStaticMarkup(
      <DomainTable
        domains={[{ ...domain, tags: ['personal'] }]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    expect((tagged.match(/<th[\s>]/g) ?? []).length).toBe(10)
    expect(tagged).toContain('aria-label="example.com 的标签"')
    expect(tagged).toContain('break-all')
  })

  it('drives the real header and cell classes from the ten-column definition in order', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    // 静态标记转义了属性里的引号和 &amp;，解码后与列定义的类名逐字比较。
    const { heads, cells } = tableHeadAndRowTags(markup)

    expect(DOMAIN_TABLE_COLUMNS).toHaveLength(10)
    expect(DOMAIN_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'select',
      'name',
      'status',
      'dates',
      'fee',
      'registrar',
      'dns',
      'tags',
      'notes',
      'actions',
    ])
    expect(DOMAIN_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '',
      '域名',
      '状态',
      '注册日期 - 到期日期',
      '费用',
      '注册商',
      'DNS',
      '标签',
      '备注',
      '操作',
    ])
    expect(heads).toHaveLength(DOMAIN_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(DOMAIN_TABLE_COLUMNS.length)
    // 表头与第一行单元格的宽度类逐列来自同一份列定义。
    DOMAIN_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })
    // 操作列的表头和单元格带固定列类名与同一宽度。
    expect(heads[9]).toContain('lg:right-0')
    expect(heads[9]).toContain('lg:w-[108px]')
    expect(cells[9]).toContain('lg:sticky')
    expect(cells[9]).toContain('lg:right-0')
    expect(cells[9]).toContain('lg:w-[108px]')
  })

  it('protects the notes column width with a minimum width and narrower fee and tags columns', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set()}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    const cells = markup.match(/<td[\s>][^>]*>/g) ?? []
    // 费用表头与单元格：最小宽度按常见金额定的 min-w-30，不折行。
    expect(heads[4]).toContain('min-w-30 whitespace-nowrap')
    expect(cells[4]).toContain('min-w-30 whitespace-nowrap')
    // 标签表头与单元格：最小宽度收紧到 min-w-19，标签仍可折行。
    expect(heads[7]).toContain('min-w-19')
    expect(cells[7]).toContain('min-w-19 max-w-64')
    // 备注表头与单元格：保留 30% 偏好宽度与至少 160px 的可读下限。
    expect(heads[8]).toContain('w-[30%] min-w-40')
    expect(cells[8]).toContain('w-[30%] min-w-40 max-w-64')
    // 域名列上限恢复到加费用列之前的 max-w-56。
    expect(cells[1]).toContain('max-w-56')
  })

  it('fixes the actions header and cells to the right with the same opaque width on desktop', () => {
    const markup = renderToStaticMarkup(
      <DomainTable
        domains={[domain]}
        selectedIds={new Set([domain.id])}
        onToggleDomain={vi.fn()}
        onTogglePage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreateFrom={vi.fn()}
      />,
    )

    // 唯一带右侧固定类的表头是「操作」列，沿用吸顶且层级高于列体。
    expect(markup.match(/<th[^>]*lg:right-0[^>]*>/g)).toHaveLength(1)
    const opsHead = markup.match(/<th[^>]*>操作<\/th>/)?.[0] ?? ''
    expect(opsHead).toContain('sticky top-0 z-10')
    expect(opsHead).toContain('lg:right-0')
    expect(opsHead).toContain('lg:w-[108px]')
    for (const separator of [
      'lg:before:pointer-events-none',
      'lg:before:absolute',
      'lg:before:inset-y-0',
      'lg:before:left-0',
      'lg:before:w-px',
      'lg:before:bg-border',
      'lg:before:content-[&#x27;&#x27;]',
    ]) {
      expect(opsHead).toContain(separator)
    }

    // 列体同样右侧固定、完全不透明；层级 z-[1] 低于表头 z-10。
    expect(markup.match(/<td[^>]*lg:sticky[^>]*>/g)).toHaveLength(1)
    const opsCell = markup.match(/<td[^>]*lg:sticky[^>]*>/)?.[0] ?? ''
    expect(opsCell).toContain('lg:right-0')
    expect(opsCell).toContain('lg:z-[1]')
    expect(opsCell).toContain('lg:bg-background')
    expect(opsCell).toContain('lg:transition-colors')
    expect(opsCell).toContain(
      'lg:group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
    )
    expect(opsCell).toContain(
      'lg:group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))]',
    )
    expect(opsCell).toContain('lg:group-data-[state=selected]/row:bg-muted')
    // 左边缘分隔线走伪元素，不占列宽。
    for (const separator of [
      'lg:before:pointer-events-none',
      'lg:before:absolute',
      'lg:before:inset-y-0',
      'lg:before:left-0',
      'lg:before:w-px',
      'lg:before:bg-border',
      'lg:before:content-[&#x27;&#x27;]',
    ]) {
      expect(opsCell).toContain(separator)
    }
    expect(opsCell).not.toContain('border-l')
    // 底边线同样画在 ::after 上（与表头一致），最后一行不画。
    for (const line of [
      'lg:after:pointer-events-none',
      'lg:after:absolute',
      'lg:after:inset-x-0',
      'lg:after:bottom-0',
      'lg:after:h-px',
      'lg:after:bg-border',
      'lg:after:content-[&#x27;&#x27;]',
      'lg:group-last/row:after:hidden',
    ]) {
      expect(opsCell).toContain(line)
    }
    expect(opsCell).not.toContain('border-b')

    // 表头与列体使用同一个明确宽度。
    const headWidth = opsHead.match(/lg:w-\[(\d+)px\]/)?.[1]
    const cellWidth = opsCell.match(/lg:w-\[(\d+)px\]/)?.[1]
    expect(headWidth).toBe('108')
    expect(cellWidth).toBe(headWidth)

    // 行需要带命名 group，列体的悬停/选中/展开背景才会跟随行状态。
    const rowTag = markup.match(/<tr[^>]*data-state="selected"[^>]*>/)?.[0] ?? ''
    expect(rowTag).toContain('group/row')

    // 外框右侧滚动留白与固定操作列等宽。
    expect(markup).toMatch(/class="[^"]*\blg:scroll-pr-\[108px\]/)
  })

  it('renders the skeleton from the same column definitions with invisible typical content', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={DOMAIN_TABLE_COLUMNS} rows={1} />)
    const body = markup.slice(markup.indexOf('<tbody'))

    // 表头与表体逐列沿用同一份列定义的宽度类。
    const { heads, cells } = tableHeadAndRowTags(markup)
    expect(heads).toHaveLength(DOMAIN_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(DOMAIN_TABLE_COLUMNS.length)
    DOMAIN_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })

    // 随内容变宽的列保留不可见的典型内容，由它撑出与真实单元格一致的列宽和行高。
    for (const content of [
      'site-main-web.example.com',
      '正常',
      '2025/03/12',
      '2027/03/12',
      '域名-注册商',
      'home-account',
      '域名-DNS',
      '标签',
    ]) {
      expect(body).toContain(`<span class="invisible">${content}</span>`)
    }
    // 日期颜色分别挂在外层内容盒上，不可见文字本身仍是同一结构。
    expect(body).toContain(
      '<span class="relative inline-block text-muted-foreground"><span class="invisible">2025/03/12</span>',
    )
    expect(body).toContain(
      '<span class="relative inline-block font-medium text-foreground"><span class="invisible">2027/03/12</span>',
    )
    // 费用两行各由一整行金额内容撑高。
    expect(
      body.match(/<span class="relative inline-block whitespace-nowrap tabular-nums">/g),
    ).toHaveLength(2)
    expect(body).toContain('$1,234.50')
    expect(body).toContain('$12,345.67')
    // 备注按两行截断的典型内容撑高。
    expect(body).toContain(
      '<span class="invisible line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">续费金额和到期时间，同时关联到 DNS 记录</span>',
    )
    // 行高由占位内容撑出，不再写死 h-11。
    for (const row of body.match(/<tr[\s>][^>]*>/g) ?? []) {
      expect(row).not.toContain('h-11')
    }
  })
})

describe('isTextTruncated', () => {
  it('detects horizontal overflow by comparing scrollWidth with clientWidth', () => {
    expect(isTextTruncated({ scrollWidth: 100, clientWidth: 100 })).toBe(false)
    expect(isTextTruncated({ scrollWidth: 101, clientWidth: 100 })).toBe(true)
    expect(isTextTruncated({ scrollWidth: 0, clientWidth: 0 })).toBe(false)
    expect(isTextTruncated({ scrollWidth: 240, clientWidth: 208 })).toBe(true)
  })
})
