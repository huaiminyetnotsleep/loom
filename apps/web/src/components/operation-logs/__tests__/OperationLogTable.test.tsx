import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { tableHeadAndRowTags } from '@/components/shared/__tests__/table-markup'
import { TABLE_ROW_REVEAL_CLASS } from '@/components/shared/list-layout'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { OPERATION_LOG_TABLE_COLUMNS, OperationLogTable } from '../OperationLogTable'
import { makeOperationLogSummary } from './fixtures'

// Tooltip 内容依赖 Portal，替身直接内联渲染以便检查复制提示。
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
  TooltipProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function renderTable(overrides: Partial<Parameters<typeof OperationLogTable>[0]> = {}) {
  return renderToStaticMarkup(
    <OperationLogTable logs={[makeOperationLogSummary()]} timeZone={SHANGHAI} {...overrides} />,
  )
}

function rowOf(markup: string, id: number): string {
  const marker = `data-operation-log-row="${id}"`
  const start = markup.indexOf(marker)
  if (start === -1) return ''
  const end = markup.indexOf('</tr>', start)
  return markup.slice(start, end === -1 ? undefined : end)
}

describe('OperationLogTable columns', () => {
  it('defines the six read-only columns in the required order', () => {
    expect(OPERATION_LOG_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'occurredAt',
      'action',
      'object',
      'device',
      'ip',
      'result',
    ])
    expect(OPERATION_LOG_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '操作时间',
      '操作类型',
      '操作对象',
      '操作设备',
      'IP地址',
      '结果',
    ])
  })

  it('uses the same column classes for the real table and its loading skeleton', () => {
    const markup = renderTable()
    const { heads, cells } = tableHeadAndRowTags(markup)
    expect(heads).toHaveLength(6)
    expect(cells).toHaveLength(6)
    OPERATION_LOG_TABLE_COLUMNS.forEach((column, index) => {
      for (const token of (column.headClassName ?? '').split(' ')) {
        expect(heads[index]).toContain(token)
      }
      for (const token of (column.cellClassName ?? '').split(' ')) {
        expect(cells[index]).toContain(token)
      }
    })

    const skeleton = renderToStaticMarkup(
      <TableSkeleton columns={OPERATION_LOG_TABLE_COLUMNS} rows={1} />,
    )
    const skeletonHeads = skeleton.match(/<th[\s>][^>]*>/g) ?? []
    expect(skeletonHeads).toHaveLength(6)
    OPERATION_LOG_TABLE_COLUMNS.forEach((column, index) => {
      for (const token of (column.headClassName ?? '').split(' ')) {
        expect(skeletonHeads[index]).toContain(token)
      }
    })
  })
})

