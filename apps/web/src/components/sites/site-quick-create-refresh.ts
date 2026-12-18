import type { QueryClient } from '@tanstack/react-query'
import { siteCategoriesQueryKey, sitesQueryKey } from '@/api'
import { unfilteredCardSitesQueryKey } from './use-site-all'

/**
 * 快捷新建站点成功后、启动创建后的失效刷新前，精确取消未筛选整表站点可能在途的旧请求，
 * 并等它彻底结束：旧请求即使已经拿到创建前快照也不会再写入缓存，也不会被无缓存的
 * `invalidateQueries` 当成在途请求而复用；筛选查询（其他缓存键）不受影响。
 */
export function cancelStaleUnfilteredSitesRequest(queryClient: QueryClient): Promise<void> {
  return queryClient.cancelQueries({ queryKey: unfilteredCardSitesQueryKey, exact: true })
}

/**
 * 快捷新建站点成功后的后台刷新：失效站点前缀（含账号表单候选的未筛选整表查询）
 * 与站点分类缓存。调用方不等待刷新完成；调用顺序保证新站点的本地候选与同步基线
 * 先记录，随后才启动这次创建后的刷新。
 */
export function refreshSitesAfterQuickCreate(queryClient: QueryClient): Promise<unknown> {
  return Promise.allSettled([
    queryClient.invalidateQueries({ queryKey: sitesQueryKey }),
    queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey }),
  ])
}
