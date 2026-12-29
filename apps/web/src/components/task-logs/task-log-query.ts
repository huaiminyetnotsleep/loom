import type { TaskLogDetailDto } from '@loom/contracts/task-logs'
import { ApiError } from '@/api'

/** 详情查询在无显式缓存时的自动重试次数上限（首轮 + 3 次重试）。 */
const TASK_LOG_DETAIL_RETRY_LIMIT = 3

/**
 * 详情查询的重试策略：4xx（记录已过期/不存在、非法编号、未认证）不重试，
 * 网络错误与 5xx 仍在有限次数内重试；原始异常不进入界面。
 */
export function shouldRetryTaskLogDetail(failureCount: number, error: unknown): boolean {
  if (failureCount >= TASK_LOG_DETAIL_RETRY_LIMIT) return false
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
  return true
}

/**
 * 是否属于「记录不存在或已超出 30 天保留期」一类的不可用结果：
 * 详情接口 404 not_found，或编号无效 400 invalid_id。无需自动重试，也不提供重试按钮。
 */
export function isTaskLogUnavailableError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.code === 'not_found' || error.code === 'invalid_id')
  )
}

/**
 * 只采用与当前查看记录编号一致的详情数据。切换记录或迟到的旧缓存到达时，
 * 即使查询层意外给出了其它编号的数据，也按加载中处理，不把上一条任务串到新抽屉。
 */
export function selectTaskLogDetail(
  detailId: number | null,
  data: TaskLogDetailDto | undefined,
): TaskLogDetailDto | undefined {
  if (detailId === null || data === undefined) return undefined
  return data.id === detailId ? data : undefined
}

/**
 * 浏览器端详情展示会话：打开/重开/切换编号时记录当时的成功与失败写入次数作为基线。
 * 旧数据与旧错误都必须等本次会话的新一次写入才能展示。
 */
export interface TaskLogDetailSession {
  id: number
  open: boolean
  baselineDataUpdateCount: number
  baselineErrorUpdateCount: number
}

/**
 * 推进当前打开会话：
 * - 关闭只标记 open=false，保留基线供退出动画展示最后一次已接受详情；
 * - 首次打开、关闭后重开或切换编号都重建会话，以当前成功与失败写入次数为基线，
 *   旧缓存（成功数据或错误）必须等基线之后的新一次写入才能展示。
 */
export function advanceTaskLogDetailSession(
  previous: TaskLogDetailSession | null,
  id: number,
  open: boolean,
  dataUpdateCount: number,
  errorUpdateCount: number,
): TaskLogDetailSession {
  if (!open) {
    if (previous === null) {
      return {
        id,
        open: false,
        baselineDataUpdateCount: dataUpdateCount,
        baselineErrorUpdateCount: errorUpdateCount,
      }
    }
    return previous.open ? { ...previous, open: false } : previous
  }
  if (previous === null || previous.id !== id || !previous.open) {
    return {
      id,
      open: true,
      baselineDataUpdateCount: dataUpdateCount,
      baselineErrorUpdateCount: errorUpdateCount,
    }
  }
  return previous
}

/** 仅当编号一致且成功写入次数超过本次会话基线时，数据才属于本次打开后的新结果。 */
export function isTaskLogDetailSessionDataFresh(
  session: TaskLogDetailSession,
  id: number,
  dataUpdateCount: number,
): boolean {
  return session.id === id && dataUpdateCount > session.baselineDataUpdateCount
}

/** 仅当编号一致且失败写入次数超过本次会话基线时，错误才属于本次打开后的新结果。 */
export function isTaskLogDetailSessionErrorFresh(
  session: TaskLogDetailSession,
  id: number,
  errorUpdateCount: number,
): boolean {
  return session.id === id && errorUpdateCount > session.baselineErrorUpdateCount
}
