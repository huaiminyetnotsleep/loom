import type { NotificationLastDeliveryDto, NotificationStatus } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { formatZonedClock } from '@/components/system-settings/time-zone-clock'
import { describeNotificationCode } from './notification-errors'
import { NOTIFICATION_STATUS_LABELS } from './notification-labels'

/**
 * 按系统生效时区与该记录发生时刻的实际偏移格式化为 `YYYY-MM-DD HH:mm:ss`；
 * 时区未就绪、无效或时间非法时返回 null，不猜测宿主机或浏览器时区。
 */
export function formatNotificationTime(
  iso: string,
  timeZone: EffectiveTimeZone | null,
): string | null {
  if (timeZone === null) return null
  const instantMs = Date.parse(iso)
  if (!Number.isFinite(instantMs)) return null
  return formatZonedClock(instantMs, timeZone)?.fullText ?? null
}

export interface NotificationLastDeliveryView {
  /** 'none' 表示还没有任何发送记录。 */
  status: NotificationStatus | 'none'
  /** 最近一条记录最后一次状态变化的时间（系统时区）；没有记录、时区未就绪或时间无效为 null。 */
  timeText: string | null
  /** 对应 `<time dateTime>` 的原始 ISO 值；没有记录、时区未就绪或时间无效为 null。 */
  dateTime: string | null
  /** 失败原因、等待/过期等补充说明；成功与没有记录为 null。 */
  detail: string | null
}

/**
 * 把最近一次发送整理成列表展示所需的信息：成功只给时间；失败给时间和中文原因；
 * 没有记录表示「还没发送过」；其它状态给时间与状态说明。时间统一按系统生效时区显示，
 * 时区不可用时不回退浏览器时区，只保留状态/失败原因并让时间留空。
 */
export function describeLastDelivery(
  delivery: NotificationLastDeliveryDto | null,
  timeZone: EffectiveTimeZone | null,
): NotificationLastDeliveryView {
  if (delivery === null) {
    return { status: 'none', timeText: null, dateTime: null, detail: null }
  }
  const timeText = formatNotificationTime(delivery.at, timeZone)
  const dateTime = timeText === null ? null : delivery.at
  if (delivery.status === 'sent') {
    return { status: 'sent', timeText, dateTime, detail: null }
  }
  if (delivery.status === 'failed') {
    const reason = delivery.error ? describeNotificationCode(delivery.error) : '原因未知'
    return { status: 'failed', timeText, dateTime, detail: `失败：${reason}` }
  }
  return {
    status: delivery.status,
    timeText,
    dateTime,
    detail: NOTIFICATION_STATUS_LABELS[delivery.status],
  }
}
