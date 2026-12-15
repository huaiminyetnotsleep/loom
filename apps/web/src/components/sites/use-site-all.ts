import { useQuery } from '@tanstack/react-query'
import { listSites, sitesQueryKey } from '@/api'
import type { SiteListFilters } from './site-list-query'
import { SITES_CARD_CONCURRENCY, fetchAllSites } from './site-all-pages'

/**
 * 卡片视图整表缓存的保鲜期：期间在表格与卡片视图间来回切换不再重复请求；
 * 增删改会失效 `sites` 前缀，缓存随即变陈旧并在下次使用时刷新。
 */
export const SITES_CARD_STALE_TIME_MS = 30_000

/** 卡片视图整表查询的缓存键：挂在 `sites` 前缀之下，增删改后随前缀一起失效。 */
export const cardSitesQueryKey = (filters: SiteListFilters) =>
  [...sitesQueryKey, 'card-all', filters] as const

export interface UseSiteAllSitesOptions {
  /** 当前筛选（不含分页）；内容变化会切换缓存键并重新取数。 */
  filters: SiteListFilters
  /** 仅卡片视图需要整表数据；表格视图关闭该查询避免多余请求。 */
  enabled: boolean
}

/** 卡片视图的整表查询：按现有分页接口取齐全部命中站点，交由 React Query 缓存。 */
export function useSiteAllSites({ filters, enabled }: UseSiteAllSitesOptions) {
  return useQuery({
    queryKey: cardSitesQueryKey(filters),
    // 消费 React Query 的取消信号并透传到每一页请求：筛选变化使旧缓存键失去
    // 订阅后，在途的过期请求会被中止并停止补页（取消由 Query 识别，不报错）。
    queryFn: ({ signal }) =>
      fetchAllSites(
        filters,
        (params, fetchSignal) => listSites(params, { signal: fetchSignal }),
        SITES_CARD_CONCURRENCY,
        signal,
      ),
    enabled,
    staleTime: SITES_CARD_STALE_TIME_MS,
  })
}
