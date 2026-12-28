import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { formatNotificationTime } from '../notification-delivery'
import {
  NOTIFICATION_CHANNEL_TABLE_COLUMNS,
  NotificationChannelTable,
} from '../NotificationChannelTable'
import { NEW_YORK_ZONE, SHANGHAI_ZONE, makeChannel } from './fixtures'

const noop = vi.fn()

const renderTable = (
  channels = [makeChannel()],
  timeZone: Parameters<typeof NotificationChannelTable>[0]['timeZone'] = SHANGHAI_ZONE,
) =>
  renderToStaticMarkup(
    <NotificationChannelTable
      channels={channels}
      timeZone={timeZone}
      togglingIds={new Set()}
      testingIds={new Set()}
      onToggle={noop}
      onTest={noop}
      onEdit={noop}
      onDelete={noop}
    />,
  )

describe('NOTIFICATION_CHANNEL_TABLE_COLUMNS', () => {
  it('defines the six columns in visual order', () => {
    expect(NOTIFICATION_CHANNEL_TABLE_COLUMNS.map((column) => column.label)).toEqual([
      '类型',
      '名称',
      '凭据',
      '最近发送',
      '启用',
      '操作',
    ])
  })
})

describe('NotificationChannelTable', () => {
  it('renders the header labels and a row per channel', () => {
    const markup = renderTable([makeChannel({ id: 3, name: '飞书群' }), makeChannel({ id: 4 })])

    const positions = ['类型', '名称', '凭据', '最近发送', '启用', '操作'].map((label) =>
      markup.indexOf(`>${label}</th>`),
    )
    expect(positions.every((position) => position > -1)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(markup.match(/data-notification-channel-row=/g)).toHaveLength(2)
    expect(markup).toContain('飞书群')
    expect(markup).toContain('****1234')
  })

  it('shows the type badge label for every channel type', () => {
    const markup = renderTable([
      makeChannel({ id: 1, type: 'webhook', name: 'A' }),
      makeChannel({ id: 2, type: 'telegram', name: 'B' }),
      makeChannel({ id: 3, type: 'discord', name: 'C' }),
      makeChannel({ id: 4, type: 'feishu', name: 'D' }),
      makeChannel({ id: 5, type: 'dingtalk', name: 'E' }),
    ])

    for (const label of ['Webhook', 'Telegram', 'Discord', '飞书', '钉钉']) {
      expect(markup).toContain(label)
    }
  })

  it('shows the last delivery time, failure reason or the never-sent note', () => {
    const sentAt = '2026-12-26T01:02:03.000Z'
    const failedAt = '2026-12-26T02:03:04.000Z'
    const markup = renderTable([
      makeChannel({
        id: 1,
        name: '成功渠道',
        lastDelivery: { status: 'sent', at: sentAt, error: null },
      }),
      makeChannel({
        id: 2,
        name: '失败渠道',
        lastDelivery: { status: 'failed', at: failedAt, error: 'timeout' },
      }),
      makeChannel({ id: 3, name: '未发渠道', lastDelivery: null }),
    ])

    expect(markup).toContain(`dateTime="${sentAt}"`)
    expect(markup).toContain(formatNotificationTime(sentAt, SHANGHAI_ZONE))
    expect(markup).toContain(`dateTime="${failedAt}"`)
    expect(markup).toContain('失败：发送超时，请稍后重试')
    expect(markup).toContain('还没发送过')
  })

  it('renders an enabled switch per channel with a contextual accessible name', () => {
    const markup = renderTable([
      makeChannel({ id: 1, name: '启用中', enabled: true }),
      makeChannel({ id: 2, name: '已停用', enabled: false }),
    ])

    expect(markup).toContain('aria-label="启用 启用中"')
    expect(markup).toContain('aria-label="启用 已停用"')
    expect(markup.match(/role="switch"/g)).toHaveLength(2)
    expect(markup).toContain('aria-checked="true"')
    expect(markup).toContain('aria-checked="false"')
  })

  it('renders the three row actions with contextual accessible names', () => {
    const markup = renderTable([makeChannel({ id: 1, name: '运维群' })])

    expect(markup).toContain('aria-label="发送测试 运维群"')
    expect(markup).toContain('aria-label="编辑 运维群"')
    expect(markup).toContain('aria-label="删除 运维群"')
    expect(markup).toContain('>发送测试</button>')
    expect(markup).toContain('>编辑</button>')
    expect(markup).toContain('>删除</button>')
  })

  it('shows testing state on the matching row only with aria-disabled instead of disabled', () => {
    const markup = renderToStaticMarkup(
      <NotificationChannelTable
        channels={[makeChannel({ id: 1, name: '测试中' }), makeChannel({ id: 2, name: '空闲' })]}
        timeZone={SHANGHAI_ZONE}
        togglingIds={new Set([1])}
        testingIds={new Set([1])}
        onToggle={noop}
        onTest={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )

    expect(markup).toContain('>测试中…</button>')
    expect(markup).toContain('aria-label="发送测试 测试中"')
    expect(markup).toContain('aria-label="启用 测试中"')
    expect(markup).not.toMatch(/<button[^>]*\sdisabled=""/)
  })

  it('formats each recent send time with the configured timezone at that record instant', () => {
    const winterAt = '2026-01-15T12:00:00.000Z'
    const summerAt = '2026-07-15T12:00:00.000Z'
    const markup = renderTable(
      [
        makeChannel({
          id: 1,
          name: '冬季',
          lastDelivery: { status: 'sent', at: winterAt, error: null },
        }),
        makeChannel({
          id: 2,
          name: '夏季',
          lastDelivery: { status: 'sent', at: summerAt, error: null },
        }),
      ],
      NEW_YORK_ZONE,
    )

    expect(markup).toContain('2026-01-15 07:00:00')
    expect(markup).toContain('2026-07-15 08:00:00')
    expect(markup).toContain(`dateTime="${winterAt}"`)
    expect(markup).toContain(`dateTime="${summerAt}"`)
  })

  it('shows a placeholder rather than a browser-local time while the system timezone is unavailable', () => {
    const at = '2026-12-26T01:02:03.000Z'
    const markup = renderTable(
      [
        makeChannel({
          id: 1,
          lastDelivery: { status: 'failed', at, error: 'timeout' },
        }),
      ],
      null,
    )

    expect(markup).not.toContain(`dateTime="${at}"`)
    expect(markup).not.toContain('2026-12-26')
    expect(markup).toContain('aria-label="发送时间暂不可用"')
    expect(markup).toContain('失败：发送超时，请稍后重试')
  })
})
