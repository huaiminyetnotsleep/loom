import type { QueryClient } from '@tanstack/react-query'
import { accountsQueryKey } from '@/api'
import { allAccountsQueryKey } from './use-account-all'

/**
 * 快捷新建账号成功后、启动创建后的失效刷新前，精确取消未筛选账号整表可能在途的
 * 旧请求并等取消结算：旧请求即使已经拿到创建前快照也不会再写入缓存，也不会被
 * 无缓存的 `invalidateQueries` 当成在途请求而复用（无缓存时 React Query 会复用
 * 在途请求而不取消）。带参账号列表查询（其他缓存键）不受影响。
 */
export function cancelStaleUnfilteredAccountsRequest(queryClient: QueryClient): Promise<void> {
  return queryClient.cancelQueries({ queryKey: allAccountsQueryKey, exact: true })
}

/**
 * 快捷新建账号成功后的后台刷新：失效账号前缀（含表单候选的未筛选整表查询与
 * 各参数列表查询）。调用方不等待刷新完成；调用顺序保证新账号的本地候选与同步
 * 基线先记录，随后才启动这次创建后的刷新。
 */
export function refreshAccountsAfterQuickCreate(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: accountsQueryKey })
}
