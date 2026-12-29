import type { TaskLogFinalResult, TaskLogResult } from '@loom/contracts/task-logs'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { RESULT_LABELS } from './task-log-labels'

const RESULT_BADGE_CLASS: Record<TaskLogResult, string> = {
  running: 'bg-primary/10 text-primary',
  success: 'bg-status-ok-soft text-status-ok',
  no_work: 'bg-muted text-muted-foreground',
  skipped: 'bg-muted text-muted-foreground',
  partial: 'bg-status-warn-soft text-status-warn',
  failed: 'bg-status-danger-soft text-status-danger',
  unknown: 'border-dashed border-muted-foreground/40 bg-transparent text-muted-foreground',
}

export interface TaskLogResultBadgeProps {
  result: TaskLogResult | TaskLogFinalResult
  className?: string
}

/**
 * 任务执行结果徽标：成功（绿）、部分失败或未完成（黄）、失败（红）、
 * 无待办/已跳过（中性）、执行中（主色）、结果未知（虚线边框）；中文标签与筛选一致。
 */
export function TaskLogResultBadge({ result, className }: TaskLogResultBadgeProps) {
  return (
    <Badge
      variant="secondary"
      className={cn('border-transparent', RESULT_BADGE_CLASS[result], className)}
    >
      {RESULT_LABELS[result]}
    </Badge>
  )
}