describe('OperationLogTable rows', () => {
  it('renders one row with local time, action, snapshot object, device, IP and result', () => {
    const log = makeOperationLogSummary()
    const markup = renderTable({ logs: [log] })
    const row = rowOf(markup, 101)

    expect(markup).toContain('data-operation-log-row="101"')
    expect(row).toContain(`dateTime="${log.occurred_at}"`)
    expect(row).toContain('2026-12-25 20:00:00')
    expect(row).toContain('tabular-nums')
    expect(row).toContain('编辑域名')
    expect(row).toContain('example.com')
    expect(row).toContain('#12')
    expect(row).toContain('sr-only">桌面设备：</span>')
    expect(row).toContain('Chrome 131.0.6778.86')
    expect(row).toContain('macOS 15.1')
    expect(row).toContain('203.0.113.10')
    expect(row).toContain('aria-label="复制 IP 地址 203.0.113.10"')
    expect(row).toContain('成功')
    expect(row).toContain('bg-status-ok-soft')
  })

  it('shows partial completion as a distinct third result badge', () => {
    const markup = renderTable({
      logs: [makeOperationLogSummary({ id: 7, result: 'partial' })],
    })
    const row = rowOf(markup, 7)

    expect(row).toContain('部分完成')
    expect(row).toContain('bg-status-warn-soft')
    expect(row).not.toContain('成功')
  })

  it('names toggle direction from change markers and keeps legacy records neutral', () => {
    const enabled = makeOperationLogSummary({
      id: 1,
      module: 'sites',
      action: 'toggle_active',
      changed_fields: ['is_active', 'is_active:enabled'],
      object_id: 3,
      object_name: 'Home NAS',
    })
    const disabled = makeOperationLogSummary({
      id: 2,
      module: 'accounts',
      action: 'toggle_active',
      changed_fields: ['is_active:disabled'],
      object_id: 8,
      object_name: 'secret@example.com',
    })
    const legacy = makeOperationLogSummary({
      id: 3,
      module: 'sites',
      action: 'toggle_active',
      changed_fields: ['is_active'],
      object_id: 4,
      object_name: 'Old Site',
    })
    const markup = renderTable({ logs: [enabled, disabled, legacy] })

    expect(rowOf(markup, 1)).toContain('启用站点')
    expect(rowOf(markup, 2)).toContain('停用账号')
    expect(rowOf(markup, 3)).toContain('切换站点启用状态')
    for (const id of [1, 2, 3]) {
      expect(rowOf(markup, id)).not.toContain('is_active')
    }
    expect(markup).not.toContain('is_active')
  })

  it('keeps account rows identifier-only and marks missing target details honestly', () => {
    const account = makeOperationLogSummary({
      id: 21,
      module: 'accounts',
      action: 'update',
      object_id: 42,
      object_name: 'leaked@example.com',
      changed_fields: ['email', 'site_ids'],
      target_count: 2,
    })
    const accountUnknown = makeOperationLogSummary({
      id: 22,
      module: 'accounts',
      action: 'update',
      object_id: 43,
      object_name: null,
      changed_fields: ['site_ids'],
      target_count: null,
    })
    const batch = makeOperationLogSummary({
      id: 23,
      module: 'domains',
      action: 'batch_delete',
      object_id: null,
      object_name: null,
      changed_fields: [],
      target_count: 3,
    })
    const batchUnknown = makeOperationLogSummary({
      id: 24,
      module: 'domains',
      action: 'batch_delete',
      object_id: null,
      object_name: null,
      changed_fields: [],
      target_count: null,
    })
    const auth = makeOperationLogSummary({
      id: 25,
      module: 'auth',
      action: 'login',
      object_id: null,
      object_name: null,
      changed_fields: [],
    })
    const markup = renderTable({
      logs: [account, accountUnknown, batch, batchUnknown, auth],
    })

    expect(rowOf(markup, 21)).toContain('#42')
    expect(rowOf(markup, 21)).toContain('关联站点 2 项')
    expect(markup).not.toContain('leaked@example.com')
    expect(rowOf(markup, 22)).toContain('#43')
    expect(rowOf(markup, 22)).toContain('关联站点明细不可用')
    expect(rowOf(markup, 23)).toContain('3 个域名')
    expect(rowOf(markup, 24)).toContain('明细不可用')
    expect(rowOf(markup, 25)).toContain('登录')
    expect(rowOf(markup, 25)).toContain('>—</span>')
  })

  it('renders a dash for missing device and IP and omits versions without a type', () => {
    const missing = makeOperationLogSummary({
      id: 31,
      device_type: null,
      browser: null,
      browser_version: '131.0',
      os: null,
      os_version: '15.1',
      client_ip: null,
    })
    const withDeviceOnly = makeOperationLogSummary({
      id: 32,
      device_type: 'mobile',
      browser: null,
      browser_version: null,
      os: null,
      os_version: null,
      client_ip: null,
    })
    const markup = renderTable({ logs: [missing, withDeviceOnly] })
    const missingRow = rowOf(markup, 31)

    expect(missingRow).not.toContain('131.0')
    expect(missingRow).not.toContain('15.1')
    expect(missingRow).toContain('>—</span>')
    expect(missingRow).not.toContain('复制 IP 地址')
    expect(rowOf(markup, 32)).toContain('手机')
    expect(rowOf(markup, 32)).toContain('lucide-smartphone')
  })

  it('renders system-zone local time for DST history, fixed offsets and missing timezone while keeping raw UTC datetime', () => {
    const spring = makeOperationLogSummary({
      id: 41,
      occurred_at: '2026-03-08T07:00:00.000Z',
    })
    const overlapAfter = makeOperationLogSummary({
      id: 42,
      occurred_at: '2026-11-01T06:30:00.000Z',
    })
    const newYork = renderTable({
      timeZone: { kind: 'iana', name: 'America/New_York' },
      logs: [spring, overlapAfter],
    })
    expect(rowOf(newYork, 41)).toContain('2026-03-08 03:00:00')
    expect(rowOf(newYork, 41)).toContain('dateTime="2026-03-08T07:00:00.000Z"')
    expect(rowOf(newYork, 42)).toContain('2026-11-01 01:30:00')
    expect(rowOf(newYork, 42)).toContain('dateTime="2026-11-01T06:30:00.000Z"')

    const halfHour = renderTable({
      timeZone: { kind: 'iana', name: 'Asia/Kolkata' },
      logs: [spring],
    })
    expect(rowOf(halfHour, 41)).toContain('2026-03-08 12:30:00')

    const fixedZero = renderTable({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
      logs: [spring],
    })
    expect(rowOf(fixedZero, 41)).toContain('2026-03-08 07:00:00')

    const fixedNegative = renderTable({
      timeZone: { kind: 'fixed-offset', offsetMinutes: -210 },
      logs: [spring],
    })
    expect(rowOf(fixedNegative, 41)).toContain('2026-03-08 03:30:00')

    const missing = renderTable({ timeZone: null, logs: [spring] })
    const missingRow = rowOf(missing, 41)
    expect(missingRow).toContain('>—</time>')
    expect(missingRow).toContain('dateTime="2026-03-08T07:00:00.000Z"')
  })

  it('wraps long domain names and IPv6 addresses instead of breaking column layout', () => {
    const longDomain = `${'a'.repeat(60)}.example.com`
    const ipv6 = '2001:db8:85a3:0000:0000:8a2e:0370:7334'
    const markup = renderTable({
      onView: vi.fn(),
      logs: [makeOperationLogSummary({ object_name: longDomain, client_ip: ipv6 })],
    })
    const row = rowOf(markup, 101)

    expect(row).toContain(longDomain)
    expect(row).toContain('line-clamp-2')
    expect(row).toContain('wrap-anywhere')
    expect(row).toContain(`title="${ipv6}"`)
    expect(row).toContain('break-all')
    expect(row).toContain(`aria-label="复制 IP 地址 ${ipv6}"`)
    expect(row).toContain(TABLE_ROW_REVEAL_CLASS)
  })
})

