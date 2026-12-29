import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { TaskLogCardList } from '../TaskLogCardList'
import { makeTaskLogSummary, makeTaskLogSummaryFields } from './fixtures'

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function renderCards(overrides: Partial<Parameters<typeof TaskLogCardList>[0]> = {}) {
  return renderToStaticMarkup(
    <TaskLogCardList logs={[makeTaskLogSummary()]} timeZone={SHANGHAI} {...overrides} />,
  )
}

function cardOf(markup: string, id: number): string {
  const marker = `data-task-log-card="${id}"`
  const start = markup.indexOf(marker)
  if (start === -1) return ''
  const next = markup.indexOf('data-task-log-card=', start + marker.length)
  return markup.slice(start, next === -1 ? undefined : next)
}

describe('TaskLogCardList', () => {
  it('mirrors the six desktop fields and order in the mobile card', () => {
    const log = makeTaskLogSummary()
    const markup = renderCards({ logs: [log] })
    const card = cardOf(markup, 501)

    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toContain('data-task-log-card="501"')
    expect(card).toContain(`dateTime="${log.started_at}"`)
    expect(card).toContain('2026-12-25 20:00:00')
    expect(card).toContain('通知任务')
    expect(card).toContain('成功')
    expect(card).toContain('触发方式')
    expect(card).toContain('定时')
    expect(card).toContain('耗时')
    expect(card).toContain('2.5 秒')
    expect(card).toContain(
      '目标日期 2026-12-25，到期域名 3 个，生成提醒 2 条，发送成功 2 条，发送失败 0 条',
    )

    const order = [
      '2026-12-25 20:00:00',
      '成功',
      '通知任务',
      '触发方式',
      '定时',
      '耗时',
      '2.5 秒',
      '目标日期 2026-12-25',
    ].map((text) => card.indexOf(text))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('opens detail through the clickable card body label when onView is provided', () => {
    const markup = renderCards({ onView: vi.fn() })

    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain('aria-label="查看通知任务 #501 详情"')
    expect(markup).toContain('cursor-pointer')
    expect(markup).not.toContain('role="button"')

    const withoutView = renderCards()
    expect(withoutView).not.toContain('data-dialog-opener')
  })

  it('highlights only the active card and wraps long summaries safely', () => {
    const markup = renderCards({
      logs: [
        makeTaskLogSummary({
          id: 1,
          summary: makeTaskLogSummaryFields({
            target_local_date: '2026-12-25',
            domain_count: 14,
            sent: 3,
          }),
        }),
        makeTaskLogSummary({ id: 2 }),
      ],
      activeId: 1,
      onView: vi.fn(),
    })
    const activeTag = markup.match(/<div[^>]*data-task-log-card="1"[^>]*>/)?.[0] ?? ''
    const idleTag = markup.match(/<div[^>]*data-task-log-card="2"[^>]*>/)?.[0] ?? ''

    expect(activeTag).toContain('data-active="true"')
    expect(activeTag).toContain('bg-accent/40')
    expect(idleTag).not.toContain('data-active')
    expect(markup).toContain('wrap-anywhere')
    expect(cardOf(markup, 1)).toContain(
      '到期域名 14 个，生成提醒 2 条，发送成功 3 条，发送失败 0 条',
    )
  })

  it('shows placeholders for missing time zone, time and duration instead of host time', () => {
    const markup = renderCards({
      logs: [makeTaskLogSummary({ duration_ms: null })],
      timeZone: null,
    })
    const card = cardOf(markup, 501)

    expect(card).toContain('—')
    expect(card).not.toContain('20:00:00')
    expect(card).not.toContain('2.5 秒')
  })

  it('distinguishes unfiltered and filtered empty states', () => {
    const empty = renderCards({ logs: [] })
    expect(empty).toContain('暂无任务日志')
    expect(empty).not.toContain('没有符合条件的任务日志')

    const filtered = renderCards({ logs: [], filtered: true, onClearFilters: vi.fn() })
    expect(filtered).toContain('没有符合条件的任务日志')
    expect(filtered).toContain('清除筛选')
    expect(filtered).toContain('试试调整时间范围或筛选条件。')
  })
})
