import type { Database } from '@loom/database/domains'
import { taskLogs, type TaskLogStoredDetail } from '@loom/database/task-logs'
import {
  buildTaskLogOutcomeSummary,
  taskLogFinishInputSchema,
  taskLogListQuerySchema,
  taskLogRequestIdSchema,
  taskLogStartInputSchema,
  taskLogUnknownCutoff,
  TASK_LOG_DAY_MS,
  TASK_LOG_MAX_WINDOW_MS,
  TASK_LOG_RANGE_DAYS,
  type TaskLogDetailDto,
  type TaskLogListDto,
  type TaskLogRange,
  type TaskLogTodaySnapshot,
} from '@loom/contracts/task-logs'
import { localDateAt, localDayStart, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  readEffectiveTimeZone,
  type SystemTimeZoneFailureError,
} from '../system-settings/service.js'
import type { ServiceIssues, ServiceResult } from '../shared/service-result.js'
import { warnFixed } from '../shared/warn.js'

export type TaskLogServiceError =
  'invalid_input' | 'invalid_id' | 'not_found' | 'storage_error' | SystemTimeZoneFailureError

export type TaskLogServiceResult<T> = ServiceResult<T, TaskLogServiceError>

/** 自动任务开始占位写入失败的唯一固定告警，不含载荷、异常或敏感数据。 */
export const TASK_LOG_START_FAILURE_WARNING = 'task_log 写入失败，任务未记录'

/** 自动任务完成更新失败的唯一固定告警，不含载荷、异常或敏感数据。 */
export const TASK_LOG_FINISH_FAILURE_WARNING = 'task_log 写入失败，完成状态未记录'

/** 过期清理失败的唯一固定告警，不含截止时间、异常或任何日志内容。 */
export const TASK_LOG_CLEANUP_FAILURE_WARNING = 'task_log 过期清理失败，稍后重试'

/** 清理每批删除的行数上限。 */
export const TASK_LOG_CLEANUP_BATCH_SIZE = 500

/** 单轮最多执行的批次数（默认最多删除 10,000 行），未清完的积压留给下一轮。 */
export const TASK_LOG_CLEANUP_MAX_BATCHES = 20

/** 开始写入结果：手动任务必须检查 ok，占位失败（含重复请求）时不得发送。 */
export type TaskLogStartResult =
  | { ok: true; id: number; started_at: string }
  | { ok: false; error: 'invalid_input'; issues: ServiceIssues[] }
  | { ok: false; error: 'duplicate_request'; existing: TaskLogDetailDto | null }
  | { ok: false; error: 'storage_error' }

/** 完成更新结果：updated=false 表示行不存在、任务类型不符或已终态（幂等无操作）。 */
export type TaskLogFinishResult =
  | { ok: true; updated: boolean }
  | { ok: false; error: 'invalid_id' }
  | { ok: false; error: 'invalid_input'; issues: ServiceIssues[] }
  | { ok: false; error: 'storage_error' }

/** 按请求 ID 查回结果（服务端内部幂等用，不对 HTTP 暴露请求 ID）。 */
export type TaskLogLookupResult =
  | { ok: true; value: TaskLogDetailDto | null }
  | { ok: false; error: 'invalid_input'; issues: ServiceIssues[] }
  | { ok: false; error: 'storage_error' }

/** 仅供手动通知服务比较幂等意图的内部查回结果：含标记，不直接进入 HTTP 响应。 */
export type TaskLogIntentLookupResult =
  | { ok: true; value: TaskLogStoredDetail | null }
  | { ok: false; error: 'invalid_input'; issues: ServiceIssues[] }
  | { ok: false; error: 'storage_error' }

/** 仅服务端内部传入的开始选项；不进入外部输入 schema。 */
export interface TaskLogStartOptions {
  /** 手动占位时绑定的定长、不可逆意图标记；缺省为 null（自动任务与旧调用方兼容）。 */
  request_intent?: string | null
}

