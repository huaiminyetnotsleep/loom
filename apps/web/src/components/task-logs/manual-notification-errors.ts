import type { ManualNotificationErrorCode } from '@loom/contracts/task-logs'
import { ApiError } from '@/api/client'
import { InvalidTaskLogRequestError, InvalidTaskLogResponseError } from '@/api/task-logs'
import { API_ERROR_TEXT } from '@/lib/api-errors'
import { ManualRequestAbortedError, ManualRequestTimeoutError } from './manual-request'

/** 手动触发接口业务错误码的安全中文文案（不包含原始响应或异常文本）。 */
export const MANUAL_NOTIFICATION_ERROR_TEXT: Record<ManualNotificationErrorCode, string> = {
  invalid_input: '请求内容无效，请检查选择后重试',
  channel_not_found: '所选通知渠道不存在或已被删除',
  channel_disabled: '所选通知渠道已停用',
  confirmation_stale: '预览内容或渠道配置已变化，请重新预览并确认',
  request_conflict: '请求编号与其它操作冲突，本次未执行发送',
  request_in_progress: '同一请求仍在执行中，请查询执行结果，不要重复发送',
  not_found: '最近 30 天内查不到该请求的执行记录，这不代表请求未发送',
  settings_corrupted: '通知设置已损坏，请前往通知设置检查并修复',
  settings_unavailable: '通知设置暂时不可用，请稍后重试',
  system_timezone_corrupted: '系统时区设置已损坏，请前往系统设置修复',
  system_timezone_unavailable: '系统时区暂时不可用，请稍后重试',
  storage_error: '存储服务异常，请稍后查询执行结果',
  result_unknown: '服务端未能确认最终结果，请查询执行结果，不要重复发送',
}

const MANUAL_ERROR_LOOKUP: ReadonlyMap<string, string> = new Map(
  Object.entries(MANUAL_NOTIFICATION_ERROR_TEXT),
)

/**
 * 把手动接口相关异常转换为用户可读的中文提示。
 * 只使用固定映射与受限错误码，不展示响应原文、异常堆栈或任何敏感字段。
 */
export function describeManualFailure(error: unknown, fallbackPrefix = '请求失败'): string {
  if (error instanceof InvalidTaskLogRequestError) return error.message
  if (error instanceof ManualRequestTimeoutError) return '请求超时，请稍后重试'
  if (error instanceof ManualRequestAbortedError) return '请求已取消'
  if (error instanceof InvalidTaskLogResponseError) {
    return '服务端返回了无法识别的结果，请稍后重试'
  }
  if (error instanceof ApiError) {
    if (error.status === 401) return '登录状态已失效，请重新登录后重试'
    const mapped = MANUAL_ERROR_LOOKUP.get(error.code) ?? API_ERROR_TEXT[error.code]
    if (mapped !== undefined) return mapped
    return `${fallbackPrefix}（${error.code}）`
  }
  if (error instanceof Error && error.name === 'AbortError') return '请求已取消'
  return '网络异常，请检查网络后重试'
}
