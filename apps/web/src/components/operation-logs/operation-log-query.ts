import type { OperationLogDetailDto } from '@loom/contracts/operation-logs'
import { ApiError } from '@/api'

/** 详情查询在无显式缓存时的自动重试次数上限（首轮 + 3 次重试）。 */
const OPERATION_LOG_DETAIL_RETRY_LIMIT = 3

/**
 * 详情查询的重试策略：4xx（记录已过期/不存在、非法编号、未认证）不重试，
 * 网络错误与 5xx 仍在有限次数内重试；原始异常不进入界面。
 */
export function shouldRetryOperationLogDetail(failureCount: number, error: unknown): boolean {
  if (failureCount >= OPERATION_LOG_DETAIL_RETRY_LIMIT) return false
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
  return true
}

/**
 * 从列表查询失败中识别系统时区错误：只有明确的 `system_timezone_corrupted` /
 * `system_timezone_unavailable` 错误码才视为时区错误，其余 500 保持通用列表失败。
 */
export function operationLogTimeZoneErrorKind(error: unknown): 'corrupted' | 'unavailable' | null {
  if (!(error instanceof ApiError)) return null
  if (error.code === 'system_timezone_corrupted') return 'corrupted'
  if (error.code === 'system_timezone_unavailable') return 'unavailable'
  return null
}

/**
 * 是否属于「记录不存在或已超出 30 天保留期」一类的不可用结果：
 * 详情接口 404 not_found，或编号无效 400 invalid_id。无需自动重试，也不提供重试按钮。
 */
export function isOperationLogUnavailableError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.code === 'not_found' || error.code === 'invalid_id')
  )
}

/**
 * 只采用与当前查看记录编号一致的详情数据。切换记录或迟到的旧缓存到达时，
 * 即使查询层意外给出了其它编号的数据，也按加载中处理，不把上一条记录串到新抽屉。
 */
export function selectOperationLogDetail(
  detailId: number | null,
  data: OperationLogDetailDto | undefined,
): OperationLogDetailDto | undefined {
  if (detailId === null || data === undefined) return undefined
  return data.id === detailId ? data : undefined
}

/** 浏览器端详情展示会话：打开/重开/切换编号时记录当时的成功写入次数作为基线。 */
export interface OperationLogDetailSession {
  id: number
  open: boolean
  baselineUpdateCount: number
}

/**
 * 推进当前打开会话：
 * - 关闭只标记 open=false，保留基线供退出动画展示最后一次已接受详情；
 * - 首次打开、关闭后重开或切换编号都重建会话，以当前成功写入次数为基线，
 *   旧缓存必须等基线之后的新一次成功才能展示。
 */
export function advanceOperationLogDetailSession(
  previous: OperationLogDetailSession | null,
  id: number,
  open: boolean,
  dataUpdateCount: number,
): OperationLogDetailSession {
  if (!open) {
    if (previous === null) return { id, open: false, baselineUpdateCount: dataUpdateCount }
    return previous.open ? { ...previous, open: false } : previous
  }
  if (previous === null || previous.id !== id || !previous.open) {
    return { id, open: true, baselineUpdateCount: dataUpdateCount }
  }
  return previous
}

/** 仅当编号一致且成功写入次数超过本次会话基线时，数据才属于本次打开后的新结果。 */
export function isOperationLogDetailSessionFresh(
  session: OperationLogDetailSession,
  id: number,
  dataUpdateCount: number,
): boolean {
  return session.id === id && dataUpdateCount > session.baselineUpdateCount
}
