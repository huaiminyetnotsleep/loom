import type { QueryClient } from '@tanstack/react-query'
import { domainSitesQueryKey } from '@/api'

/**
 * 域名变更影响工具栏「全部站点」下拉的候选与数量：单条删除、批量删除成功与
 * 表单保存成功（不管这次保存带没带关联）之后，以及这些操作返回 404（目标已被
 * 别处删掉、其关联随之消失）时调用。域名页工具栏常驻订阅该缓存，默认
 * refetchType 让在订阅的查询立即重取，下拉的候选与计数跟着刷新。
 */
export function invalidateDomainSites(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: domainSitesQueryKey })
}
