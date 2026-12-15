import type { QueryClient } from '@tanstack/react-query'
import { reorderSiteFavorites, siteFavoritesQueryKey } from '@/api'

/** saveFavoriteOrder 的结果：区分「已保存并刷新」与「已保存但刷新失败」。 */
export type SaveFavoriteOrderResult =
  | { outcome: 'saved' }
  | /** PUT 成功但重取失败；查询保持错误态，页面按 savedOrder 临时展示。 */ {
      outcome: 'refresh-failed'
      /** 写请求返回并已被服务端接受的顺序；仅供临时展示，不写进缓存。 */
      savedOrder: number[]
    }

export interface SaveFavoriteOrderOptions {
  /**
   * 写请求被服务端拒绝（含 409 顺序冲突）时、校准 GET 开始前立即回调一次：
   * 调用方此刻撤下未保存预览并给出失败/冲突提示（只提示一次，不等校准）；
   * 本函数随后继续等待校准完成才抛出，调用方的保存锁因此覆盖整个校准过程，
   * 不会提前解锁。
   */
  onWriteRejected?: (error: unknown) => void
}

/**
 * 保存常用站点顺序并让缓存回到服务端最新状态。三种结局互不混淆：
 *
 * - 全部成功：不把写请求返回的快照写进缓存，而是精确失效常用站点查询并等待重新
 *   拉取，缓存以失效后 GET 的最新结果为准（与星标切换同一约定：并发切换或乱序
 *   返回的过期快照不会写回缓存）。
 * - 写失败（含 409 顺序冲突）：先经 onWriteRejected 立即通知调用方（撤预览与
 *   提示不等校准），再等待同样的失效重取完成才抛出；等待期间缓存保持最近可信
 *   的服务端顺序，抛出后调用方解锁。重取本身失败不掩盖写错误，查询进入错误态
 *   由页面错误行提供只读重试（仅重新 GET）。
 * - 写成功但重取失败：失效重取按约定不抛错，这里改为查询状态是否进入错误态来
 *   判定。此时服务端顺序已是本次提交的目标顺序（成员被服务端按预期原顺序校验），
 *   查询保持真实错误态，把刚保存的顺序作为 savedOrder 交调用方临时展示——不能
 *   用 setQueryData 写回缓存兜底：写缓存会把错误态翻回成功态，恰好吞掉页面的
 *   重试入口。之后任何一次成功的 GET（重试、后台重取）都晚于本次写入，以服务端
 *   结果为准，临时展示随之撤下。
 *
 * `refetchType: 'all'` 的理由与 toggleSiteFavorite 相同：页面级查询挂载时必然
 * 活跃，测试环境（无 DOM）也能驱动同一条刷新路径。
 */
export async function saveFavoriteOrder(
  queryClient: QueryClient,
  expectedSiteIds: number[],
  siteIds: number[],
  options?: SaveFavoriteOrderOptions,
): Promise<SaveFavoriteOrderResult> {
  let response: Awaited<ReturnType<typeof reorderSiteFavorites>>
  try {
    response = await reorderSiteFavorites(expectedSiteIds, siteIds)
  } catch (error) {
    // 写失败：先立即通知调用方（撤预览与提示不等校准），再等待校准完成后抛出，
    // 抛出前调用方的保存锁一直保持。
    options?.onWriteRejected?.(error)
    await queryClient.invalidateQueries({ queryKey: siteFavoritesQueryKey, refetchType: 'all' })
    throw error
  }
  await queryClient.invalidateQueries({ queryKey: siteFavoritesQueryKey, refetchType: 'all' })
  if (queryClient.getQueryState(siteFavoritesQueryKey)?.status === 'error') {
    // 保存成功但刷新失败：不写缓存（会翻回成功态、吞掉重试入口），交页面临时展示。
    return { outcome: 'refresh-failed', savedOrder: [...response.siteIds] }
  }
  return { outcome: 'saved' }
}
