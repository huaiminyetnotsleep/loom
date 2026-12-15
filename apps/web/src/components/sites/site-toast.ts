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

export function notifySiteDeleted(name: string): void {
  notifySuccess(`已删除「${name}」`)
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
