import { Skeleton } from '@/components/ui/skeleton'
import { CARD_SKELETON_BODY_CLASS, CardSkeletonGrid } from '@/components/shared/CardSkeletonGrid'

export interface OperationLogCardListSkeletonProps {
  /** 占位卡片数量；默认 6。 */
  count?: number
}

/**
 * 窄屏操作日志卡片骨架：按真实卡片顺序镜像六个字段（时间与结果、操作类型、
 * 对象、设备两行、IP地址与复制按钮），不渲染卡片不存在的底部操作栏。
 */
export function OperationLogCardListSkeleton({ count = 6 }: OperationLogCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="operation-log-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        <div
          data-slot="operation-log-card-head"
          className="flex min-w-0 items-start justify-between gap-2"
        >
          <Skeleton className="h-4 w-32 max-w-full" />
          <Skeleton className="h-5 w-16 shrink-0 rounded-4xl" />
        </div>

        <div data-slot="operation-log-card-action" className="mt-1.5 flex min-w-0">
          <Skeleton className="h-5 w-24 max-w-full" />
        </div>

        <div data-slot="operation-log-card-object" className="mt-1.5 flex min-w-0 flex-col gap-0.5">
          <Skeleton className="h-5 w-3/5 max-w-56" />
          <Skeleton className="h-4 w-12 max-w-full" />
        </div>

        <div
          data-slot="operation-log-card-device"
          className="mt-2.5 flex min-w-0 items-center gap-2"
        >
          <Skeleton className="size-4 shrink-0 rounded" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <Skeleton className="h-4 w-32 max-w-full" />
            <Skeleton className="h-4 w-20 max-w-full" />
          </div>
        </div>

        <div data-slot="operation-log-card-ip" className="mt-2 flex min-w-0 items-center gap-2">
          <Skeleton className="h-4 w-10 shrink-0" />
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="size-6 shrink-0 rounded" />
        </div>
      </div>
    </CardSkeletonGrid>
  )
}
