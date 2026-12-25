import { Skeleton } from '@/components/ui/skeleton'
import {
  CARD_SKELETON_BODY_CLASS,
  CARD_SKELETON_FOOTER_CLASS,
  CardSkeletonGrid,
} from '@/components/shared/CardSkeletonGrid'
import { cn } from '@/lib/utils'

export interface AccountCardListSkeletonProps {
  /** 占位卡片数量；默认 6。 */
  count?: number
}

/** 窄屏账号卡片列表加载骨架：镜像精简后的 3 行卡片结构与底部操作行。 */
export function AccountCardListSkeleton({ count = 6 }: AccountCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="account-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        {/* 第 1 行：名称/登录账号 + 启停开关 */}
        <div
          data-slot="account-card-head"
          className="flex min-w-0 items-start justify-between gap-2.5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Skeleton className="h-5 w-2/5" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          <Skeleton className="mt-0.5 h-[18.4px] w-8 shrink-0 rounded-full" />
        </div>

        {/* 第 2 行：绑定邮箱或密码库位置 */}
        <div data-slot="account-card-meta" className="mt-2.5 flex min-w-0 items-center gap-1.5">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-4 w-3/5" />
        </div>

        {/* 第 3 行：关联站点摘要 */}
        <div data-slot="account-card-sites" className="mt-1.5 flex min-w-0 items-center">
          <Skeleton className="h-4 w-2/5" />
        </div>
      </div>

      {/* 底部操作行：左复制、右编辑与更多 */}
      <div
        data-slot="account-card-actions"
        className={cn(CARD_SKELETON_FOOTER_CLASS, 'justify-between gap-1')}
      >
        <div className="flex size-10 items-center justify-center">
          <Skeleton className="size-4 rounded" />
        </div>
        <div className="flex h-10 items-center gap-3 px-2">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-4 w-8" />
        </div>
      </div>
    </CardSkeletonGrid>
  )
}
