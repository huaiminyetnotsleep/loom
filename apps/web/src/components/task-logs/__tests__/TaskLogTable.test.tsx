import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { tableHeadAndRowTags } from '@/components/shared/__tests__/table-markup'
import { TASK_LOG_TABLE_COLUMNS, TaskLogTable } from '../TaskLogTable'
import { makeTaskLogSummary, makeTaskLogSummaryFields } from './fixtures'

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function renderTable(overrides: Partial<Parameters<typeof TaskLogTable>[0]> = {}) {
  return renderToStaticMarkup(
    <TaskLogTable logs={[makeTaskLogSummary()]} timeZone={SHANGHAI} {...overrides} />,
  )
}

function rowOf(markup: string, id: number): string {
  const marker = `data-task-log-row="${id}"`
  const markerIndex = markup.indexOf(marker)
  if (markerIndex === -1) return ''
  const start = markup.lastIndexOf('<tr', markerIndex)
  const end = markup.indexOf('</tr>', markerIndex)
  return markup.slice(start, end === -1 ? undefined : end)
}

describe('TaskLogTable columns and skeleton alignment', () => {
  it('defines the six read-only columns in the required order', () => {
    expect(TASK_LOG_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'startedAt',
      'taskName',
      'trigger',
      'result',
      'summary',
      'duration',
    ])
    expect(TASK_LOG_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '执行时间',
      '任务名称',
      '触发方式',
      '执行结果',
      '摘要',
      '耗时',
    ])
  })

  it('uses the same column classes for the real table and its loading skeleton', () => {
    const markup = renderTable()
    const { heads, cells } = tableHeadAndRowTags(markup)
    expect(heads).toHaveLength(6)
    expect(cells).toHaveLength(6)
    TASK_LOG_TABLE_COLUMNS.forEach((column, index) => {
      for (const token of (column.headClassName ?? '').split(' ')) {
        expect(heads[index]).toContain(token)
      }
      for (const token of (column.cellClassName ?? '').split(' ')) {
        expect(cells[index]).toContain(token)
      }
    })

    const skeleton = renderToStaticMarkup(
      <TableSkeleton columns={TASK_LOG_TABLE_COLUMNS} rows={1} />,
    )
    const skeletonHeads = skeleton.match(/<th[\s>][^>]*>/g) ?? []
    expect(skeletonHeads).toHaveLength(6)
    TASK_LOG_TABLE_COLUMNS.forEach((column, index) => {
      for (const token of (column.headClassName ?? '').split(' ')) {
        expect(skeletonHeads[index]).toContain(token)
      }
    })
  })
})

