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
