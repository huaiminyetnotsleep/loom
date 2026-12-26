import type { NotificationLastDeliveryDto, NotificationStatus } from '@loom/contracts/notifications'
import { formatOperationLogLocalTime } from '@/components/operation-logs/operation-log-time'
import { describeNotificationCode } from './notification-errors'
import { NOTIFICATION_STATUS_LABELS } from './notification-labels'

/** 格式化为指定时区（缺省为本地时区）的 `YYYY-MM-DD HH:mm:ss`；非法时间返回 null。 */
export function formatNotificationTime(iso: string, timeZone?: string): string | null {
  if (Number.isNaN(new Date(iso).getTime())) return null
  return formatOperationLogLocalTime(iso, timeZone)
}

export interface NotificationLastDeliveryView {
  /** 'none' 表示还没有任何发送记录。 */
  status: NotificationStatus | 'none'
  /** 最近一条记录最后一次状态变化的时间（本地时间）；没有记录或时间无效为 null。 */
  timeText: string | null
  /** 对应 `<time dateTime>` 的原始 ISO 值；没有或无效为 null。 */
  dateTime: string | null
  /** 失败原因、等待/过期等补充说明；成功与没有记录为 null。 */
  detail: string | null
}

/**
 * 把最近一次发送整理成列表展示所需的信息：成功只给时间；失败给时间和中文原因；
 * 没有记录表示「还没发送过」；其它状态给时间与状态说明。
 */
export function describeLastDelivery(
  delivery: NotificationLastDeliveryDto | null,
  timeZone?: string,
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