const REQUEST_INTENT_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** 去掉仅供服务端比较的内部意图标记，返回对外 DTO 形状。 */
const toPublicDetail = (stored: TaskLogStoredDetail): TaskLogDetailDto => {
  const { request_intent: requestIntent, ...detail } = stored
  void requestIntent
  return detail
}

export interface TaskLogServiceOptions {
  now?: () => Date
}

/** 任务日志契约中允许出现在校验明细路径里的字段名（不含任意用户键）。 */
const SAFE_ISSUE_PATH_KEYS = new Set([
  'task_type',
  'trigger_source',
  'runtime',
  'planned_at',
  'request_id',
  'result',
  'error_code',
  'reason_code',
  'target_local_date',
  'domain_count',
  'steps',
  'channels',
  'name',
  'stats',
  'inserted',
  'released',
  'sent',
  'failed',
  'retried',
  'expired',
  'skipped',
  'processing_errors',
  'exhausted',
  'deleted',
  'batches',
  'complete',
  'channel_id',
  'type',
  'status',
  'range',
  'tzOffset',
  'trigger',
  'page',
  'pageSize',
  'channel_ids',
  'confirm_token',
])

/** 非自定义校验错误的固定安全文案；不回显 Zod 内置 message 中的任意键 / 值。 */
const SAFE_ISSUE_CODE_MESSAGES: Record<string, string> = {
  invalid_type: '字段类型不正确',
  invalid_value: '字段值不在允许范围内',
  invalid_format: '字段格式不正确',
  too_big: '字段超出上限',
  too_small: '字段低于下限',
  unrecognized_keys: '包含未识别的字段',
}

/** 把 Zod 校验错误整理为安全明细：不回显未识别字段名、任意测试值或内置包含输入的文案。 */
export const taskLogIssues = (error: {
  issues: readonly { code: string; path: PropertyKey[]; message: string }[]
}): ServiceIssues[] =>
  error.issues.map((issue) => ({
    path: issue.path
      .map((segment) => {
        if (typeof segment === 'number') return String(segment)
        return typeof segment === 'string' && SAFE_ISSUE_PATH_KEYS.has(segment) ? segment : '_'
      })
      .join('.'),
    message:
      issue.code === 'custom'
        ? issue.message
        : (SAFE_ISSUE_CODE_MESSAGES[issue.code] ?? '字段不符合约束'),
  }))

/** 详情 ID 仅接受无前导零的十进制正整数，且必须落在安全整数范围内。 */
const parseTaskLogId = (raw: string): number | null => {
  if (!/^[1-9]\d*$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) ? id : null
}

/** 计算滚动窗口（ISO UTC，含两端）；精确过去 N×24 小时，不读取系统时区。 */
const rollingWindowFor = (
  range: Exclude<TaskLogRange, 'today'>,
  current: Date,
): ResolvedListWindow => {
  const toMs = current.getTime()
  const fromMs = toMs - TASK_LOG_RANGE_DAYS[range] * TASK_LOG_DAY_MS
  return {
    from: new Date(Math.max(fromMs, toMs - TASK_LOG_MAX_WINDOW_MS)).toISOString(),
    to: current.toISOString(),
  }
}

interface ResolvedListWindow {
  from: string
  to: string
  today?: TaskLogTodaySnapshot
}

type ListWindowResult =
  { ok: true; value: ResolvedListWindow } | { ok: false; error: SystemTimeZoneFailureError }

/**
 * 按一个请求快照计算列表窗口（与操作日志同一口径）：
 * - 滚动范围只用调用方已取的当前时刻，不读取系统时区；
 * - today 读取一次系统生效时区，用同一时刻与同一时区算当地日期和自然日起点，
 *   并随响应用同一快照解释筛选；
 * - 时区损坏 / 读取失败或换算失败按可辨别错误返回，不回退 UTC 或客户端偏移。
 */
