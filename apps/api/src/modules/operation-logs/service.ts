import type { Database } from '@loom/database/domains'
import { operationLogs } from '@loom/database/operation-logs'
import {
  OPERATION_LOG_DAY_MS,
  OPERATION_LOG_MAX_WINDOW_MS,
  OPERATION_LOG_RANGE_DAYS,
  operationLogEventSchema,
  operationLogListQuerySchema,
  type OperationLogClientFields,
  type OperationLogDetailDto,
  type OperationLogEvent,
  type OperationLogListDto,
  type OperationLogRange,
  type OperationLogTodaySnapshot,
} from '@loom/contracts/operation-logs'
import { localDateAt, localDayStart, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  readEffectiveTimeZone,
  type SystemTimeZoneFailureError,
} from '../system-settings/service.js'
import { zodIssues, type ServiceResult } from '../shared/service-result.js'

export type OperationLogServiceError =
  'invalid_input' | 'invalid_id' | 'not_found' | SystemTimeZoneFailureError

export type OperationLogServiceResult<T> = ServiceResult<T, OperationLogServiceError>

/** 写入失败（校验不通过或存储异常）的唯一固定告警，不含载荷、异常或敏感数据。 */
export const OPERATION_LOG_RECORD_FAILURE_WARNING = 'operation_log 写入失败，事件未记录'

/** 记录成功后的回调失败时的唯一固定告警，不含事件载荷、异常或敏感数据。 */
export const OPERATION_LOG_ON_RECORDED_FAILURE_WARNING = 'operation_log 记录后的回调失败'

/** 一条操作日志成功落库后的摘要：数据库编号与规范化后的事件。 */
export interface OperationLogRecordedEvent {
  id: number
  event: OperationLogEvent
}

export type OperationLogRecordedListener = (
  record: OperationLogRecordedEvent,
) => void | Promise<void>

export interface OperationLogServiceOptions {
  now?: () => Date
  /** 记录成功落库后调用；回调抛错只输出固定告警并吞掉，不影响业务与返回值。 */
  onRecorded?: OperationLogRecordedListener
}

/** 清理失败的唯一固定告警，不含截止时间、异常或任何日志内容。 */
export const OPERATION_LOG_CLEANUP_FAILURE_WARNING = 'operation_log 过期清理失败，稍后重试'

/** 清理每批删除的行数上限。 */
export const OPERATION_LOG_CLEANUP_BATCH_SIZE = 500

/** 单轮最多执行的批次数（默认最多删除 10,000 行），未清完的积压留给下一轮。 */
export const OPERATION_LOG_CLEANUP_MAX_BATCHES = 20

/** 读访问兜底的最小触发间隔：同一控制器内至少间隔 1 小时。 */
export const OPERATION_LOG_CLEANUP_ACCESS_MIN_INTERVAL_MS = 60 * 60 * 1000

/** 只取客户端快照的封闭字段写入事件，避免调用方传入的额外键进入日志。 */
export const clientFieldsOf = (client: OperationLogClientFields) => ({
  client_ip: client.client_ip,
  device_type: client.device_type,
  browser: client.browser,
  browser_version: client.browser_version,
  os: client.os,
  os_version: client.os_version,
})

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

const warnRecordedListenerFailure = () => {
  try {
    console.warn(OPERATION_LOG_ON_RECORDED_FAILURE_WARNING)
  } catch {
    // 告警输出本身失败也不能影响业务
  }
}

/** 计算滚动窗口（ISO UTC，含两端）；精确过去 N×24 小时，不读取系统时区。 */
const rollingWindowFor = (
  range: Exclude<OperationLogRange, 'today'>,
  current: Date,
): ResolvedListWindow => {
  const toMs = current.getTime()
  const fromMs = toMs - OPERATION_LOG_RANGE_DAYS[range] * OPERATION_LOG_DAY_MS
  return {
    from: new Date(Math.max(fromMs, toMs - OPERATION_LOG_MAX_WINDOW_MS)).toISOString(),
    to: current.toISOString(),
  }
}