describe('OperationLogTable detail entry and states', () => {
  it('keeps the row clickable and adds a keyboard-reachable named detail button', () => {
    const markup = renderTable({ onView: vi.fn() })
    const rowTag = markup.match(/<tr[^>]*data-operation-log-row="101"[^>]*>/)?.[0] ?? ''

    expect(rowTag).toContain('cursor-pointer')
    expect(rowTag).toContain('group/row')
    expect(rowTag).not.toContain('role="button"')
    expect(rowTag).not.toContain('tabindex')
    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain('aria-label="查看 编辑域名 example.com 详情"')

    const button =
      markup.match(
        /<button[^>]*data-dialog-opener=""[^>]*aria-label="查看 编辑域名 example\.com 详情"[^>]*>编辑域名<\/button>/,
      )?.[0] ?? ''
    expect(button).toContain('type="button"')
    expect(button).toContain('focus-visible:ring-2')
  })

  it('omits the detail button when onView is not provided', () => {
    const markup = renderTable()

    expect(markup).not.toContain('data-dialog-opener')
    expect(markup).not.toContain('aria-label="查看 编辑域名 example.com 详情"')
  })

  it('highlights the active row and leaves others unmarked', () => {
    const markup = renderTable({
      logs: [makeOperationLogSummary({ id: 1 }), makeOperationLogSummary({ id: 2 })],
      activeId: 2,
      onView: vi.fn(),
    })

    const activeRowTag = markup.match(/<tr[^>]*data-operation-log-row="2"[^>]*>/)?.[0] ?? ''
    const idleRowTag = markup.match(/<tr[^>]*data-operation-log-row="1"[^>]*>/)?.[0] ?? ''
    expect(idleRowTag).not.toContain('data-active')
    expect(idleRowTag).not.toContain('bg-accent/55')
    expect(activeRowTag).toContain('data-active="true"')
    expect(activeRowTag).toContain('bg-accent/55')
  })

  it('shows distinct unfiltered and filtered empty states in a single spanning row', () => {
    const unfiltered = renderTable({ logs: [] })
    const emptyRow = unfiltered.slice(unfiltered.indexOf('<tbody'))
    expect(emptyRow).toContain('colSpan="6"')
    expect(unfiltered).toContain('暂无操作日志')
    expect(unfiltered).toContain('操作记录自动保留 30 天')
    expect(unfiltered).not.toContain('没有符合条件的操作记录')
    expect(unfiltered).not.toContain('清除筛选')

    const filtered = renderTable({
      logs: [],
      filtered: true,
      onClearFilters: vi.fn(),
    })
    expect(filtered).toContain('没有符合条件的操作记录')
    expect(filtered).not.toContain('暂无操作日志')
    expect(filtered).toContain('清除筛选')

    expect(renderTable({ logs: [], filtered: true })).not.toContain('清除筛选')
  })

  it('stays read-only without selection, export or row actions', () => {
    const markup = renderTable({ onView: vi.fn() })

    expect(markup).not.toContain('type="checkbox"')
    expect(markup).not.toContain('导出')
    expect(markup).not.toContain('清空')
    expect(markup).not.toContain('aria-label="删除')
    expect(markup).not.toContain('aria-label="编辑')
    expect(markup).not.toContain('role="switch"')
  })
})
