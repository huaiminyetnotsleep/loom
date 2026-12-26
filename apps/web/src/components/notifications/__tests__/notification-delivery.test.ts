import { describe, expect, it } from 'vitest'
import type { NotificationLastDeliveryDto } from '@loom/contracts/notifications'
import { describeLastDelivery, formatNotificationTime } from '../notification-delivery'

const at = '2026-12-27T01:02:03.000Z'

function makeDelivery(
  overrides: Partial<NotificationLastDeliveryDto> = {},
): NotificationLastDeliveryDto {
  return { status: 'sent', at, error: null, ...overrides }
}

describe('formatNotificationTime', () => {
  it('formats an instant in the given timezone as YYYY-MM-DD HH:mm:ss', () => {
    expect(formatNotificationTime(at, 'Asia/Shanghai')).toBe('2026-12-27 09:02:03')
    expect(formatNotificationTime(at, 'UTC')).toBe('2026-12-27 01:02:03')
    expect(formatNotificationTime(at, 'America/New_York')).toBe('2026-12-26 20:02:03')
  })

  it('returns null for an invalid timestamp', () => {
    expect(formatNotificationTime('not-a-date', 'UTC')).toBeNull()
  })
})

describe('describeLastDelivery', () => {
  it('describes a missing delivery as never sent', () => {
    expect(describeLastDelivery(null)).toEqual({
      status: 'none',
      timeText: null,
      dateTime: null,
      detail: null,
    })
  })

  it('shows only the time for a successful delivery', () => {
    expect(describeLastDelivery(makeDelivery(), 'UTC')).toEqual({
      status: 'sent',
      timeText: '2026-12-27 01:02:03',
      dateTime: at,
      detail: null,
    })
  })

  it('shows the time and a Chinese reason for a failed delivery', () => {
    const view = describeLastDelivery(makeDelivery({ status: 'failed', error: 'rejected' }), 'UTC')

    expect(view.status).toBe('failed')
    expect(view.timeText).toBe('2026-12-27 01:02:03')
    expect(view.dateTime).toBe(at)
    expect(view.detail).toBe('失败：对方拒绝了请求，请检查凭据或地址是否有效')
  })

  it('falls back to an unknown reason when a failure has no error code', () => {
    const view = describeLastDelivery(makeDelivery({ status: 'failed', error: null }), 'UTC')

    expect(view.detail).toBe('失败：原因未知')
  })

  it.each([
    ['pending', '等待发送'],
    ['sending', '发送中'],
    ['expired', '已过期，未发送'],
    ['cancelled', '已取消'],
  ] as const)('shows the time and status label for %s', (status, label) => {
    const view = describeLastDelivery(makeDelivery({ status }), 'UTC')

    expect(view.status).toBe(status)
    expect(view.timeText).toBe('2026-12-27 01:02:03')
    expect(view.detail).toBe(label)
  })

  it('returns null time fields when the timestamp cannot be parsed', () => {
    const view = describeLastDelivery(makeDelivery({ at: 'bad-time' }), 'UTC')

    expect(view.timeText).toBeNull()
    expect(view.dateTime).toBeNull()
  })
})
