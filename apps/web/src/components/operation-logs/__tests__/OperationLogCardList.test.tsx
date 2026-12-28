import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { OperationLogCardList } from '../OperationLogCardList'
import { makeOperationLogSummary } from './fixtures'

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
  TooltipProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function renderCards(overrides: Partial<Parameters<typeof OperationLogCardList>[0]> = {}) {
  return renderToStaticMarkup(
    <OperationLogCardList logs={[makeOperationLogSummary()]} timeZone={SHANGHAI} {...overrides} />,
  )
}

function cardOf(markup: string, id: number): string {
  const marker = `data-operation-log-card="${id}"`
  const start = markup.indexOf(marker)
  if (start === -1) return ''
  const next = markup.indexOf('data-operation-log-card=', start + marker.length)
  return markup.slice(start, next === -1 ? undefined : next)
}

describe('OperationLogCardList', () => {
  it('mirrors the six desktop fields and order in the mobile card', () => {
    const log = makeOperationLogSummary()
    const markup = renderCards({ logs: [log] })
    const card = cardOf(markup, 101)

    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toContain('data-operation-log-card="101"')
    expect(card).toContain(`dateTime="${log.occurred_at}"`)
    expect(card).toContain('2026-12-25 20:00:00')
    expect(card).toContain('编辑域名')
    expect(card).toContain('example.com')
    expect(card).toContain('#12')
    expect(card).toContain('桌面设备')
    expect(card).toContain('Chrome 131.0.6778.86')
    expect(card).toContain('macOS 15.1')
    expect(card).toContain('IP地址')
    expect(card).toContain('203.0.113.10')
    expect(card).toContain('aria-label="复制 IP 地址 203.0.113.10"')
    expect(card).toContain('成功')

    const order = [
      '2026-12-25 20:00:00',
      '成功',
      '编辑域名',
      'example.com',
      'Chrome 131.0.6778.86',
      'IP地址',
      '203.0.113.10',
    ].map((text) => card.indexOf(text))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('keeps IP copy visible and separate from the card detail trigger', () => {
    const markup = renderCards({ onView: vi.fn() })

    expect(markup).toContain('data-dialog-opener=""')
    expect(markup).toContain('aria-label="查看 编辑域名 example.com 详情"')
    expect(markup).toMatch(/<button type="button" data-dialog-opener=""[^>]*><\/button>/)
    expect(markup).toContain('cursor-pointer')
    expect(markup).not.toContain('role="button"')

    const copyButton =
      markup.match(/<button[^>]*aria-label="复制 IP 地址 203\.0\.113\.10"[^>]*>/)?.[0] ?? ''
    expect(copyButton).toContain('type="button"')
    // 窄屏卡片的复制按钮与域名、账号卡片一致：40×40 触控区域且不放大图标。
    expect(copyButton).toContain('size-10')
    expect(copyButton).toContain('touch-manipulation')
    expect(copyButton).not.toContain('size-6')
    // 卡片里的复制按钮保持常显，不套用桌面表格按悬停显隐的类。
    expect(copyButton).not.toContain('[@media(hover:hover)]:opacity-0')
  })

  it('omits the detail trigger when onView is not provided', () => {
    const markup = renderCards()

    expect(markup).not.toContain('data-dialog-opener')
    expect(markup).not.toContain('aria-label="查看 编辑域名 example.com 详情"')
  })

  it('highlights only the active card and wraps long domain/IPv6 values safely', () => {
    const longDomain = `${'a'.repeat(60)}.example.com`
    const ipv6 = '2001:db8:85a3:0000:0000:8a2e:0370:7334'
    const markup = renderCards({
      logs: [
        makeOperationLogSummary({ id: 1, object_name: longDomain, client_ip: ipv6 }),
        makeOperationLogSummary({ id: 2 }),
      ],
      activeId: 1,
      onView: vi.fn(),
    })
    const activeTag = markup.match(/<div[^>]*data-operation-log-card="1"[^>]*>/)?.[0] ?? ''
    const idleTag = markup.match(/<div[^>]*data-operation-log-card="2"[^>]*>/)?.[0] ?? ''

    expect(activeTag).toContain('data-active="true"')
    expect(activeTag).toContain('bg-accent/40')
    expect(idleTag).not.toContain('data-active')
    expect(idleTag).not.toContain('bg-accent/40')

    const activeCard = cardOf(markup, 1)
    expect(activeCard).toContain(longDomain)
    expect(activeCard).toContain('min-w-0')
    expect(activeCard).toContain('wrap-anywhere')
    expect(activeCard).toContain('line-clamp-2')
    expect(activeCard).toContain(`title="${ipv6}"`)
    expect(activeCard).toContain('break-all')
  })

  it('shows legacy toggle and privacy-safe object fallbacks on cards', () => {
    const legacy = makeOperationLogSummary({
      id: 11,
      module: 'accounts',
      action: 'toggle_active',
      changed_fields: ['is_active'],
      object_id: 9,
      object_name: 'hidden@example.com',
      device_type: null,
      browser: null,
      browser_version: null,
      os: null,
      os_version: null,
      client_ip: null,
    })
    const markup = renderCards({ logs: [legacy] })
    const card = cardOf(markup, 11)

    expect(card).toContain('切换账号启用状态')
    expect(card).toContain('#9')
    expect(card).not.toContain('hidden@example.com')
    expect(card).not.toContain('is_active')
    expect(card).toContain('>—</span>')
    expect(card).not.toContain('复制 IP 地址')
  })

  it('renders system-zone time for DST, fixed offsets and null timezone while retaining UTC datetime', () => {
    const log = makeOperationLogSummary({ occurred_at: '2026-11-01T06:30:00.000Z' })
    const newYork = renderCards({
      timeZone: { kind: 'iana', name: 'America/New_York' },
      logs: [log],
    })
    expect(cardOf(newYork, 101)).toContain('2026-11-01 01:30:00')
    expect(cardOf(newYork, 101)).toContain('dateTime="2026-11-01T06:30:00.000Z"')

    const kathmandu = renderCards({
      timeZone: { kind: 'iana', name: 'Asia/Kathmandu' },
      logs: [log],
    })
    expect(cardOf(kathmandu, 101)).toContain('2026-11-01 12:15:00')

    const fixed = renderCards({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 330 },
      logs: [log],
    })
    expect(cardOf(fixed, 101)).toContain('2026-11-01 12:00:00')

    const zero = renderCards({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
      logs: [log],
    })
    expect(cardOf(zero, 101)).toContain('2026-11-01 06:30:00')

    const missing = renderCards({ timeZone: null, logs: [log] })
    expect(cardOf(missing, 101)).toContain('>—</time>')
    expect(cardOf(missing, 101)).toContain('dateTime="2026-11-01T06:30:00.000Z"')
  })

  it('distinguishes unfiltered and filtered empty states with a dashed container', () => {
    const unfiltered = renderCards({ logs: [] })
    expect(unfiltered).toContain('border-dashed')
    expect(unfiltered).toContain('暂无操作日志')
    expect(unfiltered).toContain('操作记录自动保留 30 天')
    expect(unfiltered).not.toContain('没有符合条件的操作记录')

    const filtered = renderCards({ logs: [], filtered: true, onClearFilters: vi.fn() })
    expect(filtered).toContain('没有符合条件的操作记录')
    expect(filtered).toContain('清除筛选')
    expect(filtered).not.toContain('暂无操作日志')
    expect(renderCards({ logs: [], filtered: true })).not.toContain('清除筛选')
    expect(unfiltered).not.toContain('data-operation-log-card')
  })

  it('stays read-only without selection or edit controls', () => {
    const markup = renderCards({ onView: vi.fn() })

    expect(markup).not.toContain('type="checkbox"')
    expect(markup).not.toContain('role="switch"')
    expect(markup).not.toContain('aria-label="删除')
    expect(markup).not.toContain('aria-label="编辑')
    expect(markup).not.toContain('导出')
  })
})
