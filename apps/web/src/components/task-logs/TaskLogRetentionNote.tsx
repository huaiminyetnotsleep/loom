import { Clock } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface TaskLogRetentionNoteProps {
  className?: string
}

/**
 * 任务日志页说明：明确保留 30 天、最多可查看最近 30 天、默认最近 7 天、
 * 按实际执行时间倒序，以及任务日志不是消息送达凭证。
 */
export function TaskLogRetentionNote({ className }: TaskLogRetentionNoteProps) {
  return (
    <div
      role="note"
      className={cn(
        'flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground',
        className,
      )}
    >
      <Clock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" />
      <p>
        任务日志自动保留 30 天，最多可查看最近 30 天的记录。列表默认显示最近 7
        天的记录，按实际执行时间倒序排列。任务日志仅记录调度与执行过程，不是消息送达凭证；已生成提醒不等于已送达。
      </p>
    </div>
  )
}
