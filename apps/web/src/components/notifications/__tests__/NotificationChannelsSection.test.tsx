import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { NOTIFICATION_CHANNEL_LIMIT } from '@loom/contracts/notifications'
import { NotificationChannelsSection } from '../NotificationChannelsSection'
import { SHANGHAI_ZONE, makeChannel } from './fixtures'

const noop = vi.fn()

const baseProps = {
  enabled: true,
  channels: [] as ReturnType<typeof makeChannel>[],
  timeZone: SHANGHAI_ZONE as Parameters<typeof NotificationChannelsSection>[0]['timeZone'],
  loading: false,
  failed: false,
  retrying: false,
  onRetry: noop,
  togglingIds: new Set<number>(),
  testingIds: new Set<number>(),
  onToggle: noop,
  onTest: noop,
  onCreate: noop,
  onEdit: noop,
  onDelete: noop,
}

const renderSection = (props: Partial<typeof baseProps> = {}) =>
  renderToStaticMarkup(<NotificationChannelsSection {...baseProps} {...props} />)

/** 取出带指定文字的按钮开标签，便于检查该按钮的属性。 */
function buttonTag(markup: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = markup.match(
    new RegExp(`<button[^>]*>(?:(?!</button>).)*${escaped}(?:(?!</button>).)*</button>`),
  )
  return match?.[0] ?? ''
}

describe('NotificationChannelsSection', () => {
  it('shows the loading skeleton and disables create while loading', () => {
    const markup = renderSection({ loading: true })

    expect(markup).toContain('通知渠道')
    expect(markup).toContain('加载中…')
    expect(markup).toContain('data-slot="notification-channel-card-skeleton"')
    expect(buttonTag(markup, '新建渠道')).toContain('aria-disabled="true"')
    expect(markup).not.toContain('还没有通知渠道')
  })

  it('shows the unified error state with retry when loading fails', () => {
    const markup = renderSection({ failed: true, retrying: true })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('通知渠道加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('aria-busy="true"')
    expect(buttonTag(markup, '新建渠道')).toContain('aria-disabled="true"')
  })

  it('shows the empty state with a create action when there are no channels', () => {
    const markup = renderSection()

    expect(markup).toContain('还没有通知渠道')
    expect(markup).toContain('新建一个渠道，到期提醒和关键操作通知会发送到这里。')
    expect(markup.match(/新建渠道/g)).toHaveLength(2)
    expect(buttonTag(markup, '新建渠道')).not.toContain('aria-disabled')
    expect(markup).not.toContain('还没启用')
  })

  it('renders both responsive views with channels and keeps create available below the limit', () => {
    const markup = renderSection({
      channels: [makeChannel({ id: 1, name: '通用通知', hint: '****1234' })],
    })

    expect(markup).toContain('lg:hidden')
    expect(markup).toContain('hidden lg:block')
    expect(markup).toContain('data-notification-channel-row="1"')
    expect(markup).toContain('data-notification-channel-card="1"')
    expect(markup).toContain('通用通知')
    expect(markup).toContain('****1234')
    expect(markup).not.toContain('还没有通知渠道')
    expect(buttonTag(markup, '新建渠道')).not.toContain('aria-disabled')
    expect(markup).not.toContain('已达上限')
  })

  it('makes create unavailable and explains the limit at the maximum channel count', () => {
    const channels = Array.from({ length: NOTIFICATION_CHANNEL_LIMIT }, (_, index) =>
      makeChannel({ id: index + 1, name: `渠道 ${index + 1}` }),
    )
    const markup = renderSection({ channels })

    expect(markup).toContain('最多可创建 20 个渠道，已达上限。')
    expect(buttonTag(markup, '新建渠道')).toContain('aria-disabled="true"')
    expect(markup).not.toContain('还没有通知渠道')
  })

  it('shows the disabled note only when the global setting is off', () => {
    expect(renderSection({ enabled: false })).toContain(
      '通知还没启用，渠道不会发送。可在上方「提醒设置」中打开「启用通知」。',
    )
    expect(renderSection({ enabled: true })).not.toContain('通知还没启用，渠道不会发送')
    expect(renderSection({ enabled: undefined })).not.toContain('通知还没启用，渠道不会发送')
  })

  it('passes the system timezone through to both responsive channel views', () => {
    const sentAt = '2026-12-26T01:02:03.000Z'
    const markup = renderSection({
      channels: [makeChannel({ lastDelivery: { status: 'sent', at: sentAt, error: null } })],
    })

    expect(markup).toContain('2026-12-26 09:02:03')
    expect(markup).not.toContain('2026-12-25 17:02:03')
  })
})
