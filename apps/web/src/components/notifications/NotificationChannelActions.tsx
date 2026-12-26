import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface NotificationChannelActionsProps {
  channel: NotificationChannelDto
  /** 该渠道的发送测试请求是否进行中。 */
  testing: boolean
  onTest: (channel: NotificationChannelDto) => void
  onEdit: (channel: NotificationChannelDto) => void
  onDelete: (channel: NotificationChannelDto) => void
  /** 表格用紧凑的 xs，卡片底部用默认尺寸方便触屏点按。 */
  size?: 'xs' | 'default'
}

/**
 * 渠道行内操作：发送测试、编辑、删除。发送测试进行中时用 aria-disabled 外观
 * 并拦截重复触发，等待结果期间按钮文字变为「测试中…」。
 */
export function NotificationChannelActions({
  channel,
  testing,
  onTest,
  onEdit,
  onDelete,
  size = 'xs',
}: NotificationChannelActionsProps) {
  const actionClass = cn(
    'text-muted-foreground',
    size === 'default' && 'min-h-10 touch-manipulation',
  )
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      <Button
        type="button"
        variant="ghost"
        size={size}
        aria-disabled={testing || undefined}
        aria-label={`发送测试 ${channel.name}`}
        className={cn(actionClass, testing && 'opacity-50')}
        onClick={() => {
          if (testing) return
          onTest(channel)
        }}
      >
        {testing ? '测试中…' : '发送测试'}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size={size}
        aria-label={`编辑 ${channel.name}`}
        className={actionClass}
        onClick={() => onEdit(channel)}
      >
        编辑
      </Button>
      <Button
        type="button"
        variant="ghost"
        size={size}
        aria-label={`删除 ${channel.name}`}
        className={cn(
          actionClass,
          'hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20',
        )}
        onClick={() => onDelete(channel)}
      >
        删除
      </Button>
    </div>
  )
}
