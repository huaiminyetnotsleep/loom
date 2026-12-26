import type { NotificationChannelType } from '@loom/contracts/notifications'
import { Badge } from '@/components/ui/badge'
import { NOTIFICATION_CHANNEL_TYPE_LABELS } from './notification-labels'

export interface NotificationChannelBadgeProps {
  type: NotificationChannelType
}

/** 渠道类型徽标：Webhook / Telegram / Discord / 飞书 / 钉钉。 */
export function NotificationChannelBadge({ type }: NotificationChannelBadgeProps) {
  return (
    <Badge variant="secondary" className="shrink-0 border-transparent">
      {NOTIFICATION_CHANNEL_TYPE_LABELS[type]}
    </Badge>
  )
}