describe('TaskLogTable rows', () => {
  it('renders execution time, task name, trigger, result, one-sentence summary and duration', () => {
    const log = makeTaskLogSummary()
    const markup = renderTable({ logs: [log] })
    const row = rowOf(markup, 501)

    expect(row).toContain(`dateTime="${log.started_at}"`)
    expect(row).toContain('2026-12-25 20:00:00')
    expect(row).toContain('通知任务')
    expect(row).toContain('定时')
    expect(row).toContain('成功')
    expect(row).toContain(
      '目标日期 2026-12-25，到期域名 3 个，生成提醒 2 条，发送成功 2 条，发送失败 0 条',
    )
    expect(row).toContain('2.5 秒')
    expect(row).toContain('bg-status-ok-soft')

    // 不显示任何原始枚举、JSON 或内部错误文本。
    for (const raw of ['notification_tick', 'schedule', 'worker', 'server', '{"']) {
      expect(row).not.toContain(raw)
    }
  })

  it.each([
    ['running', '执行中', 'bg-primary/10'],
    ['success', '成功', 'bg-status-ok-soft'],
    ['no_work', '无待办', 'bg-muted'],
    ['skipped', '已跳过', 'bg-muted'],
    ['partial', '部分失败或未完成', 'bg-status-warn-soft'],
    ['failed', '失败', 'bg-status-danger-soft'],
    ['unknown', '结果未知', 'border-dashed'],
  ] as const)('renders result %s as distinct label %s', (result, label, classToken) => {
    const markup = renderTable({
      logs: [
        makeTaskLogSummary({
          result,
          summary: result === 'running' ? null : makeTaskLogSummaryFields(),
        }),
      ],
    })
    const row = rowOf(markup, 501)
    expect(row).toContain(label)
    expect(row).toContain(classToken)
    expect(row).not.toContain(result)
  })

  it('renders summaries for cleanup with unconfirmed completion, missing legacy summary and manual channels', () => {
    const cleanup = makeTaskLogSummary({
      id: 701,
      task_type: 'cleanup',
      summary: makeTaskLogSummaryFields({ deleted: 12, batches: 2, complete: false }),
    })
    const missingSummary = makeTaskLogSummary({
      id: 702,
      task_type: 'manual_domain_expiry_reminder',
      trigger_source: 'manual',
      runtime: 'node',
      result: 'failed',
      error_code: 'timeout',
      summary: null,
    })
    const markup = renderTable({ logs: [cleanup, missingSummary] })
    const cleanupRow = rowOf(markup, 701)
    expect(cleanupRow).toContain('删除 12 条，执行 2 批，尚未确认清完')
    expect(cleanupRow).not.toContain('执行失败')
    expect(rowOf(markup, 702)).toContain('执行失败：发送请求超时')
  })

  it('keeps summaries wrapped and accessible, and shows placeholders for null time and duration', () => {
    const markup = renderTable({
      logs: [
        makeTaskLogSummary({
          id: 801,
          duration_ms: null,
          summary: makeTaskLogSummaryFields({ domain_count: 12 }),
        }),
      ],
      timeZone: null,
    })
    const row = rowOf(markup, 801)

    expect(row).toContain('目标日期 2026-12-25')
    expect(row).toContain('到期域名 12 个，生成提醒 2 条，发送成功 2 条，发送失败 0 条')
    expect(row).toContain('wrap-anywhere')
    expect(row).toContain('min-w-56 max-w-96 whitespace-normal')
    expect(row).toContain('—')
    expect(row).not.toContain('20:00:00')
    expect(row).not.toContain('2.5 秒')
  })

  it('opens detail from an accessible task-name button and highlights the active row', () => {
    const onView = vi.fn()
    const markup = renderTable({
      logs: [makeTaskLogSummary({ id: 501 }), makeTaskLogSummary({ id: 502 })],
      onView,
      activeId: 501,
    })
    const activeRow = rowOf(markup, 501)
    const idleRow = rowOf(markup, 502)

    expect(activeRow).toContain('data-active="true"')
    expect(activeRow).toContain('bg-accent/55')
    expect(idleRow).not.toContain('data-active')
    expect(activeRow).toContain('data-dialog-opener=""')
    expect(activeRow).toContain('aria-label="查看通知任务 #501 详情"')
    expect(activeRow).toContain('cursor-pointer')

    const withoutView = renderTable({ logs: [makeTaskLogSummary()] })
    expect(withoutView).not.toContain('data-dialog-opener')
    expect(withoutView).not.toContain('cursor-pointer')
  })

  it('distinguishes unfiltered empty state from filtered empty state with clear action', () => {
    const empty = renderTable({ logs: [] })
    expect(empty).toContain('暂无任务日志')
    expect(empty).toContain('任务日志自动保留 30 天')
    expect(empty).not.toContain('没有符合条件的任务日志')

    const filtered = renderTable({
      logs: [],
      filtered: true,
      onClearFilters: vi.fn(),
    })
    expect(filtered).toContain('没有符合条件的任务日志')
    expect(filtered).toContain('清除筛选')
    expect(filtered).toContain('试试调整时间范围或筛选条件。')
  })
})
