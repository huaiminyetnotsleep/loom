import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

export interface CardListSkeletonProps {
  /** 占位卡片数量；默认覆盖窄屏单列与 md 两列布局的一屏。 */
  count?: number
  /** 追加到网格容器的类名。 */
  className?: string
}

/** 窄屏卡片视图加载骨架：网格排布与真实卡片列表一致（md 起两列）。 */
export function CardListSkeleton({ count = 6, className }: CardListSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn('grid min-w-0 items-start gap-3 md:grid-cols-2', className)}
    >
      <p className="sr-only">加载中…</p>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          data-slot="card-skeleton"
          className="min-w-0 rounded-2xl border bg-card p-4"
        >
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="mt-2.5 h-3.5 w-24" />
          <Skeleton className="mt-3 h-3.5 w-3/4" />
          <Skeleton className="mt-3 h-12 w-full rounded-xl" />
        </div>
      ))}
    </div>
  )
}
