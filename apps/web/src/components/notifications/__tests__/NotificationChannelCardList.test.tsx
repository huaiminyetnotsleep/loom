import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { formatNotificationTime } from '../notification-delivery'
import { NotificationChannelCardList } from '../NotificationChannelCardList'
import { makeChannel } from './fixtures'

const noop = vi.fn()

describe('NotificationChannelCardList', () => {
  it('renders a card per channel with type, name, hint, delivery, switch and actions', () => {
    const sentAt = '2026-12-26T01:02:03.000Z'
    const markup = renderToStaticMarkup(
      <NotificationChannelCardList
        channels={[
          makeChannel({
            id: 5,
            type: 'telegram',
            name: '工作通知',
            hint: '****abcd',
            enabled: false,
            lastDelivery: { status: 'sent', at: sentAt, error: null },
          }),
          makeChannel({
            id: 6,
            type: 'dingtalk',
            name: '钉钉群',
            hint: '****0000',
            lastDelivery: { status: 'failed', at: sentAt, error: 'rejected' },
          }),
        ]}
        togglingIds={new Set([5])}
        testingIds={new Set([6])}
        onToggle={noop}
        onTest={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )

    expect(markup.match(/data-notification-channel-card=/g)).toHaveLength(2)
    expect(markup).toContain('Telegram')
    expect(markup).toContain('钉钉')
    expect(markup).toContain('工作通知')
    expect(markup).toContain('****abcd')
    expect(markup).toContain('凭据')
    expect(markup).toContain('最近发送')
    expect(markup).toContain(formatNotificationTime(sentAt))
    expect(markup).toContain('失败：对方拒绝了请求，请检查凭据或地址是否有效')
    expect(markup).toContain('aria-label="启用 工作通知"')
    expect(markup).toContain('aria-label="发送测试 工作通知"')
    expect(markup).toContain('aria-label="编辑 钉钉群"')
    expect(markup).toContain('aria-label="删除 钉钉群"')
    expect(markup).toContain('>测试中…</button>')
    expect(markup).not.toMatch(/<button[^>]*\sdisabled=""/)
    // 卡片底部操作按钮的触控高度至少 40px。
    const actionButtons =
      markup.match(/<button[^>]*aria-label="(?:发送测试|编辑|删除) [^"]+"[^>]*>/g) ?? []
    expect(actionButtons).toHaveLength(6)
    for (const button of actionButtons) {
      expect(button).toContain('min-h-10')
      expect(button).toContain('touch-manipulation')
    }
  })

  it('shows the never-sent note when there is no delivery record', () => {
    const markup = renderToStaticMarkup(
      <NotificationChannelCardList
        channels={[makeChannel({ lastDelivery: null })]}
        togglingIds={new Set()}
        testingIds={new Set()}
        onToggle={noop}
        onTest={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )

    expect(markup).toContain('还没发送过')
    expect(markup).toContain('Webhook')
  })
})
