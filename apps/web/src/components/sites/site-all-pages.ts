import type { SiteListDto } from '@loom/contracts/sites'
import type { SiteListParams, SiteListRow } from '@/api'
import { fetchAllPages } from '@/components/shared/all-pages'

/** 卡片视图整表加载的单页大小，取服务端允许的最大值以减少请求轮数。 */
export const SITES_CARD_PAGE_SIZE = 100

/** 同时在途的补页请求上限，避免对后端形成无界并发。 */
export const SITES_CARD_CONCURRENCY = 3

/** 按分页参数取一页站点列表；signal 由调用方透传给底层 fetch 以支持取消。 */
export type SitePageFetcher = (params: SiteListParams, signal?: AbortSignal) => Promise<SiteListDto>

/** 卡片视图整表加载的结果：去重后的全部命中站点（列表行，带账号数量）与首页响应给出的总数。 */
export interface AllSitesResult {
  sites: SiteListRow[]
  total: number
}

/** 页码计算与补页机制由共享实现提供；站点模块只保留自己的页大小与并发策略。 */
export { remainingPages } from '@/components/shared/all-pages'

/**
 * 取齐当前筛选下的全部站点：先取第一页拿到 total，再以固定页大小并发补齐
 * 其余页；按 id 去重（总数在请求间变化时不会出现重复行）。任何一页失败都
 * 向上抛出，由调用方展示可重试错误而不是伪装成完整结果。
 *
 * `signal` 为 TanStack Query 的取消信号：每页请求原样透传（底层 fetch 随之中止），
 * 已中止后不再派发任何后续页，并以 AbortError 向上结束（由 Query 识别为取消，
 * 不进入用户可见的错误态）。
 */
export async function fetchAllSites(
  filters: Pick<SiteListParams, 'q' | 'category' | 'active'>,
  fetchPage: SitePageFetcher,
  concurrency: number = SITES_CARD_CONCURRENCY,
  signal?: AbortSignal,
): Promise<AllSitesResult> {
  const { rows, total } = await fetchAllPages(
    {
      concurrency,
      fetchPage: (page, pageSignal) =>
        fetchPage({ ...filters, page, pageSize: SITES_CARD_PAGE_SIZE }, pageSignal),
      pageRows: (dto) => dto.sites,
      rowKey: (row) => row.id,
    },
    signal,
  )
  return { sites: rows, total }
}
