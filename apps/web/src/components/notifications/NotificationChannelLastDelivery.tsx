import type { NotificationLastDeliveryDto } from '@loom/contracts/notifications'
import { cn } from '@/lib/utils'
import { describeLastDelivery } from './notification-delivery'

export interface NotificationChannelLastDeliveryProps {
  delivery: NotificationLastDeliveryDto | null
}

/**
 * 最近一次发送：成功只显示时间；失败显示时间与中文原因；
 * 其它状态显示时间与状态说明；没有记录显示「还没发送过」。
 */
export function NotificationChannelLastDelivery({
  delivery,
}: NotificationChannelLastDeliveryProps) {
  const view = describeLastDelivery(delivery)

  if (view.status === 'none') {
    return <span className="text-xs text-muted-foreground">还没发送过</span>
  }

  return (
    <div className="min-w-0 space-y-0.5">
      {view.timeText && view.dateTime && (
        <time
          dateTime={view.dateTime}
          className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {view.timeText}
        </time>
      )}
      {view.detail && (
        <span
          className={cn(
            'block text-xs leading-snug wrap-anywhere',
            view.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {view.detail}
        </span>
      )}
    </div>
  )
}
