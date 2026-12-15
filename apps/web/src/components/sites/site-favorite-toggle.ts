import type { QueryClient } from '@tanstack/react-query'
import { addSiteFavorite, removeSiteFavorite, siteFavoritesQueryKey } from '@/api'

/**
 * 切换常用站点并把缓存同步到最新服务端状态。
 *
 * 写接口虽返回完整 id 列表，但不把它写入缓存：并发两次切换时，先完成的写返回的
 * 列表不含后一次写入，网络乱序会让过期的列表后写回、覆盖正确状态。这里改为精确
 * 失效常用站点查询并等待重新拉取，让缓存以失效后 GET 的最新结果为准；失效默认
 * 取消在途的旧 GET（窗口聚焦触发的重取、并发切换的前一次刷新等），旧响应不会再
 * 写回缓存，被取消方等待的是取代它的那次刷新。
 *
 * 刷新失败不会让本函数失败（refetchQueries 默认不上抛单个查询的重取错误）：
 * 只有写请求本身的失败按写失败处理，避免把「写成功但刷新失败」误报成操作失败而
 * 诱导重复写入。刷新失败时缓存保留旧值、常用站点查询进入错误态，由页面错误行
 * 提供只读的重新拉取。
 *
 * `refetchType: 'all'` 让失效不依赖查询是否有活跃订阅：页面级查询挂载时必然活跃，
 * 行为与默认一致；测试环境（无 DOM）下也能驱动同一条刷新路径。
 */
export async function toggleSiteFavorite(
  queryClient: QueryClient,
  siteId: number,
  favorite: boolean,
): Promise<void> {
  if (favorite) await addSiteFavorite(siteId)
  else await removeSiteFavorite(siteId)
  await queryClient.invalidateQueries({ queryKey: siteFavoritesQueryKey, refetchType: 'all' })
}
