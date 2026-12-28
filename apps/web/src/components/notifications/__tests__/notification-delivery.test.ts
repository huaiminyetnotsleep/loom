import { describe, expect, it } from 'vitest'
import type { NotificationLastDeliveryDto } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  NEW_YORK_ZONE,
  SHANGHAI_ZONE,
  UTC_ZONE,
  fixedZone,
} from '@/components/notifications/__tests__/fixtures'
import { describeLastDelivery, formatNotificationTime } from '../notification-delivery'

const at = '2026-12-27T01:02:03.000Z'

const iana = (name: string): EffectiveTimeZone => ({ kind: 'iana', name })

function makeDelivery(
  overrides: Partial<NotificationLastDeliveryDto> = {},
): NotificationLastDeliveryDto {
  return { status: 'sent', at, error: null, ...overrides }
}

describe('formatNotificationTime', () => {
  it('formats an instant in the given effective timezone as YYYY-MM-DD HH:mm:ss', () => {
    expect(formatNotificationTime(at, SHANGHAI_ZONE)).toBe('2026-12-27 09:02:03')
    expect(formatNotificationTime(at, UTC_ZONE)).toBe('2026-12-27 01:02:03')
    expect(formatNotificationTime(at, NEW_YORK_ZONE)).toBe('2026-12-26 20:02:03')
    expect(formatNotificationTime(at, fixedZone(345))).toBe('2026-12-27 06:47:03')
    expect(formatNotificationTime(at, fixedZone(0))).toBe('2026-12-27 01:02:03')
  })

  it('uses the offset at the record instant across DST changes', () => {
    const newYork = iana('America/New_York')
    expect(formatNotificationTime('2026-03-08T06:59:59.000Z', newYork)).toBe('2026-03-08 01:59:59')
    expect(formatNotificationTime('2026-03-08T07:00:00.000Z', newYork)).toBe('2026-03-08 03:00:00')
    expect(formatNotificationTime('2026-11-01T05:30:00.000Z', newYork)).toBe('2026-11-01 01:30:00')
    expect(formatNotificationTime('2026-11-01T06:30:00.000Z', newYork)).toBe('2026-11-01 01:30:00')
    expect(formatNotificationTime('2026-01-15T12:00:00.000Z', newYork)).toBe('2026-01-15 07:00:00')
    expect(formatNotificationTime('2026-07-15T12:00:00.000Z', newYork)).toBe('2026-07-15 08:00:00')
  })

  it('returns null without a timezone instead of guessing the browser timezone', () => {
    expect(formatNotificationTime(at, null)).toBeNull()
  })

  it('returns null for an invalid timestamp or unrecognized IANA zone', () => {
    expect(formatNotificationTime('not-a-date', UTC_ZONE)).toBeNull()
    expect(formatNotificationTime(at, { kind: 'iana', name: 'Mars/Olympus' })).toBeNull()
  })
})

describe('describeLastDelivery', () => {
  it('describes a missing delivery as never sent regardless of timezone state', () => {
    expect(describeLastDelivery(null, null)).toEqual({
      status: 'none',
      timeText: null,
      dateTime: null,
      detail: null,
    })
  })

  it('shows only the system-timezone time for a successful delivery', () => {
    expect(describeLastDelivery(makeDelivery(), SHANGHAI_ZONE)).toEqual({
      status: 'sent',
      timeText: '2026-12-27 09:02:03',
      dateTime: at,
      detail: null,
    })
  })

  it('shows the time and a Chinese reason for a failed delivery', () => {
    const view = describeLastDelivery(
      makeDelivery({ status: 'failed', error: 'rejected' }),
      UTC_ZONE,
    )

    expect(view.status).toBe('failed')
    expect(view.timeText).toBe('2026-12-27 01:02:03')
    expect(view.dateTime).toBe(at)
    expect(view.detail).toBe('失败：对方拒绝了请求，请检查凭据或地址是否有效')
  })

  it('falls back to an unknown reason when a failure has no error code', () => {
    const view = describeLastDelivery(makeDelivery({ status: 'failed', error: null }), UTC_ZONE)

    expect(view.detail).toBe('失败：原因未知')
  })

  it.each([
    ['pending', '等待发送'],
    ['sending', '发送中'],
    ['expired', '已过期，未发送'],
    ['cancelled', '已取消'],
  ] as const)('shows the time and status label for %s', (status, label) => {
    const view = describeLastDelivery(makeDelivery({ status }), UTC_ZONE)

    expect(view.status).toBe(status)
    expect(view.timeText).toBe('2026-12-27 01:02:03')
    expect(view.detail).toBe(label)
  })

  it('omits time fields but keeps failure detail when the timezone is not ready', () => {
    const view = describeLastDelivery(makeDelivery({ status: 'failed', error: 'rejected' }), null)

    expect(view.status).toBe('failed')
    expect(view.timeText).toBeNull()
    expect(view.dateTime).toBeNull()
    expect(view.detail).toBe('失败：对方拒绝了请求，请检查凭据或地址是否有效')
  })

  it('returns null time fields when the timestamp cannot be parsed', () => {
    const view = describeLastDelivery(makeDelivery({ at: 'bad-time' }), UTC_ZONE)

    expect(view.timeText).toBeNull()
    expect(view.dateTime).toBeNull()
  })
})
