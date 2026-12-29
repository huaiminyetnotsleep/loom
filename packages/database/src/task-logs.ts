import {
  parseTaskLogChannels,
  parseTaskLogOutcomeSummary,
  parseTaskLogSteps,
  resolveTaskLogResult,
  type TaskLogChannelResult,
  type TaskLogErrorCode,
  type TaskLogFinalResult,
  type TaskLogOutcomeSummaryDto,
  type TaskLogResult,
  type TaskLogRuntime,
  type TaskLogStep,
  type TaskLogStoredResult,
  type TaskLogTaskType,
  type TaskLogTriggerSource,
} from '@loom/contracts/task-logs'
import type { Database, SqlValue } from './domains.js'
import { paginatedSelectSql } from './sql.js'

/** 开始任务时写入的完整行数据：结果固定为 running，时间由服务层生成。 */
export interface TaskLogStartInsert {
  task_type: TaskLogTaskType
  trigger_source: TaskLogTriggerSource
  runtime: TaskLogRuntime
  planned_at: string | null
  /** 手动任务的独立幂等请求 ID；自动任务必须为 null。 */
  request_id: string | null
  /** 手动任务首次占位时绑定的定长、不可逆意图标记；旧记录或自动任务为 null。 */
  request_intent?: string | null
  started_at: string
}

/** 完成任务时携带的条件更新数据：仅当行仍为 running 且任务类型一致时生效。 */
export interface TaskLogFinishUpdate {
  id: number
  task_type: TaskLogTaskType
  result: TaskLogFinalResult
  error_code: TaskLogErrorCode | null
  finished_at: string
  duration_ms: number
  steps: TaskLogStep[] | null
  channels: TaskLogChannelResult[] | null
  /** 从同一份已校验终态输入生成的结构化摘要；终态必须非 null。 */
  summary: TaskLogOutcomeSummaryDto
}

/** 时间窗口边界（ISO UTC，含两端）。 */
export interface TaskLogWindow {
  from: string
  to: string
}

/** 列表查询条件；时间界、推导 unknown 的截止时间与筛选值由服务层校验后传入。 */
export interface TaskLogListFilters extends TaskLogWindow {
  type?: TaskLogTaskType
  trigger?: TaskLogTriggerSource
  /** 对外结果，可为读时推导的 unknown；unknown / running 用同一截止时间区分。 */
  result?: TaskLogResult
  unknownCutoff: string
  offset: number
  limit: number
}

/** 列表项：不含步骤与渠道明细，也不含内部幂等请求 ID。 */
export interface TaskLogSummary {
  id: number
  task_type: TaskLogTaskType
  trigger_source: TaskLogTriggerSource
  runtime: TaskLogRuntime
  result: TaskLogResult
  error_code: TaskLogErrorCode | null
  planned_at: string | null
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  summary: TaskLogOutcomeSummaryDto | null
}

/** 详情：在列表项之上携带完整有界步骤或手动各渠道结果。 */
export interface TaskLogDetail extends TaskLogSummary {
  steps: TaskLogStep[] | null
  channels: TaskLogChannelResult[] | null
}

/**
 * 内部详情：只在按手动请求 ID 查回时携带不可逆意图标记，仅供服务层比较幂等意图；
 * 绝不直接序列化到 HTTP 响应或对外 DTO。
 */
export interface TaskLogStoredDetail extends TaskLogDetail {
  request_intent: string | null
}

interface TaskLogSummaryRow {
  id: number
  task_type: TaskLogTaskType
  trigger_source: TaskLogTriggerSource
  runtime: TaskLogRuntime
  result: TaskLogStoredResult
  error_code: TaskLogErrorCode | null
  planned_at: string | null
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  summary: string | null
}

/** 分页查询行：超出最后一页或空页时 id 为 NULL，用于携带筛选后总数。 */
type TaskLogPageRow = Omit<TaskLogSummaryRow, 'id'> & {
  id: number | null
  total: number
}

type TaskLogDetailRow = TaskLogSummaryRow & {
  steps: string | null
  channels: string | null
}

type TaskLogStoredDetailRow = TaskLogDetailRow & {
  request_intent: string | null
}

const SUMMARY_COLUMNS =
  'id, task_type, trigger_source, runtime, result, error_code, planned_at, started_at, finished_at, duration_ms, summary'

