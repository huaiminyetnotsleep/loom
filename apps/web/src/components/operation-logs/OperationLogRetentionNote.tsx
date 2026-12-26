import { Clock } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface OperationLogRetentionNoteProps {
  className?: string
}

/** 操作日志页的保留说明：始终明确告诉用户记录自动保留 30 天与默认时间范围。 */
export function OperationLogRetentionNote({ className }: OperationLogRetentionNoteProps) {
  return (
    <div
      role="note"
      className={cn(
        'flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground',
        className,
      )}
    >
      <Clock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" />
      <p>操作记录自动保留 30 天。列表默认显示最近 7 天的记录，按操作时间倒序排列。</p>
    </div>
  )
}
