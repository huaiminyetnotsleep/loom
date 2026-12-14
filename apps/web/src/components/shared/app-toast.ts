import { toast } from 'sonner'

/**
 * 应用级 toast 约定：成功提示停留 4 秒，失败提示留 6 秒，给用户读完原因的时间。
 * 业务模块只负责把操作结果拼成文案，severity 与时长在这里统一决定。
 */
const SUCCESS_TOAST_OPTIONS = { duration: 4000 } as const
const ERROR_TOAST_DURATION = 6000

/** 统一的成功提示。 */
export function notifySuccess(message: string): void {
  toast.success(message, SUCCESS_TOAST_OPTIONS)
}

/** 统一的失败提示；description 用于给出失败原因。 */
export function notifyError(message: string, description: string): void {
  toast.error(message, { duration: ERROR_TOAST_DURATION, description })
}

/** 立即关闭当前展示的 toast；登出或会话过期时清掉残留提示。 */
export function dismiss(): void {
  toast.dismiss()
}
