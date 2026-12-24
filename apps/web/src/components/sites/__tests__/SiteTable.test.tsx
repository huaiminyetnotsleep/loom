import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SiteListRow } from '@/api'
import { tableHeadAndRowTags } from '@/components/shared/__tests__/table-markup'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { SITE_TABLE_COLUMNS, SiteTable } from '../SiteTable'

const site: SiteListRow = {
  id: 1,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: '家庭服务',
  icon_url: null,
  notes: '第一行备注\n第二行备注，内容足够长时会截断为两行。',
  is_active: true,
  account_count: 0,
}

function renderTable(overrides: Partial<Parameters<typeof SiteTable>[0]> = {}, row = site) {
  return renderToStaticMarkup(
    <SiteTable
      sites={[row]}
      selectedIds={new Set<number>()}
      onToggleSite={vi.fn()}
      onTogglePage={vi.fn()}
      onToggleActive={vi.fn()}
      togglingIds={new Set()}
      favoritingIds={new Set()}
      onToggleFavorite={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onOpenNotes={vi.fn()}
      onOpenAccounts={vi.fn()}
      {...overrides}
    />,
  )
}

describe('SiteTable', () => {
  it('renders the columns in order with the checkbox column first', () => {
    const markup = renderTable()

    const headerOrder = ['站点', '分类', '账号', '备注', '状态', '操作'].map((label) =>
      markup.indexOf(`${label}</th>`),
    )
    expect(headerOrder.every((idx) => idx >= 0)).toBe(true)
    expect([...headerOrder].sort((a, b) => a - b)).toEqual(headerOrder)
    // 勾选列在最前：表头勾选框出现在「站点」表头之前。
    expect(markup.indexOf('aria-label="全选本页"')).toBeLessThan(markup.indexOf('站点</th>'))
  })

  it('opens the site link in a new tab and shows the URL as titled small text', () => {
    const markup = renderTable()

    expect(markup).toContain('href="http://nas.local:5000"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('title="http://nas.local:5000"')
    expect(markup).toContain('truncate')
  })

  it('shows the category chip and the notes preview button', () => {
    const markup = renderTable()

    expect(markup).toContain('家庭服务')
    expect(markup).toContain('bg-secondary')
    expect(markup).toContain('aria-label="查看 Home NAS 的完整备注"')
    expect(markup).toContain('line-clamp-2')
    expect(markup).toContain('wrap-anywhere')
  })

  it('renders placeholders when category and notes are absent', () => {
    const markup = renderTable({}, { ...site, category: null, notes: null })

    expect(markup).toContain('—')
    expect(markup).not.toContain('的完整备注')
  })

  it('renders the account count as an accessible text button after the category cell', () => {
    const markup = renderTable({}, { ...site, account_count: 3 })

    expect(markup).toContain('aria-label="查看 Home NAS 的账号（3 个）"')
    expect(markup).toContain('>3 个账号</button>')
    // 账号单元格在分类单元格之后、备注单元格之前。
    const category = markup.indexOf('家庭服务')
    const accounts = markup.indexOf('查看 Home NAS 的账号')
    const notes = markup.indexOf('查看 Home NAS 的完整备注')
    expect(accounts).toBeGreaterThan(category)
    expect(accounts).toBeLessThan(notes)
    // 数字用表格数字对齐，按钮不带 disabled 属性。
    expect(markup).toContain('tabular-nums')
    expect(markup).not.toContain('disabled=""')
  })

  it('renders a dash instead of the account button when the site has no accounts', () => {
    const markup = renderTable({}, { ...site, account_count: 0 })

    expect(markup).not.toContain('的账号（')
    expect(markup).not.toContain('个账号</button>')
    expect(markup).toContain('—')
  })

  it('renders an enabled switch with the accessible name for enabled sites', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="启用 Home NAS"')
    expect(markup).toContain('data-state="checked"')
    expect(markup).not.toContain('已停用')
  })

  it('renders an unchecked switch for disabled sites', () => {
    const markup = renderTable({}, { ...site, is_active: false })

    expect(markup).toContain('data-state="unchecked"')
    expect(markup).not.toContain('data-state="checked"')
  })

  it('marks the switch aria-disabled while its toggle request is in flight', () => {
    const markup = renderTable({ togglingIds: new Set([site.id]) })

    expect(markup).toContain('aria-disabled="true"')
    // 不再用 disabled：禁用会把键盘焦点甩到 body。
    expect(markup).not.toContain('disabled=""')
    expect(markup).not.toContain('data-disabled=""')
    // 半透明外观与原先的 disabled 样式一致（类名里的 data-disabled:opacity-50 不会以空格开头）。
    expect(markup).toContain(' opacity-50')
  })

  it('keeps the other rows interactive while one row is toggling', () => {
    const other: SiteListRow = { ...site, id: 2, name: 'V2EX' }
    const markup = renderTable({
      sites: [site, other],
      togglingIds: new Set([site.id]),
      favoriteIds: new Set<number>(),
    })

    // 只有进行中的那一行带 aria-disabled，其他行可以正常切换。
    expect(markup.split('aria-disabled="true"').length - 1).toBe(1)
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('aria-label="启用 Home NAS"')
    expect(markup).toContain('aria-label="启用 V2EX"')
  })

  it('renders an accessible favorite star with the unfavorited label by default', () => {
    const markup = renderTable({ favoriteIds: new Set<number>() })

    expect(markup).toContain('aria-label="加入常用 Home NAS"')
    expect(markup).not.toContain('aria-label="取消常用 Home NAS"')
    expect(markup).not.toContain('aria-disabled="true"')
    expect(markup).toContain('data-site-favorite="1"')
    // 未收藏：不填色。
    expect(markup).not.toContain('fill-amber-400')
  })

  it('shows the filled star and the removal label for favorited sites', () => {
    const markup = renderTable({ favoriteIds: new Set([site.id]) })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('fill-amber-400')
    expect(markup).not.toContain('aria-disabled="true"')
  })

  it('keeps the star inert while favorite data is unavailable', () => {
    // favoriteIds 缺省 = 收藏数据未就绪：未知不当作未收藏，星标不可操作。
    const unknown = renderTable()
    expect(unknown).toContain('aria-label="加入常用 Home NAS"')
    expect(unknown).toContain('aria-disabled="true"')
    expect(unknown).toContain('opacity-50')

    // 进行中的星标同样不可重复操作。
    const pending = renderTable({
      favoriteIds: new Set<number>(),
      favoritingIds: new Set([site.id]),
    })
    expect(pending).toContain('aria-disabled="true"')
    expect(pending).not.toContain('disabled=""')
  })

  it('gates the star while a reorder save is in flight without dropping focus', () => {
    // 排序保存期间（含切换到表格视图后）：已收藏星标也进入不可操作态，
    // aria-disabled + 拦截，不用 disabled 属性（保留键盘焦点）。
    const markup = renderTable({ favoriteIds: new Set([site.id]), favoriteDisabled: true })

    expect(markup).toContain('aria-label="取消常用 Home NAS"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
  })

  it('renders edit and delete icon buttons with accessible names at the row end', () => {
    const markup = renderTable()

    expect(markup).toContain('aria-label="编辑 Home NAS"')
    expect(markup).toContain('aria-label="删除 Home NAS"')
    expect(markup).not.toContain('>编辑</span>')
    expect(markup).not.toContain('>删除</span>')
    const edit = markup.indexOf('aria-label="编辑 Home NAS"')
    const del = markup.indexOf('aria-label="删除 Home NAS"')
    const notes = markup.indexOf('aria-label="查看 Home NAS 的完整备注"')
    const status = markup.indexOf('aria-label="启用 Home NAS"')
    expect(edit).toBeGreaterThan(status)
    expect(edit).toBeGreaterThan(notes)
    expect(del).toBeGreaterThan(edit)
  })

  it('distinguishes a filtered empty result from an empty list', () => {
    const filtered = renderTable({ sites: [], filtered: true, onClearFilters: vi.fn() })
    const empty = renderTable({ sites: [] })

    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('换个关键词、分类或状态再试试')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('还没有站点')
    expect(empty).toContain('还没有站点')
    expect(empty).toContain('点击「新建站点」添加第一个站点')
    expect(empty).not.toContain('清除筛选')
  })

  it('renders the empty state across all seven columns without the header checkbox', () => {
    const markup = renderTable({ sites: [] })

    expect(markup).toContain('colSpan="7"')
    expect(markup).not.toContain('aria-label="全选本页"')
  })

  it('keeps the empty-state placeholder row free of sticky action column styles', () => {
    const markup = renderTable({ sites: [] })
    const body = markup.slice(markup.indexOf('<tbody'))
    const rowTag = body.match(/<tr[^>]*>/)?.[0] ?? ''
    const cellTag = body.match(/<td[^>]*>/)?.[0] ?? ''

    expect(cellTag).toContain('colSpan="7"')
    expect(rowTag).not.toContain('group/row')
    expect(cellTag).not.toMatch(/\blg:(?:sticky|right-0|z-|bg-|w-\[|before:|after:|group-)/)
  })

  it('renders the header checkbox as unchecked, checked and indeterminate', () => {
    // 截取表头勾选框的整个开标签（data-state 等属性排在 aria-label 之前，
    // 必须从 <button 起截），到第一个行勾选框为止。
    const headerSegment = (markup: string) => {
      const label = markup.indexOf('aria-label="全选本页"')
      const tagStart = markup.lastIndexOf('<button', label)
      const end = markup.indexOf('aria-label="选择', label)
      return markup.slice(tagStart, end)
    }

    // 未选：表头为未选状态。
    expect(headerSegment(renderTable())).toContain('data-state="unchecked"')
    // 当页全部已选：表头为全选状态。
    expect(headerSegment(renderTable({ selectedIds: new Set([site.id]) }))).toContain(
      'data-state="checked"',
    )
    // 当页部分已选：表头为半选状态（data-state 与 aria-checked 双重表达）。
    const other: SiteListRow = { ...site, id: 2, name: 'V2EX' }
    const partial = headerSegment(
      renderTable({ sites: [site, other], selectedIds: new Set([site.id]) }),
    )
    expect(partial).toContain('data-state="indeterminate"')
    expect(partial).toContain('aria-checked="mixed"')
  })

  it('marks selected rows with data-state and aria-selected and labels row checkboxes', () => {
    const other: SiteListRow = { ...site, id: 2, name: 'V2EX' }
    const markup = renderTable({ sites: [site, other], selectedIds: new Set([site.id]) })

    // 已选行带选中样式与 aria-selected；另一行为未选。
    expect(markup).toContain('data-state="selected"')
    expect(markup).toContain('aria-selected="true"')
    expect(markup).toContain('aria-selected="false"')
    expect(markup).toContain('aria-label="选择 Home NAS"')
    expect(markup).toContain('aria-label="选择 V2EX"')
    // 已选行的勾选框为选中状态、未选行为未选状态（截取各自的行勾选框开标签）。
    const rowSegment = (rowName: string) => {
      const label = markup.indexOf(`aria-label="选择 ${rowName}"`)
      return markup.slice(markup.lastIndexOf('<button', label), label)
    }
    expect(rowSegment('Home NAS')).toContain('data-state="checked"')
    expect(rowSegment('V2EX')).toContain('data-state="unchecked"')
  })

  it('marks every header cell sticky for the scrollable table view', () => {
    const markup = renderTable()

    // 吸顶类：位置固定、不透明背景；底线由单元格的 ::after 伪元素画出——折叠
    // 边框模式把单元格边框画在表格网格线上，不跟着吸顶走，单元格不带 border-b。
    // `<th` 后必须跟空白或 `>`，避免把 `<thead>` 也算进表头单元格。
    const heads = markup.match(/<th[\s>][^>]*>/g) ?? []
    expect(heads).toHaveLength(7)
    expect(SITE_TABLE_COLUMNS).toHaveLength(heads.length)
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

  it('drives the real header and cell classes from the seven-column definition in order', () => {
    const markup = renderTable()
    const { heads, cells } = tableHeadAndRowTags(markup)

    expect(SITE_TABLE_COLUMNS).toHaveLength(7)
    expect(SITE_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'select',
      'name',
      'category',
      'accounts',
      'notes',
      'status',
      'actions',
    ])
    expect(SITE_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '',
      '站点',
      '分类',
      '账号',
      '备注',
      '状态',
      '操作',
    ])
    expect(heads).toHaveLength(SITE_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(SITE_TABLE_COLUMNS.length)
    // 表头与第一行单元格的宽度类逐列来自同一份列定义。
    SITE_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })
    // 操作列的表头和单元格带固定列类名与同一宽度。
    expect(heads[6]).toContain('lg:right-0')
    expect(heads[6]).toContain('lg:w-[108px]')
    expect(cells[6]).toContain('lg:sticky')
    expect(cells[6]).toContain('lg:right-0')
    expect(cells[6]).toContain('lg:w-[108px]')
  })

  it('fixes the actions header and cells to the right with the same opaque width on desktop', () => {
    const markup = renderTable({ selectedIds: new Set([site.id]) })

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

    // 表头与列体使用同一个明确宽度（星标、编辑、删除三个按钮）。
    const headWidth = opsHead.match(/lg:w-\[(\d+)px\]/)?.[1]
    const cellWidth = opsCell.match(/lg:w-\[(\d+)px\]/)?.[1]
    expect(headWidth).toBe('108')
    expect(cellWidth).toBe(headWidth)

    // 新增的固定列类全部带 lg: 前缀，移动端卡片视图不受影响。
    // 列体不带前缀的只剩 TableCell 自带的排版类。
    const opsCellClass = opsCell.match(/class="([^"]*)"/)?.[1] ?? ''
    const opsCellTokens = opsCellClass.split(' ').filter(Boolean)
    expect(opsCellTokens.filter((token) => token.startsWith('lg:')).length).toBeGreaterThan(0)
    expect(opsCellTokens.filter((token) => !token.startsWith('lg:'))).toEqual([
      'p-2',
      'align-middle',
      'whitespace-nowrap',
      '[&amp;:has([role=checkbox])]:pr-0',
    ])
    const opsHeadClass = opsHead.match(/class="([^"]*)"/)?.[1] ?? ''
    const opsHeadTokens = opsHeadClass.split(' ').filter(Boolean)
    expect(opsHeadTokens).toContain('lg:right-0')
    expect(opsHeadTokens).not.toContain('right-0')
    expect(opsHeadTokens).not.toContain('w-[108px]')
    expect(
      opsHeadTokens
        .filter((token) => token.includes('before:'))
        .every((token) => token.startsWith('lg:')),
    ).toBe(true)

    // 行需要带命名 group，列体的悬停/选中/展开背景才会跟随行状态。
    const rowTag = markup.match(/<tr[^>]*data-state="selected"[^>]*>/)?.[0] ?? ''
    expect(rowTag).toContain('group/row')

    // 外框右侧滚动留白与固定操作列等宽。
    expect(markup).toMatch(/class="[^"]*\blg:scroll-pr-\[108px\]/)
  })

  it('renders the skeleton from the same column definitions with invisible typical content', () => {
    const markup = renderToStaticMarkup(<TableSkeleton columns={SITE_TABLE_COLUMNS} rows={1} />)
    const body = markup.slice(markup.indexOf('<tbody'))

    // 表头与表体逐列沿用同一份列定义的宽度类。
    const { heads, cells } = tableHeadAndRowTags(markup)
    expect(heads).toHaveLength(SITE_TABLE_COLUMNS.length)
    expect(cells).toHaveLength(SITE_TABLE_COLUMNS.length)
    SITE_TABLE_COLUMNS.forEach((column, index) => {
      if (column.headClassName) {
        expect(heads[index]).toContain(column.headClassName)
      }
      if (column.cellClassName) {
        expect(cells[index]).toContain(column.cellClassName)
      }
    })

    // 随内容变宽的列保留不可见的典型内容，由它撑出与真实单元格一致的列宽和行高。
    for (const content of ['域名-注册商', 'https://platform.pages.example', '注册商', '1 个账号']) {
      expect(body).toContain(`<span class="invisible">${content}</span>`)
    }
    // 备注按两行截断的典型内容撑高。
    expect(body).toContain(
      '<span class="invisible line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">常用的内部主站点</span>',
    )
    // 状态列用开关尺寸的占位条，操作列三个按钮方块。
    expect(body).toContain('h-[18.4px] w-8 shrink-0 rounded-full')
    expect(body.match(/size-7/g)).toHaveLength(3)
    // 行高由占位内容撑出，不再写死 h-11。
    for (const row of body.match(/<tr[\s>][^>]*>/g) ?? []) {
      expect(row).not.toContain('h-11')
    }
  })
})
