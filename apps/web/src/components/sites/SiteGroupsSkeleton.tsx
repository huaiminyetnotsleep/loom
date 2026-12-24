import { Skeleton } from '@/components/ui/skeleton'
import { SITE_CARD_GRID_CLASS } from './SiteCard'

/**
 * 站点卡片视图加载骨架：模拟分类分组的样子——每组一条分组标题占位
 * （标题与数量、带底边线）加一排与真实站点卡片同构的占位卡片；
 * 卡片视图没有分页栏，因此不包含分页占位。
 */
export function SiteGroupsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="min-w-0 space-y-8">
      <p className="sr-only">加载中…</p>
      {Array.from({ length: 2 }, (_, group) => (
        <section key={group} data-slot="site-group-skeleton" aria-hidden="true">
          {/* 分组标题占位：分隔线紧贴标题，与真实分组标题排布一致。 */}
          <div className="mb-4 flex items-baseline gap-2 border-b border-border/60 pb-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="ml-auto h-3 w-8" />
          </div>
          <ul className={SITE_CARD_GRID_CLASS}>
            {Array.from({ length: 4 }, (_, index) => (
              <li key={index} className="min-w-0">
                <div
                  data-slot="site-card-skeleton"
                  className="flex min-w-0 items-center gap-3.5 overflow-hidden rounded-xl bg-card px-4 py-4 shadow-xs ring-1 ring-border/60"
                >
                  <Skeleton className="size-10 shrink-0 rounded-xl" />
                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                    <Skeleton className="h-5 w-1/3" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