async function windowFor(
  db: Database,
  range: TaskLogRange,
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
    const fromMs = Math.max(dayStart.getTime(), toMs - TASK_LOG_MAX_WINDOW_MS)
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
 * 任务日志服务：
 * - 服务端专用 start / finish：自动任务用 BestEffort 包装，写入失败只输出固定告警、
 *   返回 null / false，不抛出、不阻断自动任务；
 * - 手动任务用 start 原子占位（独立 request_id 唯一）；返回 duplicate_request 或
 *   storage_error 时调用方不得发送；可用 lookupByRequestId 查回已有占位状态；
 * - 只读 list / get 限最近 30×24 小时（默认最近 7×24 小时），读取不写库、不建任务记录。
 * 仓储访问异常映射为 storage_error，不向调用方泄露原始异常。
 */
export function createTaskLogService(db: Database, options: TaskLogServiceOptions = {}) {
  const repo = taskLogs(db)
  const now = options.now ?? (() => new Date())

  const lookupInternal = (
    requestId: string,
    currentMs: number,
  ): Promise<TaskLogStoredDetail | null> =>
    repo.findByRequestId(
      requestId,
      {
        from: new Date(currentMs - TASK_LOG_MAX_WINDOW_MS).toISOString(),
        to: new Date(currentMs).toISOString(),
      },
      taskLogUnknownCutoff(currentMs),
    )

  const start = async (
    input: unknown,
    options: TaskLogStartOptions = {},
  ): Promise<TaskLogStartResult> => {
    const parsed = taskLogStartInputSchema.safeParse(input)
    if (!parsed.success)
      return { ok: false, error: 'invalid_input', issues: taskLogIssues(parsed.error) }
    const requestIntent = options.request_intent ?? null
    if (
      requestIntent !== null &&
      (parsed.data.trigger_source !== 'manual' || !REQUEST_INTENT_PATTERN.test(requestIntent))
    ) {
      return { ok: false, error: 'storage_error' }
    }
    try {
      const currentMs = now().getTime()
      if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
      const startedAt = new Date(currentMs).toISOString()
      const id = await repo.insertStart({
        task_type: parsed.data.task_type,
        trigger_source: parsed.data.trigger_source,
        runtime: parsed.data.runtime,
        planned_at: parsed.data.planned_at,
        request_id: parsed.data.request_id,
        request_intent: requestIntent,
        started_at: startedAt,
      })
      if (id !== null) return { ok: true, id, started_at: startedAt }
      if (parsed.data.request_id === null) return { ok: false, error: 'storage_error' }
      // 唯一索引冲突即重复占位：绝不覆盖原记录；只有同任务类型且在最近 30 天窗口内
      // 的记录才可查回，跨类型冲突不返回其它类型详情，也绝不当成本次成功或允许重发。
      // 内部意图标记绝不能经 duplicate 结果暴露到对外 DTO。
      const found = await lookupInternal(parsed.data.request_id, currentMs).catch(() => null)
      const existing =
        found !== null && found.task_type === parsed.data.task_type ? toPublicDetail(found) : null
      return { ok: false, error: 'duplicate_request', existing }
    } catch {
      return { ok: false, error: 'storage_error' }
    }
  }

  const finish = async (id: number, input: unknown): Promise<TaskLogFinishResult> => {
    if (!Number.isSafeInteger(id) || id < 1) return { ok: false, error: 'invalid_id' }
    const parsed = taskLogFinishInputSchema.safeParse(input)
    if (!parsed.success)
      return { ok: false, error: 'invalid_input', issues: taskLogIssues(parsed.error) }
    try {
      const currentMs = now().getTime()
      if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
      const startedAt = await repo.getRunningStartedAt(id, parsed.data.task_type)
      if (startedAt === null) return { ok: true, updated: false }
      const startedMs = Date.parse(startedAt)
      if (!Number.isFinite(startedMs)) return { ok: false, error: 'storage_error' }
      const updated = await repo.finish({
        id,
        task_type: parsed.data.task_type,
        result: parsed.data.result,
        error_code: parsed.data.error_code,
        finished_at: new Date(currentMs).toISOString(),
        duration_ms: Math.max(0, currentMs - startedMs),
        steps: parsed.data.steps,
        channels: parsed.data.channels,
        summary: buildTaskLogOutcomeSummary(parsed.data),
      })
      return { ok: true, updated }
    } catch {
      return { ok: false, error: 'storage_error' }
    }
  }

  const lookupByRequestIdWithIntent = async (
    requestId: unknown,
  ): Promise<TaskLogIntentLookupResult> => {
    const parsed = taskLogRequestIdSchema.safeParse(requestId)
    if (!parsed.success)
      return { ok: false, error: 'invalid_input', issues: taskLogIssues(parsed.error) }
    try {
      const currentMs = now().getTime()
      if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
      return { ok: true, value: await lookupInternal(parsed.data, currentMs) }
    } catch {
      return { ok: false, error: 'storage_error' }
    }
  }

  return {
    /** 严格开始入口：手动任务创建占位必须使用本入口并检查返回；不抛出。 */
    start,

    /**
     * 自动任务开始入口：校验或存储失败只输出固定告警并返回 null，不抛出；
     * 调用方不得因返回 null 阻断自动任务（记录不是锁）。
     */
    async startBestEffort(input: unknown): Promise<number | null> {
      try {
        const result = await start(input)
        if (result.ok) return result.id
        warnFixed(TASK_LOG_START_FAILURE_WARNING)
        return null
      } catch {
        warnFixed(TASK_LOG_START_FAILURE_WARNING)
        return null
      }
    },

    /** 严格完成入口：仅当行仍为 running 且任务类型一致时更新；不抛出。 */
    finish,

    /**
     * 自动任务完成入口：校验或存储失败只输出固定告警并返回 false，不抛出；
     * 迟到结算不受读取时 unknown 推导影响，仍可完成。
     */
    async finishBestEffort(id: number, input: unknown): Promise<boolean> {
      try {
        const result = await finish(id, input)
        if (result.ok) return result.updated
        warnFixed(TASK_LOG_FINISH_FAILURE_WARNING)
        return false
      } catch {
        warnFixed(TASK_LOG_FINISH_FAILURE_WARNING)
        return false
      }
    },

    /** 按手动任务请求 ID 查回占位 / 完成记录（服务端内部幂等用，不暴露到 HTTP）。 */
    async lookupByRequestId(requestId: unknown): Promise<TaskLogLookupResult> {
      const result = await lookupByRequestIdWithIntent(requestId)
      if (!result.ok) return result
      return { ok: true, value: result.value === null ? null : toPublicDetail(result.value) }
    },

    /**
     * 服务端内部查回并携带不可逆意图标记，仅供手动通知服务精确区分重放与冲突；
     * 结果不得直接返回 HTTP，调用方必须先剥离标记。
     */
    lookupByRequestIdWithIntent,

    /** 按时间范围、任务类型、触发方式与结果组合筛选并分页（最新优先，稳定倒序）。 */
    async list(query: Record<string, string>): Promise<TaskLogServiceResult<TaskLogListDto>> {
      const parsed = taskLogListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: taskLogIssues(parsed.error) }

      // tzOffset 仅保留契约边界校验，服务端不采信客户端时区。
      const { range, type, trigger, result, page, pageSize } = parsed.data
      let current: Date
      let currentMs: number
      try {
        current = now()
        currentMs = current.getTime()
      } catch {
        return { ok: false, error: 'storage_error' }
      }
      if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
      let windowResult: ListWindowResult
      try {
        windowResult = await windowFor(db, range, current)
      } catch {
        return { ok: false, error: 'storage_error' }
      }
      if (!windowResult.ok) return windowResult
      const window = windowResult.value
      try {
        const { logs, total } = await repo.listPage({
          from: window.from,
          to: window.to,
          type,
          trigger,
          result,
          unknownCutoff: taskLogUnknownCutoff(currentMs),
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
      } catch {
        return { ok: false, error: 'storage_error' }
      }
    },

    /** 按编号读取详情；仅返回最近 30×24 小时内的记录，窗口外或不存在按 not_found。 */
    async get(rawId: string): Promise<TaskLogServiceResult<TaskLogDetailDto>> {
      const id = parseTaskLogId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      let currentMs: number
      try {
        currentMs = now().getTime()
      } catch {
        return { ok: false, error: 'storage_error' }
      }
      if (!Number.isFinite(currentMs)) return { ok: false, error: 'storage_error' }
      try {
        const detail = await repo.getById(
          id,
          {
            from: new Date(currentMs - TASK_LOG_MAX_WINDOW_MS).toISOString(),
            to: new Date(currentMs).toISOString(),
          },
          taskLogUnknownCutoff(currentMs),
        )
        if (!detail) return { ok: false, error: 'not_found' }
        return { ok: true, value: detail }
      } catch {
        return { ok: false, error: 'storage_error' }
      }
    },
  }
}

export interface TaskLogCleanupOptions {
  batchSize?: number
  maxBatches?: number
}

/** 单轮清理结果：失败不抛出，已删除的行保留计数。 */
export interface TaskLogCleanupResult {
  ok: boolean
  /** 本轮固定截止时间；时钟异常时为 null。只删除严格早于该时间的行。 */
  cutoff: string | null
  deleted: number
  batches: number
  /** true 表示本轮已遇到不足一批的删除；false 表示达到单轮上限或中途失败。 */
  complete: boolean
}

const positiveInteger = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : fallback

/** 让出当前事件循环：积压多批时避免长时间占住 Node 主线程。 */
const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * 任务日志 30×24 小时过期清理的有界删除函数（供下阶段每日定时 / 启动清理接入）。
 * - 每轮只在开始时用传入时刻计算一次固定截止时间 `now - 30×24h`，只删除严格早于
 *   截止时间的行（恰在边界保留，与查询窗口含下界一致），访问范围仅 task_log。
 * - 每批最多 `batchSize` 行，单轮最多 `maxBatches` 批；超出的积压明确以
 *   `complete: false` 返回，留给下一轮继续追赶。
 * - 成功删除 0 行返回 `ok: true, deleted: 0, complete: true`；读取或删除异常只输出
 *   固定告警（不含异常、数据或截止时间）并返回 `ok: false, complete: false`，不抛出。
 * - 重复或并发调用幂等；不触碰操作日志、通知记录、渠道或设置，也不创建新的任务记录。
 */
export async function runTaskLogCleanup(
  db: Database,
  now: Date,
  options: TaskLogCleanupOptions = {},
): Promise<TaskLogCleanupResult> {
  const batchSize = positiveInteger(options.batchSize, TASK_LOG_CLEANUP_BATCH_SIZE)
  const maxBatches = positiveInteger(options.maxBatches, TASK_LOG_CLEANUP_MAX_BATCHES)
  let cutoff: string | null = null
  let deleted = 0
  let batches = 0
  try {
    const currentMs = now.getTime()
    if (!Number.isFinite(currentMs)) throw new RangeError('Invalid task log cleanup clock')
    cutoff = new Date(currentMs - TASK_LOG_MAX_WINDOW_MS).toISOString()
    const repo = taskLogs(db)
    for (;;) {
      const removed = await repo.deleteExpiredBefore(cutoff, batchSize)
      batches += 1
      deleted += removed
      if (removed < batchSize) return { ok: true, cutoff, deleted, batches, complete: true }
      if (batches >= maxBatches) return { ok: true, cutoff, deleted, batches, complete: false }
      await yieldToEventLoop()
    }
  } catch {
    warnFixed(TASK_LOG_CLEANUP_FAILURE_WARNING)
    return { ok: false, cutoff, deleted, batches, complete: false }
  }
}
