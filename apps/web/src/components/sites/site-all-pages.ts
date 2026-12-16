import type { SiteListDto } from '@loom/contracts/sites'
import type { SiteListParams, SiteListRow } from '@/api'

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

/** 以首页响应的 total/pageSize 为准，列出还需要请求的页码。 */
export function remainingPages(total: number, pageSize: number, fetchedPages: number): number[] {
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const pages: number[] = []
  for (let page = fetchedPages + 1; page <= lastPage; page += 1) pages.push(page)
  return pages
}

/**
 * 限制并发地按顺序收集每个条目的结果：结果数组保持输入顺序，
 * 任一请求失败后不再派发新请求，在途请求照常完成（异常就地消化），
 * 最终把第一个错误抛给调用方，避免吞错或未处理的 Promise 拒绝。
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let firstError: unknown

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      try {
        results[index] = await worker(items[index])
      } catch (error) {
        if (firstError === undefined) firstError = error
        // 观察到失败后不再派发新请求；错误被捕获前的极短窗口内可能已发出少量
        // 下一批请求，但并发始终有界，在途请求各自完成（异常就地消化）。
        next = items.length
      }
    }
  })

  // 每个协程的拒绝都已在上方就地捕获，这里的 catch 只是兜底守住 Promise.all。
  await Promise.all(runners.map((runner) => runner.catch(() => {})))
  if (firstError !== undefined) throw firstError
  return results
}

/**
 * 取齐当前筛选下的全部站点：先取第一页拿到 total，再以固定页大小并发补齐
 * 其余页；按 id 去重（总数在请求间变化时不会出现重复行），空页只贡献 0 行，
 * 页码列表以首页 total 为上界，不会形成无限请求。任何一页失败都向上抛出，
 * 由调用方展示可重试错误而不是伪装成完整结果。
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
  // 进入时已中止（查询在排队期间被取消）则直接抛出，不发出任何请求。
  signal?.throwIfAborted()
  const first = await fetchPage({ ...filters, page: 1, pageSize: SITES_CARD_PAGE_SIZE }, signal)

  const collected = new Map<number, SiteListRow>()
  const collect = (rows: readonly SiteListRow[]) => {
    for (const row of rows) collected.set(row.id, row)
  }
  collect(first.sites)

  const pages = remainingPages(first.total, first.pageSize, 1)
  const rest = await mapWithConcurrency(pages, concurrency, async (page) => {
    // 中止后停止调度后续页：中止信号就地转成异常，走与页失败相同的收尾路径。
    signal?.throwIfAborted()
    return fetchPage({ ...filters, page, pageSize: SITES_CARD_PAGE_SIZE }, signal)
  })
  for (const pageDto of rest) collect(pageDto.sites)

  return { sites: [...collected.values()], total: first.total }
}
