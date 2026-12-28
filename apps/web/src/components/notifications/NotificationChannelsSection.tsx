import { Plus } from 'lucide-react'
import type { Ref } from 'react'
import {
  NOTIFICATION_CHANNEL_LIMIT,
  type NotificationChannelDto,
} from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { cn } from '@/lib/utils'
import { NotificationChannelCardList } from './NotificationChannelCardList'
import { NotificationChannelEmptyState } from './NotificationChannelEmptyState'
import { NotificationChannelListSkeleton } from './NotificationChannelListSkeleton'
import { NotificationChannelTable } from './NotificationChannelTable'
import { NotificationDisabledNote } from './NotificationDisabledNote'

export interface NotificationChannelsSectionProps {
  /** 全局通知总开关；加载完成前为 undefined，为 false 时在顶部提示渠道不会发送。 */
  enabled: boolean | undefined
  channels: readonly NotificationChannelDto[]
  /** 系统生效时区；未就绪或失败时为 null，用于按记录时刻的偏移显示最近发送时间。 */
  timeZone: EffectiveTimeZone | null
  loading: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
  togglingIds: ReadonlySet<number>
  testingIds: ReadonlySet<number>
  onToggle: (channel: NotificationChannelDto, enabled: boolean) => void
  onTest: (channel: NotificationChannelDto) => void
  onCreate: () => void
  onEdit: (channel: NotificationChannelDto) => void
  onDelete: (channel: NotificationChannelDto) => void
  /** 页面顶部的稳定回焦兜底：通常是新建按钮。 */
  createButtonRef?: Ref<HTMLButtonElement>
}

/**
 * 通知渠道区：顶部在总开关关闭时提示渠道不会发送；列表加载中显示骨架、
 * 失败显示统一的错误提示与重试；空列表引导新建；已达到渠道上限时新建不可用。
 */
export function NotificationChannelsSection({
  enabled,
  channels,
  timeZone,
  loading,
  failed,
  retrying,
  onRetry,
  togglingIds,
  testingIds,
  onToggle,
  onTest,
  onCreate,
  onEdit,
  onDelete,
  createButtonRef,
}: NotificationChannelsSectionProps) {
  const atLimit = channels.length >= NOTIFICATION_CHANNEL_LIMIT
  const createBlocked = loading || failed || atLimit
  const listProps = {
    channels,
    timeZone,
    togglingIds,
    testingIds,
    onToggle,
    onTest,
    onEdit,
    onDelete,
  }

  return (
    <section aria-labelledby="notification-channels-title" className="space-y-3">
      {enabled === false && <NotificationDisabledNote />}
      <Card className="rounded-xl">
        <CardHeader>
          <CardTitle id="notification-channels-title">通知渠道</CardTitle>
          <CardDescription>到期提醒和关键操作通知会发送到所有已启用的渠道。</CardDescription>
          <CardAction>
            <Button
              type="button"
              ref={createButtonRef}
              aria-disabled={createBlocked || undefined}
              className={cn(
                'h-10 touch-manipulation sm:h-8',
                createBlocked && 'cursor-not-allowed opacity-50',
              )}
              onClick={() => {
                if (createBlocked) return
                onCreate()
              }}
            >
              <Plus aria-hidden="true" />
              新建渠道
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          {!loading && !failed && atLimit && (
            <p className="text-xs text-muted-foreground">
              最多可创建 {NOTIFICATION_CHANNEL_LIMIT} 个渠道，已达上限。
            </p>
          )}
          {failed ? (
            <QueryErrorState
              title="通知渠道加载失败。"
              description="请检查网络后重试。"
              onRetry={onRetry}
              retrying={retrying}
            />
          ) : loading ? (
            <NotificationChannelListSkeleton />
          ) : channels.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-muted/20">
              <NotificationChannelEmptyState onCreate={onCreate} />
            </div>
          ) : (
            <div className="animate-in fade-in-0 duration-200">
              <div className="lg:hidden">
                <NotificationChannelCardList {...listProps} />
              </div>
              <div className="hidden lg:block">
                <NotificationChannelTable {...listProps} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}
