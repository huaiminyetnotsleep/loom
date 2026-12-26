import { Badge } from '@/components/ui/badge'
import type { OperationLogResult } from '@loom/contracts/operation-logs'
import { OPERATION_LOG_RESULT_LABELS } from './operation-log-labels'
import { cn } from '@/lib/utils'

const RESULT_BADGE_CLASS: Record<OperationLogResult, string> = {
  success: 'bg-status-ok-soft text-status-ok',
  failure: 'bg-status-danger-soft text-status-danger',
  partial: 'bg-status-warn-soft text-status-warn',
}

export interface OperationLogResultBadgeProps {
  result: OperationLogResult
  className?: string
}

/** 结果徽标：成功（绿）、失败（红）、部分完成（黄），中文标签与结果筛选保持一致。 */
export function OperationLogResultBadge({ result, className }: OperationLogResultBadgeProps) {
  return (
    <Badge
      variant="secondary"
      className={cn('shrink-0 border-transparent', RESULT_BADGE_CLASS[result], className)}
    >
      {OPERATION_LOG_RESULT_LABELS[result]}
    </Badge>
  )
}
