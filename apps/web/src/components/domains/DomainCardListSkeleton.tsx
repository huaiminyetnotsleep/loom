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
 * 窄屏域名卡片列表加载骨架：每张占位卡片按真实域名卡片从上到下的区块
 * （标题与状态、标签、生命周期、费用、注册商与 DNS 关联、备注、底部操作）排布，
 * 区块间距与各行高度对齐真实内容。
 */
export function DomainCardListSkeleton({ count = 6 }: DomainCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="domain-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        {/* 标题行：域名（15px 行高约 20px）与状态徽章（h-5）。 */}
        <div
          data-slot="domain-card-head"
          className="flex min-w-0 items-start justify-between gap-2.5"
        >
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="mt-0.5 h-5 w-14 shrink-0 rounded-full" />
        </div>

        {/* 标签行（mt-2）：真实标签一行 19.7px，占位条按 20px 排。 */}
        <div data-slot="domain-card-tags" className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          <Skeleton className="h-5 w-12 rounded-full" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>

        {/* 生命周期块（mt-3）：倒计时一行 16 + 标签 15.7 + 日期 18.56，加边框与内边距共 89.27px。 */}
        <div data-slot="domain-card-lifecycle" className="mt-3 rounded-xl bg-muted/45 px-3 py-2.5">
          <Skeleton className="h-4 w-28" />
          <div className="mt-2 grid grid-cols-2 gap-3 border-t border-border/50 pt-2">
            <div className="min-w-0">
              <Skeleton className="h-[15.7px] w-12" />
              <Skeleton className="mt-0.5 h-[18.56px] w-24" />
            </div>
            <div className="min-w-0">
              <Skeleton className="h-[15.7px] w-12" />
              <Skeleton className="mt-0.5 h-[18.56px] w-24" />
            </div>
          </div>
        </div>

        {/* 费用行（mt-2，一行）。 */}
        <div data-slot="domain-card-fee" className="mt-2 flex min-w-0 items-center">
          <Skeleton className="h-4 w-32" />
        </div>

        {/* 关联区：真实卡片注册商、DNS 各一条独立行（各 mt-2、text-xs 行高 16px）。 */}
        <div data-slot="domain-card-link" className="mt-2 min-w-0">
          <div className="flex min-w-0 items-center">
            <Skeleton className="h-4 w-1/2" />
          </div>
          <div className="mt-2 flex min-w-0 items-center">
            <Skeleton className="h-4 w-2/5" />
          </div>
        </div>

        {/* 备注块（mt-2.5）：按真实卡片一行的文本行高 19.5px，加边框与内边距共 37.5px。 */}
        <div
          data-slot="domain-card-notes"
          className="mt-2.5 rounded-xl border border-border/50 bg-muted/25 px-3 py-2"
        >
          <div className="flex h-[19.5px] items-center">
            <Skeleton className="h-4 w-full" />
          </div>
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
