import { Skeleton } from '@/components/ui/skeleton'
import { CARD_SKELETON_BODY_CLASS, CardSkeletonGrid } from '@/components/shared/CardSkeletonGrid'

export interface TaskLogCardListSkeletonProps {
  /** 占位卡片数量；默认 6。 */
  count?: number
}

/**
 * 窄屏任务日志卡片骨架：按真实卡片顺序镜像六个字段
 * （时间与结果、任务名称、触发方式与耗时两行、摘要两行）。
 */
export function TaskLogCardListSkeleton({ count = 6 }: TaskLogCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="task-log-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        <div
          data-slot="task-log-card-head"
          className="flex min-w-0 items-start justify-between gap-2"
        >
          <Skeleton className="h-4 w-32 max-w-full" />
          <Skeleton className="h-5 w-16 shrink-0 rounded-4xl" />
        </div>

        <div data-slot="task-log-card-name" className="mt-1.5 flex min-w-0">
          <Skeleton className="h-5 w-24 max-w-full" />
        </div>

        <div data-slot="task-log-card-meta" className="mt-2 flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-12 shrink-0" />
            <Skeleton className="h-3.5 w-16 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-8 shrink-0" />
            <Skeleton className="h-3.5 w-14 max-w-full" />
          </div>
        </div>

        <div data-slot="task-log-card-summary" className="mt-2 flex min-w-0 flex-col gap-1">
          <Skeleton className="h-4 w-full max-w-full" />
          <Skeleton className="h-4 w-4/5 max-w-full" />
        </div>
      </div>
    </CardSkeletonGrid>
  )
}
