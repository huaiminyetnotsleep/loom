import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import type { SystemTimeZoneState } from '@/components/system-settings/use-system-settings'

export const SHANGHAI_ZONE: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
export const NEW_YORK_ZONE: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }
export const UTC_ZONE: EffectiveTimeZone = { kind: 'iana', name: 'UTC' }

export const fixedZone = (offsetMinutes: number): EffectiveTimeZone => ({
  kind: 'fixed-offset',
  offsetMinutes,
})

/** 测试用的通知渠道默认值；按需覆盖字段。 */
export function makeChannel(
  overrides: Partial<NotificationChannelDto> = {},
): NotificationChannelDto {
  return {
    id: 1,
    type: 'webhook',
    name: '通用通知',
    enabled: true,
    hint: '****1234',
    lastDelivery: null,
    createdAt: '2026-12-26T01:00:00.000Z',
    updatedAt: '2026-12-26T01:00:00.000Z',
    ...overrides,
  }
}

/** 测试用的系统时区状态默认值（已就绪的上海时区）；按需覆盖字段。 */
export function makeSystemTimeZoneState(
  overrides: Partial<SystemTimeZoneState> = {},
): SystemTimeZoneState {
  return {
    status: 'ready',
    timeZone: SHANGHAI_ZONE,
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    updatedAt: 1766800000000,
    retrying: false,
    showError: false,
    retry: () => undefined,
    ...overrides,
  }
}
