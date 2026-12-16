import { Skeleton } from '@/components/ui/skeleton'

/**
 * 分页栏位置的加载占位：纯装饰，不进入可访问树。
 * 结构与 shared/Pagination 对应——左侧摘要占位，右侧「每页条数（lg 起）+ 两个翻页按钮」。
 */
export function PaginationSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="mt-4 flex h-9 shrink-0 items-center justify-between gap-2 sm:h-7 sm:gap-3"
    >
      <Skeleton className="h-4 w-44" />
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* 真实分页的每页条数下拉只在 lg 及以上显示，占位保持一致。 */}
        <Skeleton className="hidden h-7 w-36 lg:block" />
        <Skeleton className="size-9 rounded-lg sm:h-7 sm:w-16" />
        <Skeleton className="size-9 rounded-lg sm:h-7 sm:w-16" />
      </div>
    </div>
  )
}