interface ResolvedListWindow {
  from: string
  to: string
  today?: OperationLogTodaySnapshot
}

type ListWindowResult =
  { ok: true; value: ResolvedListWindow } | { ok: false; error: SystemTimeZoneFailureError }

/**
 * 按一个请求快照计算列表窗口：
 * - 滚动范围只用调用方已取的当前时刻，不读取系统时区；
 * - today 读取一次系统生效时区，用同一时刻与同一时区算当地日期和自然日起点
 *   （不按固定 24 小时或当前偏移推算午夜），并随响应用同一快照解释筛选；
 * - 时区损坏/读取失败或换算失败按可辨别错误返回，不回退 UTC 或客户端偏移。
 */
async function windowFor(
  db: Database,
  range: OperationLogRange,
  current: Date,
): Promise<ListWindowResult> {
  if (range !== 'today') return { ok: true, value: rollingWindowFor(range, current) }
  const zoneResult = await readEffectiveTimeZone(db)
  if (!zoneResult.ok) return zoneResult
  const zone: EffectiveTimeZone = zoneResult.value
  try {
    const localDate = localDateAt(current, zone)
    const dayStart = localDayStart(localDate, zone)
    const toMs = current.getTime()
    const fromMs = Math.max(dayStart.getTime(), toMs - OPERATION_LOG_MAX_WINDOW_MS)
    return {
      ok: true,
      value: {
        from: new Date(fromMs).toISOString(),
        to: current.toISOString(),
        today: { timeZone: zone, localDate },
      },
    }
  } catch {
    return { ok: false, error: 'system_timezone_unavailable' }
  }
}

/**
 * 操作日志服务：安全写入口 + 受保护只读查询。
 * 写入口吞掉校验与存储错误并返回 false，调用方不得因写日志失败改变已成功业务；
 * 查询限最近 30×24 小时（默认最近 7×24 小时）。
 */
