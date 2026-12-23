import { CircleAlert, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export type QueryErrorStateVariant = 'block' | 'compact'

export interface QueryErrorStateProps {
  /** 展示样式：整块占住列表位置，紧凑条贴在表单或筛选区。 */
  variant?: QueryErrorStateVariant
  /** 出错的简短标题，如「站点列表加载失败。」。 */
  title: string
  /** 可选的简短说明，不传异常原文或敏感信息。 */
  description?: string
  onRetry: () => void
  /** 重试进行中：拦截重复点击并保留焦点，不使用原生 disabled。 */
  retrying?: boolean
  className?: string
}

function RetryButton({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-disabled={retrying || undefined}
      aria-busy={retrying || undefined}
      className={cn('shrink-0', retrying && 'cursor-not-allowed opacity-50')}
      onClick={() => {
        if (retrying) return
        onRetry()
      }}
    >
      {retrying && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
      重试
    </Button>
  )
}

/** 数据加载失败的共享提示：只负责展示与重试，不读取或显示原始异常。 */
export function QueryErrorState({
  variant = 'block',
  title,
  description,
  onRetry,
  retrying = false,
  className,
}: QueryErrorStateProps) {
  if (variant === 'compact') {
    return (
      <div
        role="alert"
        className={cn(
          'flex w-full items-center justify-between gap-3 rounded-lg border border-destructive/15 bg-destructive/5 px-3 py-2 dark:border-destructive/20 dark:bg-destructive/10',
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0 text-destructive/80"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs leading-5 font-medium break-words text-foreground">{title}</p>
            {description && (
              <p className="text-xs leading-5 break-words text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        <RetryButton onRetry={onRetry} retrying={retrying} />
      </div>
    )
  }

  return (
    <div
      role="alert"
      className={cn(
        'flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center',
        className,
      )}
    >
      <CircleAlert aria-hidden="true" className="size-8 text-muted-foreground/50" />
      <p className="mt-3 max-w-md text-sm font-medium break-words text-foreground">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-xs text-balance break-words text-muted-foreground">
          {description}
        </p>
      )}
      <div className="mt-3">
        <RetryButton onRetry={onRetry} retrying={retrying} />
      </div>
    </div>
  )
}
