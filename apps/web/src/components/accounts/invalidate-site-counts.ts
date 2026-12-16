import type { QueryClient } from '@tanstack/react-query'
import { sitesQueryKey } from '@/api'

/**
 * 账号变更影响站点列表实时统计的账号数：新建带站点、编辑增删关联、删除带关联的
 * 账号，以及这些写操作返回 404（目标已被别处删除、其站点关联随之消失）时调用。
 * 用 `sites` 前缀一并标记表格分页与卡片整表（所有筛选组合）过期；
 * refetchType 'none' 只标记不取数——账号页没有需要立即更新的站点列表订阅
 * （打开中的账号表单候选除外，它不展示账号数），回到站点页时按过期立即重取，
 * 既不触发多余请求，也不给删除弹窗等待失效的关窗路径增加网络耗时。
 */
export function invalidateSiteCounts(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: sitesQueryKey, refetchType: 'none' })
}
