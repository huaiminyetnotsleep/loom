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

/**
 * 窄屏账号卡片列表加载骨架：每张占位卡片按真实账号卡片从上到下的区块
 * （标题与启停开关、绑定邮箱、站点、标签、密码库位置、备注预览、底部操作）
 * 排布，区块间距与各行高度对齐真实内容。
 */
export function AccountCardListSkeleton({ count = 6 }: AccountCardListSkeletonProps) {
  return (
    <CardSkeletonGrid cardSlot="account-card-skeleton" count={count}>
      <div className={CARD_SKELETON_BODY_CLASS}>
        {/* 标题区：名称（行高 20px）与登录账号行（含 size-8 复制按钮，行高 32px），右侧启停开关（18.4×32px）。 */}
        <div
          data-slot="account-card-head"
          className="flex min-w-0 items-start justify-between gap-2.5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Skeleton className="h-5 w-2/5" />
            <div className="flex min-w-0 items-center gap-0.5">
              <Skeleton className="h-4 w-1/2" />
              <div className="-mr-1.5 flex size-8 shrink-0 items-center justify-center">
                <Skeleton className="size-4 rounded" />
              </div>
            </div>
          </div>
          <Skeleton className="mt-0.5 h-[18.4px] w-8 shrink-0 rounded-full" />
        </div>

        {/* 绑定邮箱行（mt-2，含 size-8 复制按钮，行高 32px）。 */}
        <div data-slot="account-card-email" className="mt-2 flex min-w-0 items-center gap-0.5">
          <Skeleton className="h-4 w-12 shrink-0" />
          <Skeleton className="h-4 min-w-0 flex-1" />
          <div className="-mr-1.5 flex size-8 shrink-0 items-center justify-center">
            <Skeleton className="size-4 rounded" />
          </div>
        </div>

        {/* 站点行（mt-2，text-xs 行高 16px）。 */}
        <div data-slot="account-card-sites" className="mt-2 flex min-w-0 items-center gap-0.5">
          <Skeleton className="h-4 w-8 shrink-0" />
          <Skeleton className="h-4 w-1/2" />
        </div>

        {/* 标签行（mt-2）：真实标签 11px 文字继承 20px 行高，加 py-0.5 共 24px。 */}
        <div data-slot="account-card-tags" className="mt-2 flex min-w-0 flex-wrap gap-1">
          <Skeleton className="h-6 w-12 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>

        {/* 密码库位置（mt-2）：标题行（行高 16px）+ 位置内容（mt-0.5，text-xs 行高 16px）。 */}
        <div data-slot="account-card-password" className="mt-2 min-w-0">
          <div className="flex items-center gap-1">
            <Skeleton className="size-3.5 shrink-0 rounded" />
            <Skeleton className="h-4 w-16" />
          </div>
          <Skeleton className="mt-0.5 h-4 w-2/3" />
        </div>

        {/* 备注预览（mt-2，真实为两行 text-sm 行高 20px，含上下 py-1）。 */}
        <div data-slot="account-card-notes" className="-mx-1.5 mt-2 px-1.5 py-1">
          <div className="flex h-5 items-center">
            <Skeleton className="h-4 w-full" />
          </div>
          <div className="flex h-5 items-center">
            <Skeleton className="h-4 w-3/5" />
          </div>
        </div>
      </div>

      {/* 底部操作行：右对齐的编辑与更多按钮（min-h-10，40px）+ py-1，总高 49px。 */}
      <div
        data-slot="account-card-actions"
        className={cn(CARD_SKELETON_FOOTER_CLASS, 'justify-end gap-1')}
      >
        <div className="flex h-10 items-center gap-3 px-2">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-4 w-8" />
        </div>
      </div>
    </CardSkeletonGrid>
  )
}