const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, steps, channels`
const STORED_DETAIL_COLUMNS = `${DETAIL_COLUMNS}, request_intent`

const storedSummary = (row: TaskLogSummaryRow): TaskLogOutcomeSummaryDto | null => {
  if (row.result === 'running') {
    if (row.summary !== null) throw new Error('Corrupted task_log summary')
    return null
  }
  if (row.summary === null) throw new Error('Corrupted task_log summary')
  return parseTaskLogOutcomeSummary(row.summary)
}

const toSummary = (row: TaskLogSummaryRow, unknownCutoff: string): TaskLogSummary => ({
  id: row.id,
  task_type: row.task_type,
  trigger_source: row.trigger_source,
  runtime: row.runtime,
  result: resolveTaskLogResult(row.result, row.started_at, unknownCutoff),
  error_code: row.error_code,
  planned_at: row.planned_at,
  started_at: row.started_at,
  finished_at: row.finished_at,
  duration_ms: row.duration_ms,
  summary: storedSummary(row),
})

const toDetail = (row: TaskLogDetailRow, unknownCutoff: string): TaskLogDetail => ({
  ...toSummary(row, unknownCutoff),
  steps: row.steps === null ? null : parseTaskLogSteps(row.task_type, row.steps),
  channels: row.channels === null ? null : parseTaskLogChannels(row.task_type, row.channels),
})

const toStoredDetail = (
  row: TaskLogStoredDetailRow,
  unknownCutoff: string,
): TaskLogStoredDetail => ({
  ...toDetail(row, unknownCutoff),
  request_intent: row.request_intent,
})

/**
 * 任务日志仓储：开始写入、条件完成更新、按时间窗口分页 / 详情读取、按幂等请求 ID 查回，
 * 以及清理超出保留窗口的行。
 * - 只写入封闭列：不接触 notification_records，不保存渠道地址、凭据、名称、正文或异常文本。
 * - 手动任务的 request_id 由唯一索引保证原子唯一；自动任务 request_id 为 NULL，
 *   同一时刻多实例各自插入一行（记录不是锁，不做时间去重）。
 * - 完成更新只命中仍为 `running` 且任务类型一致的行，重复或迟到结算按条件自然处理。
 * - 两库都只执行单条语句，不依赖事务。时间一律通过参数传入，仓储不读取当前时间。
 */
export function taskLogs(db: Database) {
  return {
    /**
     * 写入一条 running 日志并返回新行 id。
     * 手动任务同一 request_id 并发占位时仅一条插入成功，其余返回 null，由服务层查回已有记录；
     * 自动任务 request_id 为 NULL，总是插入新行（即使时间戳相同）。
     */
    async insertStart(input: TaskLogStartInsert): Promise<number | null> {
      const rows = await db.all<{ id: number }>(
        `INSERT INTO task_log (task_type, trigger_source, runtime, result, error_code, request_id, request_intent, planned_at, started_at, finished_at, duration_ms, steps, channels, summary)
         VALUES (?, ?, ?, 'running', NULL, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL)
         ON CONFLICT (request_id) DO NOTHING
         RETURNING id`,
        [
          input.task_type,
          input.trigger_source,
          input.runtime,
          input.request_id,
          input.request_intent ?? null,
          input.planned_at,
          input.started_at,
        ],
      )
      return rows[0]?.id ?? null
    },

    /** 读取仍为 running 的指定任务行开始时间；不存在或已终态返回 null。 */
    async getRunningStartedAt(id: number, taskType: TaskLogTaskType): Promise<string | null> {
      const row = (
        await db.all<{ started_at: string }>(
          "SELECT started_at FROM task_log WHERE id = ? AND task_type = ? AND result = 'running'",
          [id, taskType],
        )
      )[0]
      return row ? row.started_at : null
    },

    /**
     * 条件完成任务：仅当 id 与任务类型匹配且当前仍为 running 时更新。
     * 以 `RETURNING id` 判断是否实际更新；重复结算、已终态或不存在均返回 false。
     * 不检查是否超过未知超时：超时只影响读取推导，迟到的正常结算仍可完成。
     */
    async finish(input: TaskLogFinishUpdate): Promise<boolean> {
      const rows = await db.all<{ id: number }>(
        `UPDATE task_log
         SET result = ?, error_code = ?, finished_at = ?, duration_ms = ?, steps = ?, channels = ?, summary = ?
         WHERE id = ? AND task_type = ? AND result = 'running'
         RETURNING id`,
        [
          input.result,
          input.error_code,
          input.finished_at,
          input.duration_ms,
          input.steps === null ? null : JSON.stringify(input.steps),
          input.channels === null ? null : JSON.stringify(input.channels),
          JSON.stringify(input.summary),
          input.id,
          input.task_type,
        ],
      )
      return rows.length > 0
    },

    /**
     * 时间窗口与筛选条件下的分页列表和总数（同一条语句，快照一致）。
     * 最新优先（started_at 降序），同一时间按 id 稳定降序；列表投影不带步骤与渠道明细。
     * result 为 unknown 时匹配 `result = 'running' AND started_at < cutoff`，
     * 为 running 时匹配 `result = 'running' AND started_at >= cutoff`（与服务层读时推导同一截止）。
     */
    async listPage(filters: TaskLogListFilters) {
      const conditions = ['started_at >= ?', 'started_at <= ?']
      const parameters: SqlValue[] = [filters.from, filters.to]

      if (filters.type) {
        conditions.push('task_type = ?')
        parameters.push(filters.type)
      }
      if (filters.trigger) {
        conditions.push('trigger_source = ?')
        parameters.push(filters.trigger)
      }
      if (filters.result === 'unknown') {
        conditions.push("result = 'running' AND started_at < ?")
        parameters.push(filters.unknownCutoff)
      } else if (filters.result === 'running') {
        conditions.push("result = 'running' AND started_at >= ?")
        parameters.push(filters.unknownCutoff)
      } else if (filters.result) {
        conditions.push('result = ?')
        parameters.push(filters.result)
      }

      const where = ` WHERE ${conditions.join(' AND ')}`
      const rows = await db.all<TaskLogPageRow>(
        paginatedSelectSql('task_log', where, 'started_at DESC, id DESC', SUMMARY_COLUMNS),
        [...parameters, filters.limit, filters.offset],
      )
      const pageRows = rows.filter(
        (row): row is TaskLogSummaryRow & { total: number } => row.id !== null,
      )
      return {
        logs: pageRows.map((row) => toSummary(row, filters.unknownCutoff)),
        total: rows[0]?.total ?? 0,
      }
    },

    /** 按主键读取详情，且仅限给定时间窗口内；窗口外或不存在返回 null。 */
    async getById(
      id: number,
      window: TaskLogWindow,
      unknownCutoff: string,
    ): Promise<TaskLogDetail | null> {
      const row = (
        await db.all<TaskLogDetailRow>(
          `SELECT ${DETAIL_COLUMNS} FROM task_log WHERE id = ? AND started_at >= ? AND started_at <= ?`,
          [id, window.from, window.to],
        )
      )[0]
      return row ? toDetail(row, unknownCutoff) : null
    },

    /**
     * 按手动任务请求 ID 查回占位 / 完成记录，严格限制在给定时间窗口内（含两端）；
     * 早于窗口、未来或不存在均返回 null，但唯一占位仍由数据库保持，调用方不得据此重发。
     */
    async findByRequestId(
      requestId: string,
      window: TaskLogWindow,
      unknownCutoff: string,
    ): Promise<TaskLogStoredDetail | null> {
      const row = (
        await db.all<TaskLogStoredDetailRow>(
          `SELECT ${STORED_DETAIL_COLUMNS} FROM task_log WHERE request_id = ? AND started_at >= ? AND started_at <= ?`,
          [requestId, window.from, window.to],
        )
      )[0]
      return row ? toStoredDetail(row, unknownCutoff) : null
    },

    /**
     * 删除严格早于截止时间（`started_at < cutoff`）的最多 `limit` 行，返回实际删除行数。
     * 单条语句完成选取与删除：子查询走 `idx_task_log_started_at_id` 覆盖索引，
     * 只访问 `task_log` 表；恰在截止时间及之后的记录保留（与查询窗口含下界一致）。
     * 以 `RETURNING id` 统计真实删除行，不依赖两端的 `changes` 口径；重复或并发调用
     * 幂等。截止时间与批量上限由调用方计算。
     */
    async deleteExpiredBefore(cutoff: string, limit: number): Promise<number> {
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new RangeError('Invalid task log delete limit')
      }
      const rows = await db.all<{ id: number }>(
        `DELETE FROM task_log
         WHERE id IN (
           SELECT id FROM task_log
           WHERE started_at < ?
           ORDER BY started_at ASC, id ASC
           LIMIT ?
         )
         RETURNING id`,
        [cutoff, limit],
      )
      return rows.length
    },
  }
}
