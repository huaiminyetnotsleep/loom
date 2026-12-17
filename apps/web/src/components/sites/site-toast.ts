import { notifyError, notifySuccess } from '@/components/shared/app-toast'

/** 启用开关切换成功。 */
export function notifySiteToggled(name: string, active: boolean): void {
  notifySuccess(active ? `已启用「${name}」` : `已停用「${name}」`)
}

/** 启用开关切换失败；表单之类的框内错误不走 toast。 */
export function notifySiteToggleFailed(name: string, active: boolean, reason: string): void {
  notifyError(active ? `启用「${name}」失败` : `停用「${name}」失败`, reason)
}

export function notifySiteCreated(name: string): void {
  notifySuccess(`已新建站点「${name}」`)
}

export function notifySiteUpdated(name: string): void {
  notifySuccess(`已保存「${name}」的修改`)
}

/** 名单保存失败时站点真实写入到哪一步。 */
export type SiteAccountsSaveOutcome = 'created' | 'updated' | 'roster_only'

/**
 * 账号名单保存失败：按站点实际写入结果区分文案——真实创建或更新过站点时说明
 * 「站点已成功、账号未成功」，只改名单时不能声称站点字段已保存；均保留原因与重试指导。
 */
export function notifySiteAccountsSaveFailed(
  outcome: SiteAccountsSaveOutcome,
  description: string,
): void {
  const message =
    outcome === 'created'
      ? '站点已创建，但账号没能关联上'
      : outcome === 'updated'
        ? '站点信息已保存，但账号没能关联上'
        : '账号名单保存失败'
  notifyError(message, description)
}

/**
 * 名单 PUT 返回 404：站点已被别处删除，不再提示站点已保存或引导编辑该站点。
 */
export function notifySiteAccountsNotFound(): void {
  notifyError('站点已不存在，账号名单未能保存', '该站点可能已被删除，列表已刷新。')
}

export function notifySiteDeleted(name: string): void {
  notifySuccess(`已删除「${name}」`)
}

/** 批量删除成功；整批原子，提示的就是本次实际删除的条数。 */
export function notifySitesBatchDeleted(count: number): void {
  notifySuccess(`已删除 ${count} 个站点`)
}

/** 加入常用成功。 */
export function notifySiteFavorited(name: string): void {
  notifySuccess(`已加入常用「${name}」`)
}

/** 取消常用成功。 */
export function notifySiteUnfavorited(name: string): void {
  notifySuccess(`已取消常用「${name}」`)
}

/** 收藏操作失败；保持原状态，用 toast 提示可重试。 */
export function notifySiteFavoriteFailed(name: string, favorite: boolean, reason: string): void {
  notifyError(favorite ? `加入常用「${name}」失败` : `取消常用「${name}」失败`, reason)
}

/** 常用站点顺序保存成功。 */
export function notifyFavoriteOrderSaved(): void {
  notifySuccess('已保存常用站点顺序')
}

/**
 * 顺序已保存但保存后的刷新失败：界面暂按刚保存的顺序展示（写请求已被服务端接受），
 * 页面错误行提供只读的重新拉取；重取成功后以服务端为准并自动撤下临时展示。
 * 与「保存失败」区分开，避免诱导重复写。
 */
export function notifyFavoriteOrderRefreshFailed(): void {
  notifyError('顺序已保存，但刷新失败', '界面已按刚保存的顺序展示，请重试拉取最新顺序。')
}

/** 常用站点顺序保存失败；提示在写请求被拒绝时立即发出，界面随后按服务端校准。 */
export function notifyFavoriteOrderFailed(reason: string): void {
  notifyError('保存常用站点顺序失败', reason)
}

/** 常用站点顺序并发冲突；提示立即发出，界面随后按服务端最新顺序校准。 */
export function notifyFavoriteOrderConflicted(): void {
  notifyError('常用站点顺序已变化', '已恢复为最新顺序，请重新调整')
}
