import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'

export interface NotificationChannelEnabledSwitchProps {
  channel: NotificationChannelDto
  /** 该渠道的启用切换请求是否进行中。 */
  toggling: boolean
  onToggle: (channel: NotificationChannelDto, enabled: boolean) => void
  className?: string
}

/**
 * 渠道启用开关：进行中不用 disabled（禁用会把焦点甩到 body），改用 aria-disabled
 * 加半透明外观，并在这里忽略同一渠道的重复切换。
 */
export function NotificationChannelEnabledSwitch({
  channel,
  toggling,
  onToggle,
  className,
}: NotificationChannelEnabledSwitchProps) {
  return (
    <Switch
      checked={channel.enabled}
      onCheckedChange={(checked) => {
        if (toggling) return
        onToggle(channel, checked)
      }}
      aria-disabled={toggling || undefined}
      className={cn(toggling && 'opacity-50', className)}
      aria-label={`启用 ${channel.name}`}
    />
  )
}
