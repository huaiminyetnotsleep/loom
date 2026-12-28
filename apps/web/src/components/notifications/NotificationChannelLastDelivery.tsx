import type { NotificationLastDeliveryDto } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { cn } from '@/lib/utils'
import { describeLastDelivery } from './notification-delivery'

export interface NotificationChannelLastDeliveryProps {
  delivery: NotificationLastDeliveryDto | null
  /** 系统生效时区；未就绪或失败时为 null，此时不猜测浏览器时区。 */
  timeZone: EffectiveTimeZone | null
}

/**
 * 最近一次发送：成功只显示时间；失败显示时间与中文原因；
 * 其它状态显示时间与状态说明；没有记录显示「还没发送过」。
 * 时间暂不可用时显示占位符，不退回浏览器时区。
 */
export function NotificationChannelLastDelivery({
  delivery,
  timeZone,
}: NotificationChannelLastDeliveryProps) {
  const view = describeLastDelivery(delivery, timeZone)

  if (view.status === 'none') {
    return <span className="text-xs text-muted-foreground">还没发送过</span>
  }

  return (
    <div className="min-w-0 space-y-0.5">
      {view.timeText && view.dateTime ? (
        <time
          dateTime={view.dateTime}
          className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {view.timeText}
        </time>
      ) : (
        <span
          aria-label="发送时间暂不可用"
          className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          —
        </span>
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
