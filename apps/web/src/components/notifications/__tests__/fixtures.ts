import type { NotificationChannelDto } from '@loom/contracts/notifications'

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
