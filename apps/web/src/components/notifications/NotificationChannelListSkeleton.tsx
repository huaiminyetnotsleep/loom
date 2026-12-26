import { Skeleton } from '@/components/ui/skeleton'
import {
  CARD_SKELETON_BODY_CLASS,
  CARD_SKELETON_FOOTER_CLASS,
  CardSkeletonGrid,
} from '@/components/shared/CardSkeletonGrid'
import { TableSkeleton } from '@/components/shared/TableSkeleton'
import { NOTIFICATION_CHANNEL_TABLE_COLUMNS } from './NotificationChannelTable'

/** 通知渠道列表加载骨架：窄屏卡片 + 宽屏表格，与真实列表的字段和列顺序一致。 */
export function NotificationChannelListSkeleton() {
  return (
    <>
      <div className="lg:hidden">
        <CardSkeletonGrid cardSlot="notification-channel-card-skeleton" count={4}>
          <div className={CARD_SKELETON_BODY_CLASS}>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Skeleton className="h-5 w-14 shrink-0 rounded-4xl" />
                <Skeleton className="h-5 w-32 max-w-full" />
              </div>
              <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />
            </div>
            <div className="mt-3 flex min-w-0 items-center gap-3">
              <Skeleton className="h-4 w-10 shrink-0" />
              <Skeleton className="h-4 w-24 max-w-full" />
            </div>
            <div className="mt-2 flex min-w-0 items-center gap-3">
              <Skeleton className="h-4 w-14 shrink-0" />
              <Skeleton className="h-4 w-36 max-w-full" />
            </div>
          </div>
          <div className={CARD_SKELETON_FOOTER_CLASS}>
            <div className="flex items-center gap-1">
              <Skeleton className="h-8 w-16 rounded-lg" />
              <Skeleton className="h-8 w-12 rounded-lg" />
              <Skeleton className="h-8 w-12 rounded-lg" />
            </div>
          </div>
        </CardSkeletonGrid>
      </div>
      <div className="hidden lg:block">
        <TableSkeleton columns={NOTIFICATION_CHANNEL_TABLE_COLUMNS} rows={4} />
      </div>
    </>
  )
}