export function createOperationLogService(db: Database, options: OperationLogServiceOptions = {}) {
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
        const id = await repo.insert({ ...parsed.data, occurred_at: occurredAt })
        if (id !== null && options.onRecorded) {
          try {
            await options.onRecorded({ id, event: parsed.data })
          } catch {
            warnRecordedListenerFailure()
          }
        }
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

      // tzOffset 仅保留契约边界校验，服务端不采信客户端时区。
      const { range, result, module, action, q, page, pageSize } = parsed.data
      const windowResult = await windowFor(db, range, now())
      if (!windowResult.ok) return windowResult
      const window = windowResult.value
      const { logs, total } = await repo.listPage({
        from: window.from,
        to: window.to,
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
          ...(window.today ? { today: window.today } : {}),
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

export interface OperationLogCleanupOptions {
  /** 每次运行开始时读取一次，作为本轮固定截止时间与限频基准。 */
  now?: () => Date
  batchSize?: number
  maxBatches?: number
  accessMinIntervalMs?: number
}
/** 单轮清理结果：失败不抛出，已删除的行保留计数。 */
export interface OperationLogCleanupResult {
  ok: boolean
  /** 本轮固定截止时间；时钟异常时为 null。只删除严格早于该时间的行。 */
  cutoff: string | null
  deleted: number
  batches: number
  /** true 表示本轮已遇到不足一批的删除；false 表示达到单轮上限或中途失败。 */
  complete: boolean
}

/**
 * 过期清理控制器：定时/启动触发与读访问兜底共用同一份限频与并发去重状态。
 */
export interface OperationLogCleanupController {
  /**
   * 立即执行一轮有界清理；传入的数据库适配器固定用于本轮所有批次（缺省用创建时绑定的）。
   * 同一控制器内并发调用共享同一次运行，不抛出。
   */
  run(db?: Database): Promise<OperationLogCleanupResult>
  /**
   * 访问兜底：满足内部最小间隔时触发一轮，否则返回 null；不抛出、不阻塞业务。
   * 数据库适配器在轮次开始时固定，之后的批次不随事件切换。
   */
  maybeRunOnAccess(db?: Database): Promise<OperationLogCleanupResult | null>
}

const positiveInteger = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : fallback

const nonNegativeInteger = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : fallback

/** 让出当前事件循环：积压多批时避免长时间占住 Node 主线程，也延迟读访问兜底的启动。 */
const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * 操作日志 30×24 小时过期清理。
 * - 每轮只在开始时读取一次时钟，得到固定截止时间 `now - 30×24h`；分批均使用同一截止时间，
 *   只删除严格早于截止时间的行（与查询窗口含下界一致），恰在边界保留。
 * - 每批最多 `batchSize` 行，单轮最多 `maxBatches` 批，超出的积压留给下一轮继续追赶。
 * - 同一控制器内并发调用共享进行中的运行（不重复启动）；重复执行幂等。
 * - 读取或删除异常只输出固定告警（不含异常或数据）并返回失败结果，不抛出。
 */
export function createOperationLogCleanup(
  boundDb?: Database,
  options: OperationLogCleanupOptions = {},
): OperationLogCleanupController {
  const now = options.now ?? (() => new Date())
  const batchSize = positiveInteger(options.batchSize, OPERATION_LOG_CLEANUP_BATCH_SIZE)
  const maxBatches = positiveInteger(options.maxBatches, OPERATION_LOG_CLEANUP_MAX_BATCHES)
  const accessMinIntervalMs = nonNegativeInteger(
    options.accessMinIntervalMs,
    OPERATION_LOG_CLEANUP_ACCESS_MIN_INTERVAL_MS,
  )
  let inFlight: Promise<OperationLogCleanupResult> | undefined
  let lastAttemptMs: number | null = null

  const warnFailure = () => {
    try {
      console.warn(OPERATION_LOG_CLEANUP_FAILURE_WARNING)
    } catch {
      // 告警输出本身失败也不能影响调用方
    }
  }

  const startRun = (
    runDb: Database | undefined,
    knownCurrentMs?: number,
  ): Promise<OperationLogCleanupResult> => {
    if (inFlight) return inFlight
    const execute = async (): Promise<OperationLogCleanupResult> => {
      let cutoff: string | null = null
      let deleted = 0
      let batches = 0
      try {
        const currentMs = knownCurrentMs ?? now().getTime()
        if (!Number.isFinite(currentMs)) throw new RangeError('Invalid cleanup clock')
        lastAttemptMs = currentMs
        cutoff = new Date(currentMs - OPERATION_LOG_MAX_WINDOW_MS).toISOString()
        const database = runDb ?? boundDb
        if (!database) throw new Error('database_unavailable')
        // 本轮开始时固定仓储与适配器；后续批次即使让出事件循环也不重新解析。
        const repo = operationLogs(database)
        for (;;) {
          if (batches >= maxBatches) return { ok: true, cutoff, deleted, batches, complete: false }
          const removed = await repo.deleteExpiredBefore(cutoff, batchSize)
          batches += 1
          deleted += removed
          if (removed < batchSize) {
            return { ok: true, cutoff, deleted, batches, complete: true }
          }
          if (batches >= maxBatches) {
            return { ok: true, cutoff, deleted, batches, complete: false }
          }
          await yieldToEventLoop()
        }
      } catch {
        warnFailure()
        return { ok: false, cutoff, deleted, batches, complete: false }
      }
    }
    const run = execute()
    inFlight = run
    void run.finally(() => {
      if (inFlight === run) inFlight = undefined
    })
    return run
  }

  return {
    run: (db?: Database) => startRun(db),
    async maybeRunOnAccess(db?: Database) {
      if (inFlight) return inFlight
      let currentMs: number
      try {
        currentMs = now().getTime()
      } catch {
        warnFailure()
        return null
      }
      if (!Number.isFinite(currentMs)) {
        warnFailure()
        return null
      }
      if (lastAttemptMs !== null && currentMs - lastAttemptMs < accessMinIntervalMs) return null
      lastAttemptMs = currentMs
      // 兜底清理不在当前请求同步栈内开始：先让出事件循环，响应可先完成。
      await yieldToEventLoop()
      return startRun(db, currentMs)
    },
  }
}
