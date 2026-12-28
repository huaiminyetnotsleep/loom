import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Card } from '@/components/ui/card'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { NotificationChannelActions } from './NotificationChannelActions'
import { NotificationChannelBadge } from './NotificationChannelBadge'
import { NotificationChannelEnabledSwitch } from './NotificationChannelEnabledSwitch'
import { NotificationChannelLastDelivery } from './NotificationChannelLastDelivery'

export interface NotificationChannelCardListProps {
  channels: readonly NotificationChannelDto[]
  timeZone: EffectiveTimeZone | null
  togglingIds: ReadonlySet<number>
  testingIds: ReadonlySet<number>
  onToggle: (channel: NotificationChannelDto, enabled: boolean) => void
  onTest: (channel: NotificationChannelDto) => void
  onEdit: (channel: NotificationChannelDto) => void
  onDelete: (channel: NotificationChannelDto) => void
}

interface NotificationChannelCardProps extends Pick<
  NotificationChannelCardListProps,
  'timeZone' | 'onToggle' | 'onTest' | 'onEdit' | 'onDelete'
> {
  channel: NotificationChannelDto
  toggling: boolean
  testing: boolean
}

function NotificationChannelCard({
  channel,
  timeZone,
  toggling,
  testing,
  onToggle,
  onTest,
  onEdit,
  onDelete,
}: NotificationChannelCardProps) {
  return (
    <Card
      data-notification-channel-card={channel.id}
      className="min-w-0 gap-0 overflow-hidden rounded-2xl py-0 shadow-xs ring-border/75"
    >
      <div className="min-w-0 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <NotificationChannelBadge type={channel.type} />
            <span className="min-w-0 text-sm leading-snug font-medium wrap-anywhere text-foreground">
              {channel.name}
            </span>
          </div>
          <NotificationChannelEnabledSwitch
            channel={channel}
            toggling={toggling}
            onToggle={onToggle}
            className="mt-0.5 shrink-0"
          />
        </div>
        <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-xs">
          <dt className="text-muted-foreground">凭据</dt>
          <dd className="min-w-0 font-mono text-xs break-all text-muted-foreground">
            {channel.hint}
          </dd>
          <dt className="text-muted-foreground">最近发送</dt>
          <dd className="min-w-0">
            <NotificationChannelLastDelivery delivery={channel.lastDelivery} timeZone={timeZone} />
          </dd>
        </dl>
      </div>
      <div className="flex items-center border-t border-border/60 px-2 py-1">
        <NotificationChannelActions
          channel={channel}
          testing={testing}
          onTest={onTest}
          onEdit={onEdit}
          onDelete={onDelete}
          size="default"
        />
      </div>
    </Card>
  )
}

/** 通知渠道卡片列表（窄屏）：字段与桌面表格一致，操作放在卡片底部。 */
export function NotificationChannelCardList({
  channels,
  timeZone,
  togglingIds,
  testingIds,
  onToggle,
  onTest,
  onEdit,
  onDelete,
}: NotificationChannelCardListProps) {
  return (
    <ul className={CARD_LIST_GRID_CLASS}>
      {channels.map((channel) => (
        <li key={channel.id} className="min-w-0">
          <NotificationChannelCard
            channel={channel}
            timeZone={timeZone}
            toggling={togglingIds.has(channel.id)}
            testing={testingIds.has(channel.id)}
            onToggle={onToggle}
            onTest={onTest}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </li>
      ))}
    </ul>
  )
}
