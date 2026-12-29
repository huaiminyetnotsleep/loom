import { Skeleton } from '@/components/ui/skeleton'

/** 详情加载中的字段行骨架：与详情字段行同样的布局与分隔线。 */
export function TaskLogDetailSkeleton() {
  return (
    <div role="status" aria-busy="true" className="divide-y divide-border/50">
      <p className="sr-only">加载中…</p>
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex items-start justify-between gap-4 py-2.5">
          <Skeleton className="h-4 w-14 shrink-0" />
          <Skeleton className={index % 3 === 1 ? 'h-8 w-36 max-w-[55%]' : 'h-4 w-28 max-w-[55%]'} />
        </div>
      ))}
    </div>
  )
}
