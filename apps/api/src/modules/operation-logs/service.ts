import type { Database } from '@loom/database/domains'
import { operationLogs } from '@loom/database/operation-logs'
import {
  OPERATION_LOG_DAY_MS,
  OPERATION_LOG_MAX_WINDOW_MS,
  OPERATION_LOG_RANGE_DAYS,
  operationLogEventSchema,
  operationLogListQuerySchema,
  type OperationLogDetailDto,
  type OperationLogListDto,
  type OperationLogRange,
} from '@loom/contracts/operation-logs'
import { zodIssues, type ServiceResult } from '../shared/service-result.js'

export type OperationLogServiceError = 'invalid_input' | 'invalid_id' | 'not_found'

export type OperationLogServiceResult<T> = ServiceResult<T, OperationLogServiceError>

/** 写入失败（校验不通过或存储异常）的唯一固定告警，不含载荷、异常或敏感数据。 */
export const OPERATION_LOG_RECORD_FAILURE_WARNING = 'operation_log 写入失败，事件未记录'

/** 详情 ID 仅接受无前导零的十进制正整数，且必须落在安全整数范围内。 */
const parseOperationLogId = (raw: string): number | null => {
  if (!/^[1-9]\d*$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) ? id : null
}

const warnRecordFailure = () => {
  try {
    console.warn(OPERATION_LOG_RECORD_FAILURE_WARNING)
  } catch {
    // 告警输出本身失败也不能影响业务
  }
}

/** 计算查询窗口（ISO UTC，含两端）；服务端在此兜底最大 30×24 小时。 */
const windowFor = (
  range: OperationLogRange,
  tzOffset: number | undefined,
  current: Date,
): { from: string; to: string } => {
  const toMs = current.getTime()
  const maxFromMs = toMs - OPERATION_LOG_MAX_WINDOW_MS
  let fromMs: number
  if (range === 'today') {
    // 契约保证 today 必带 tzOffset；偏移为相对 UTC 的分钟数（东为正），按固定偏移取本地日界。
    const offsetMs = (tzOffset ?? 0) * 60_000
    const localMs = toMs + offsetMs
    const localDayStartMs = Math.floor(localMs / OPERATION_LOG_DAY_MS) * OPERATION_LOG_DAY_MS
    fromMs = localDayStartMs - offsetMs
  } else {
    fromMs = toMs - OPERATION_LOG_RANGE_DAYS[range] * OPERATION_LOG_DAY_MS
  }
  return {
    from: new Date(Math.max(fromMs, maxFromMs)).toISOString(),
    to: new Date(toMs).toISOString(),
  }
}

/**
 * 操作日志服务：安全写入口 + 受保护只读查询。
 * 写入口吞掉校验与存储错误并返回 false，调用方不得因写日志失败改变已成功业务；
 * 查询限最近 30×24 小时（默认最近 7×24 小时）。
 */
export function createOperationLogService(db: Database, options: { now?: () => Date } = {}) {
  const repo = operationLogs(db)
  const now = options.now ?? (() => new Date())

  return {
    /**
     * 共用安全写入入口：事件按封闭契约校验并由服务端记录当前时间。
     * 校验失败或存储/时钟异常都只在入口输出同一条固定告警（不含事件载荷、原始异常
     * 或敏感数据）并返回 false，不抛出；后续业务接入只调用本入口，不要重复告警或
     * 因返回 false 改变已成功的业务结果。
     */
    async record(event: unknown): Promise<boolean> {
      try {
        const parsed = operationLogEventSchema.safeParse(event)
        if (!parsed.success) {
          warnRecordFailure()
          return false
        }
        const occurredAt = now().toISOString()
        await repo.insert({ ...parsed.data, occurred_at: occurredAt })
        return true
      } catch {
        warnRecordFailure()
        return false
      }
    },

    /** 按时间窗口、结果、模块、操作类型与名称搜索筛选并分页（最新优先）。 */
    async list(
      query: Record<string, string>,
    ): Promise<OperationLogServiceResult<OperationLogListDto>> {
      const parsed = operationLogListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }

      const { range, tzOffset, result, module, action, q, page, pageSize } = parsed.data
      const window = windowFor(range, tzOffset, now())
      const { logs, total } = await repo.listPage({
        ...window,
        module,
        action,
        result,
        search: q,
        offset: (page - 1) * pageSize,
        limit: pageSize,
      })
      return {
        ok: true,
        value: {
          logs,
          total,
          page,
          pageSize,
          range,
          from: window.from,
          to: window.to,
        },
      }
    },

    /** 按编号读取详情；仅返回最近 30×24 小时内的记录，窗口外或不存在按 not_found。 */
    async get(rawId: string): Promise<OperationLogServiceResult<OperationLogDetailDto>> {
      const id = parseOperationLogId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const current = now()
      const detail = await repo.getById(id, {
        from: new Date(current.getTime() - OPERATION_LOG_MAX_WINDOW_MS).toISOString(),
        to: current.toISOString(),
      })
      if (!detail) return { ok: false, error: 'not_found' }
      return { ok: true, value: detail }
    },
  }
}
