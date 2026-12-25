import {
  parseOperationLogChangedFields,
  parseOperationLogTargets,
  type OperationLogAction,
  type OperationLogBrowser,
  type OperationLogDeviceType,
  type OperationLogEvent,
  type OperationLogModule,
  type OperationLogOperatingSystem,
  type OperationLogReasonCode,
  type OperationLogResult,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import type { Database, SqlValue } from './domains.js'
import { asciiLower, paginatedSelectSql } from './sql.js'

/** 写入操作日志的完整行数据：已校验事件加上服务端生成的时间戳。 */
export type OperationLogInsert = OperationLogEvent & { occurred_at: string }

/** 时间窗口边界（ISO UTC，含两端）。 */
export interface OperationLogWindow {
  from: string
  to: string
}

/** 列表查询条件；时间界与筛选值由服务层按契约校验后传入。 */
export interface OperationLogListFilters extends OperationLogWindow {
  module?: OperationLogModule
  action?: OperationLogAction
  result?: OperationLogResult
  /** 已去除首尾空格的关键词，匹配对象名称快照或批量目标中的域名 / 站点名。 */
  search?: string
  offset: number
  limit: number
}

/** 列表项：不包含批量目标明细，仅携带目标数量。 */
export interface OperationLogSummary {
  id: number
  occurred_at: string
  module: OperationLogModule
  action: OperationLogAction
  result: OperationLogResult
  reason_code: OperationLogReasonCode | null
  client_ip: string | null
  device_type: OperationLogDeviceType | null
  browser: OperationLogBrowser | null
  browser_version: string | null
  os: OperationLogOperatingSystem | null
  os_version: string | null
  object_id: number | null
  object_name: string | null
  changed_fields: string[] | null
  target_count: number | null
}

/** 详情：在列表项之上携带完整目标快照。 */
export interface OperationLogDetail extends OperationLogSummary {
  targets: OperationLogTarget[] | null
}

interface OperationLogSummaryRow {
  id: number
  occurred_at: string
  module: OperationLogModule
  action: OperationLogAction
  result: OperationLogResult
  reason_code: OperationLogReasonCode | null
  client_ip: string | null
  device_type: OperationLogDeviceType | null
  browser: OperationLogBrowser | null
  browser_version: string | null
  os: OperationLogOperatingSystem | null
  os_version: string | null
  object_id: number | null
  object_name: string | null
  changed_fields: string | null
  target_count: number | null
}

/** 分页查询行：超出最后一页或空页时 id 为 NULL，用于携带筛选后总数。 */
type OperationLogPageRow = Omit<OperationLogSummaryRow, 'id'> & {
  id: number | null
  total: number
}

/** 详情行：targets 为存储的 JSON 文本，在仓储边界解析。 */
type OperationLogDetailRow = Omit<OperationLogSummaryRow, 'target_count'> & {
  targets: string | null
}

/** 列表投影列：显式排除 targets 大字段，只计算目标数量。 */
const SUMMARY_COLUMNS = `id, occurred_at, module, action, result, reason_code, client_ip, device_type, browser, browser_version, os, os_version, object_id, object_name, changed_fields, CASE WHEN targets IS NULL THEN NULL ELSE json_array_length(targets) END AS target_count`

const parseChangedFields = (row: { module: OperationLogModule; changed_fields: string | null }) =>
  row.changed_fields === null
    ? null
    : parseOperationLogChangedFields(row.module, row.changed_fields)

const toSummary = (row: OperationLogSummaryRow): OperationLogSummary => ({
  id: row.id,
  occurred_at: row.occurred_at,
  module: row.module,
  action: row.action,
  result: row.result,
  reason_code: row.reason_code,
  client_ip: row.client_ip,
  device_type: row.device_type,
  browser: row.browser,
  browser_version: row.browser_version,
  os: row.os,
  os_version: row.os_version,
  object_id: row.object_id,
  object_name: row.object_name,
  changed_fields: parseChangedFields(row),
  target_count: row.target_count,
})

const toDetail = (row: OperationLogDetailRow): OperationLogDetail => {
  const targets = row.targets === null ? null : parseOperationLogTargets(row.targets)
  return {
    id: row.id,
    occurred_at: row.occurred_at,
    module: row.module,
    action: row.action,
    result: row.result,
    reason_code: row.reason_code,
    client_ip: row.client_ip,
    device_type: row.device_type,
    browser: row.browser,
    browser_version: row.browser_version,
    os: row.os,
    os_version: row.os_version,
    object_id: row.object_id,
    object_name: row.object_name,
    changed_fields: parseChangedFields(row),
    target_count: targets?.length ?? null,
    targets,
  }
}

/**
 * 操作日志仓储：只追加写入、按时间窗口分页读取与详情读取，以及清理超出保留窗口的行。
 * 不建业务外键：域名、站点或账号删除后历史记录仍按当时的编号与名称快照可读。
 * 两个数据库都只执行单条语句，不依赖事务。
 */
export function operationLogs(db: Database) {
  return {
    /** 追加一条已校验事件；主键自增，返回新行 id。 */
    async insert(input: OperationLogInsert) {
      const { lastRowId } = await db.run(
        'INSERT INTO operation_log (occurred_at, module, action, result, reason_code, client_ip, device_type, browser, browser_version, os, os_version, object_id, object_name, changed_fields, targets) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          input.occurred_at,
          input.module,
          input.action,
          input.result,
          input.reason_code,
          input.client_ip,
          input.device_type,
          input.browser,
          input.browser_version,
          input.os,
          input.os_version,
          input.object_id,
          input.object_name,
          input.changed_fields === null ? null : JSON.stringify(input.changed_fields),
          input.targets === null ? null : JSON.stringify(input.targets),
        ],
      )
      return lastRowId
    },

    /**
     * 时间窗口与筛选条件下的分页列表和总数（同一条语句，快照一致）。
     * 最新优先（occurred_at 降序），同一时间按 id 稳定降序；列表投影不带 targets，
     * 搜索词可匹配对象名称与批量目标中的域名 / 站点名。
     */
    async listPage(filters: OperationLogListFilters) {
      const conditions = ['occurred_at >= ?', 'occurred_at <= ?']
      const parameters: SqlValue[] = [filters.from, filters.to]

      if (filters.module) {
        conditions.push('module = ?')
        parameters.push(filters.module)
      }
      if (filters.action) {
        conditions.push('action = ?')
        parameters.push(filters.action)
      }
      if (filters.result) {
        conditions.push('result = ?')
        parameters.push(filters.result)
      }
      if (filters.search) {
        // 用参数化 instr 做字面子串匹配：通配符与转义符不需转义，
        // 也避开本地 D1 对较长 LIKE 模式的复杂度限制。
        const needle = asciiLower(filters.search)
        conditions.push(
          "(instr(lower(object_name), ?) > 0 OR EXISTS (SELECT 1 FROM json_each(targets) AS je WHERE instr(lower(json_extract(je.value, '$.name')), ?) > 0))",
        )
        parameters.push(needle, needle)
      }

      const where = ` WHERE ${conditions.join(' AND ')}`
      const rows = await db.all<OperationLogPageRow>(
        paginatedSelectSql('operation_log', where, 'occurred_at DESC, id DESC', SUMMARY_COLUMNS),
        [...parameters, filters.limit, filters.offset],
      )
      const pageRows = rows.filter(
        (row): row is OperationLogSummaryRow & { total: number } => row.id !== null,
      )
      return {
        logs: pageRows.map((row) => toSummary(row)),
        total: rows[0]?.total ?? 0,
      }
    },

    /** 按主键读取详情，且仅限给定时间窗口内；窗口外或不存在返回 null。 */
    async getById(id: number, window: OperationLogWindow) {
      const row = (
        await db.all<OperationLogDetailRow>(
          'SELECT id, occurred_at, module, action, result, reason_code, client_ip, device_type, browser, browser_version, os, os_version, object_id, object_name, changed_fields, targets FROM operation_log WHERE id = ? AND occurred_at >= ? AND occurred_at <= ?',
          [id, window.from, window.to],
        )
      )[0]
      return row ? toDetail(row) : null
    },

    /**
     * 删除严格早于截止时间（`occurred_at < cutoff`）的最多 `limit` 行，返回实际删除行数。
     * 单条语句完成选取与删除：子查询走 `idx_operation_log_occurred_at_id` 覆盖索引，
     * 只访问 `operation_log` 表；恰在截止时间及之后的记录保留（与查询窗口含下界一致）。
     * 以 `RETURNING id` 统计真实删除行，不依赖两端的 `changes` 口径；重复或并发调用
     * 幂等（重复执行只会删除尚未删除的过期行）。截止时间与批量上限由调用方计算。
     */
    async deleteExpiredBefore(cutoff: string, limit: number): Promise<number> {
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new RangeError('Invalid operation log delete limit')
      }
      const rows = await db.all<{ id: number }>(
        `DELETE FROM operation_log
         WHERE id IN (
           SELECT id FROM operation_log
           WHERE occurred_at < ?
           ORDER BY occurred_at ASC, id ASC
           LIMIT ?
         )
         RETURNING id`,
        [cutoff, limit],
      )
      return rows.length
    },
  }
}
