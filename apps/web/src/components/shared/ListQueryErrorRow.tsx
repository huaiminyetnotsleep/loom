import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface ListQueryErrorRowProps {
  /** 失败文案，如「标签列表加载失败。」。 */
  message: string
  onRetry: () => void
  /** 额外样式；不同工具栏对该行的排序类由此注入。 */
  className?: string
}

/** 列表页的候选数据加载失败行：占满工具栏一整行，给出文案与重试入口。 */
export function ListQueryErrorRow({ message, onRetry, className }: ListQueryErrorRowProps) {
  return (
    <span
      role="alert"
      className={cn('flex w-full items-center gap-2 text-xs text-destructive', className)}
    >
      {message}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0"
        onClick={() => void onRetry()}
      >
        重试
      </Button>
    </span>
  )
}
