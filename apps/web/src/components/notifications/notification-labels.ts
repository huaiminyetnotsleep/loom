import type { NotificationChannelType, NotificationStatus } from '@loom/contracts/notifications'

/** 渠道类型的中文显示名；与契约的 NOTIFICATION_CHANNEL_TYPES 一一对应。 */
export const NOTIFICATION_CHANNEL_TYPE_LABELS: Record<NotificationChannelType, string> = {
  webhook: 'Webhook',
  telegram: 'Telegram',
  discord: 'Discord',
  feishu: '飞书',
  dingtalk: '钉钉',
}

/** 通知记录状态的中文显示名。 */
export const NOTIFICATION_STATUS_LABELS: Record<NotificationStatus, string> = {
  pending: '等待发送',
  sending: '发送中',
  sent: '发送成功',
  failed: '发送失败',
  expired: '已过期，未发送',
  cancelled: '已取消',
}
