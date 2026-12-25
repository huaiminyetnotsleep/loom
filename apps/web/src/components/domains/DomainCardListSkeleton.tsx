import { Skeleton } from '@/components/ui/skeleton'
import {
  CARD_SKELETON_BODY_CLASS,
  CARD_SKELETON_FOOTER_CLASS,
  CardSkeletonGrid,
} from '@/components/shared/CardSkeletonGrid'
import { cn } from '@/lib/utils'

export interface DomainCardListSkeletonProps {
  /** 占位卡片数量；默认 6。 */
  count?: number
}

/**
 * 窄屏域名卡片列表加载骨架：镜像精简后的 3 行卡片结构
 * （标题与状态、到期日期与倒计时、费用与注册商）及底部操作行。
 */
export function DomainCardListSkeleton({ count = 6 }: DomainCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="domain-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        {/* 第 1 行：域名与状态徽章 */}
        <div
          data-slot="domain-card-head"
          className="flex min-w-0 items-start justify-between gap-2.5"
        >
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="mt-0.5 h-5 w-14 shrink-0 rounded-full" />
        </div>

        {/* 第 2 行：到期日期与倒计时 */}
        <div
          data-slot="domain-card-expiry"
          className="mt-2.5 flex min-w-0 items-center justify-between gap-2"
        >
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-16" />
        </div>

        {/* 第 3 行：费用 · 注册商 */}
        <div data-slot="domain-card-meta" className="mt-1.5 flex min-w-0 items-center gap-2">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-24" />
        </div>
      </div>

      {/* 底部操作行：真实按钮 min-h-10（40px）+ py-1，总高 49px。 */}
      <div
        data-slot="domain-card-actions"
        className={cn(CARD_SKELETON_FOOTER_CLASS, 'justify-between gap-2')}
      >
        <div className="flex h-10 min-w-0 items-center px-2">
          <Skeleton className="h-4 w-12" />
        </div>
        <div className="flex h-10 shrink-0 items-center gap-3 px-2">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-4 w-10" />
        </div>
      </div>
    </CardSkeletonGrid>
  )
}
