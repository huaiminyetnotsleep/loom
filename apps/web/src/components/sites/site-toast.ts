import { toast } from 'sonner'

/** 成功提示停留 4 秒，失败提示留 6 秒，给用户读完原因的时间。 */
const SUCCESS_DURATION = 4000
const ERROR_DURATION = 6000

/** 启用开关切换成功。 */
export function notifySiteToggled(name: string, active: boolean): void {
  toast.success(active ? `已启用「${name}」` : `已停用「${name}」`, {
    duration: SUCCESS_DURATION,
  })
}

/** 启用开关切换失败；表单之类的框内错误不走 toast。 */
export function notifySiteToggleFailed(name: string, active: boolean, reason: string): void {
  toast.error(active ? `启用「${name}」失败` : `停用「${name}」失败`, {
    description: reason,
    duration: ERROR_DURATION,
  })
}

export function notifySiteCreated(name: string): void {
  toast.success(`已新建站点「${name}」`, { duration: SUCCESS_DURATION })
}

export function notifySiteUpdated(name: string): void {
  toast.success(`已保存「${name}」的修改`, { duration: SUCCESS_DURATION })
}

export function notifySiteDeleted(name: string): void {
  toast.success(`已删除「${name}」`, { duration: SUCCESS_DURATION })
}
