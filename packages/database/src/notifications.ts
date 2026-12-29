import {
  NOTIFICATION_CHANNEL_LIMIT,
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_STUCK_MS,
  normalizeNotificationTimestamp,
  notificationContentSchema,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationErrorCode,
  type NotificationEventType,
  type NotificationStatus,
} from '@loom/contracts/notifications'
import type { Database, SqlValue } from './domains.js'

/**
 * 通知相关仓储：通用键值设置、通知渠道与通知记录。
 * 时间一律通过参数传入，仓储不读取当前时间；所有表示时刻的参数进入仓储时统一归一为
 * `toISOString()` 格式后再写入或比较，无法解析时抛出 `RangeError`。渠道删除由外键
 * 连带删除记录，需要判断是否命中行时用 RETURNING 取回行，不依赖两端的 changes 口径。
 */

export interface AppSettingsRepository {
  /** 按键读取存储的 JSON 文本；不存在返回 null。 */
  get(key: string): Promise<string | null>
  /**
   * 用同一条参数化 SELECT 一次读取两个键，返回同一语句快照里的原始文本；
   * 缺失的键返回 null（存了 JSON null 时是字符串 `'null'`，两者不混淆）。
   */
  getPair(firstKey: string, secondKey: string): Promise<readonly [string | null, string | null]>
  /** 按键写入（不存在则插入，已存在则覆盖）；`value` 应为合法 JSON 文本。 */
  set(key: string, value: string, now: string): Promise<void>
  /** 仅当键不存在时插入；返回是否实际插入（并发写入同一键时不会报错，后到者返回 false）。 */
  insertIfAbsent(key: string, value: string, now: string): Promise<boolean>
}

export function appSettings(db: Database): AppSettingsRepository {
  return {
    async get(key) {
      const row = (
        await db.all<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key])
      )[0]
      return row ? row.value : null
    },

    async getPair(firstKey, secondKey) {
      const rows = await db.all<{ key: string; value: string }>(
        'SELECT key, value FROM app_settings WHERE key IN (?, ?)',
        [firstKey, secondKey],
      )
      let first: string | null = null
      let second: string | null = null
      for (const row of rows) {
        if (row.key === firstKey) first = row.value
        if (row.key === secondKey) second = row.value
      }
      return [first, second]
    },

    async set(key, value, now) {
      await db.run(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
        [key, value, normalizeNotificationTimestamp(now)],
      )
    },

    async insertIfAbsent(key, value, now) {
      const rows = await db.all<{ key: string }>(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING RETURNING key',
        [key, value, normalizeNotificationTimestamp(now)],
      )
      return rows.length > 0
    },
  }
}

export interface NotificationChannelRecord {
  id: number
  type: NotificationChannelType
  name: string
  /** 加密后的配置文本；仓储只负责存取，不解析其内容。 */
  config_encrypted: string
  hint: string
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface NotificationChannelInsert {
  type: NotificationChannelType
  name: string
  config_encrypted: string
  hint: string
  enabled: boolean
}

export interface NotificationChannelUpdateInput {
  name?: string
  enabled?: boolean
  config_encrypted?: string
  hint?: string
}

interface NotificationChannelRow {
  id: number
  type: NotificationChannelType
  name: string
  config_encrypted: string
  hint: string
  enabled: number
  created_at: string
  updated_at: string
}

const CHANNEL_COLUMNS = [
  'id',
  'type',
  'name',
  'config_encrypted',
  'hint',
  'enabled',
  'created_at',
  'updated_at',
] as const
const CHANNEL_SELECT = CHANNEL_COLUMNS.join(', ')

const toChannel = (row: NotificationChannelRow): NotificationChannelRecord => ({
  id: row.id,
  type: row.type,
  name: row.name,
  config_encrypted: row.config_encrypted,
  hint: row.hint,
  enabled: row.enabled === 1,
  created_at: row.created_at,
  updated_at: row.updated_at,
})

export interface NotificationChannelsRepository {
  create(input: NotificationChannelInsert, now: string): Promise<NotificationChannelRecord>
  /** 原子创建：仅当当前渠道数小于上限时插入，达到上限返回 null。 */
  createWithinLimit(
    input: NotificationChannelInsert,
    now: string,
  ): Promise<NotificationChannelRecord | null>
  get(id: number): Promise<NotificationChannelRecord | null>
  /**
   * 批量读取指定 ID 的渠道：单条 SELECT，按传入 ID 顺序返回存在的记录，缺失的省略；
   * 调用方负责校验完整性 / 顺序与启用状态，避免逐条查询。
   */
  getMany(ids: readonly number[]): Promise<NotificationChannelRecord[]>
  /** 全部渠道，按创建时间从早到晚（同一时间按 id 升序）。 */
  list(): Promise<NotificationChannelRecord[]>
  /** 仅启用的渠道，顺序同 `list`。 */
  listEnabled(): Promise<NotificationChannelRecord[]>
  /** 更新提供的字段并写入 `updated_at`；渠道不存在返回 null。 */
  update(
    id: number,
    changes: NotificationChannelUpdateInput,
    now: string,
  ): Promise<NotificationChannelRecord | null>
  /** 删除渠道（外键连带删除其通知记录）；用 `RETURNING` 判断是否实际删除。 */
  delete(id: number): Promise<boolean>
}

export function notificationChannels(db: Database): NotificationChannelsRepository {
  return {
    async create(input, now) {
      const at = normalizeNotificationTimestamp(now)
      const row = (
        await db.all<NotificationChannelRow>(
          `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           RETURNING ${CHANNEL_SELECT}`,
          [
            input.type,
            input.name,
            input.config_encrypted,
            input.hint,
            input.enabled ? 1 : 0,
            at,
            at,
          ],
        )
      )[0]
      if (!row) throw new Error('Failed to insert notification channel')
      return toChannel(row)
    },

    async createWithinLimit(input, now) {
      const at = normalizeNotificationTimestamp(now)
      const row = (
        await db.all<NotificationChannelRow>(
          `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?
           WHERE (SELECT COUNT(*) FROM notification_channels) < ?
           RETURNING ${CHANNEL_SELECT}`,
          [
            input.type,
            input.name,
            input.config_encrypted,
            input.hint,
            input.enabled ? 1 : 0,
            at,
            at,
            NOTIFICATION_CHANNEL_LIMIT,
          ],
        )
      )[0]
      return row ? toChannel(row) : null
    },

    async get(id) {
      const row = (
        await db.all<NotificationChannelRow>(
          `SELECT ${CHANNEL_SELECT} FROM notification_channels WHERE id = ?`,
          [id],
        )
      )[0]
      return row ? toChannel(row) : null
    },

    async getMany(ids) {
      if (ids.length === 0) return []
      const placeholders = ids.map(() => '?').join(', ')
      const rows = await db.all<NotificationChannelRow>(
        `SELECT ${CHANNEL_SELECT} FROM notification_channels WHERE id IN (${placeholders})`,
        [...ids],
      )
      const byId = new Map(rows.map((row) => [row.id, toChannel(row)]))
      const ordered: NotificationChannelRecord[] = []
      for (const id of ids) {
        const record = byId.get(id)
        if (record) ordered.push(record)
      }
      return ordered
    },

    async list() {
      const rows = await db.all<NotificationChannelRow>(
        `SELECT ${CHANNEL_SELECT} FROM notification_channels ORDER BY created_at ASC, id ASC`,
      )
      return rows.map(toChannel)
    },

    async listEnabled() {
      const rows = await db.all<NotificationChannelRow>(
        `SELECT ${CHANNEL_SELECT} FROM notification_channels WHERE enabled = 1 ORDER BY created_at ASC, id ASC`,
      )
      return rows.map(toChannel)
    },

    async update(id, changes, now) {
      const assignments: string[] = []
      const parameters: SqlValue[] = []
      if (changes.name !== undefined) {
        assignments.push('name = ?')
        parameters.push(changes.name)
      }
      if (changes.enabled !== undefined) {
        assignments.push('enabled = ?')
        parameters.push(changes.enabled ? 1 : 0)
      }
      if (changes.config_encrypted !== undefined) {
        assignments.push('config_encrypted = ?')
        parameters.push(changes.config_encrypted)
      }
      if (changes.hint !== undefined) {
        assignments.push('hint = ?')
        parameters.push(changes.hint)
      }
      assignments.push('updated_at = ?')
      parameters.push(normalizeNotificationTimestamp(now), id)
      const row = (
        await db.all<NotificationChannelRow>(
          `UPDATE notification_channels SET ${assignments.join(', ')} WHERE id = ? RETURNING ${CHANNEL_SELECT}`,
          parameters,
        )
      )[0]
      return row ? toChannel(row) : null
    },

    async delete(id) {
      const rows = await db.all<{ id: number }>(
        'DELETE FROM notification_channels WHERE id = ? RETURNING id',
        [id],
      )
      return rows.length > 0
    },
  }
}

export interface NotificationRecordInput {
  channel_id: number
  event_type: NotificationEventType
  event_key: string
  payload: NotificationContent
  next_attempt_at: string
  created_at: string
  updated_at: string
}

export interface NotificationRawRecord {
  id: number
  channel_id: number
  event_type: NotificationEventType
  event_key: string
  /** 数据库中保存的原始 JSON 文本；不保证仍符合当前通知内容契约，由调用方逐条校验。 */
  payload: string
  status: NotificationStatus
  attempts: number
  next_attempt_at: string | null
  last_error: NotificationErrorCode | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

export interface NotificationRecord extends Omit<NotificationRawRecord, 'payload'> {
  payload: NotificationContent
}

/** 渠道「最近发送」概要：不含 payload，列表与渠道响应无需解析或校验通知内容。 */
export type NotificationLatestRecord = Omit<NotificationRawRecord, 'payload'>

interface NotificationRecordRow {
  id: number
  channel_id: number
  event_type: NotificationEventType
  event_key: string
  payload: string
  status: NotificationStatus
  attempts: number
  next_attempt_at: string | null
  last_error: NotificationErrorCode | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

const RECORD_COLUMNS = [
  'id',
  'channel_id',
  'event_type',
  'event_key',
  'payload',
  'status',
  'attempts',
  'next_attempt_at',
  'last_error',
  'created_at',
  'updated_at',
  'sent_at',
] as const

const recordSelect = (alias = '') =>
  RECORD_COLUMNS.map((column) => (alias ? `${alias}.${column}` : column)).join(', ')

const LATEST_RECORD_COLUMNS = RECORD_COLUMNS.filter((column) => column !== 'payload')
const latestRecordSelect = (alias = '') =>
  LATEST_RECORD_COLUMNS.map((column) => (alias ? `${alias}.${column}` : column)).join(', ')

const parsePayload = (raw: string): NotificationContent => {
  const result = notificationContentSchema.safeParse(JSON.parse(raw))
  if (!result.success) throw new Error('Corrupted notification_records payload')
  return result.data
}

const toRawRecord = (row: NotificationRecordRow): NotificationRawRecord => ({
  id: row.id,
  channel_id: row.channel_id,
  event_type: row.event_type,
  event_key: row.event_key,
  payload: row.payload,
  status: row.status,
  attempts: row.attempts,
  next_attempt_at: row.next_attempt_at,
  last_error: row.last_error,
  created_at: row.created_at,
  updated_at: row.updated_at,
  sent_at: row.sent_at,
})

const toRecord = (row: NotificationRecordRow): NotificationRecord => ({
  ...toRawRecord(row),
  payload: parsePayload(row.payload),
})

const assertLimit = (limit: number) => {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Invalid notification record limit')
  }
}

export interface NotificationRecordsRepository {
  /**
   * 批量插入待发送记录（status=pending、attempts=0）。`(channel_id, event_key)` 已存在且状态为
   * `cancelled` 或 `expired` 时将其复活（重置状态、尝试次数、时间与内容并清空错误与发送时间）；
   * 其它状态已存在时跳过。返回实际插入或复活的记录；不依赖 changes，只用 `RETURNING` 取回行。
   */
  insertMany(inputs: readonly NotificationRecordInput[]): Promise<NotificationRecord[]>
  /**
   * 原子认领一条待发送且已到时间的记录：改成 sending、attempts 加 1。
   * 已被认领、未到时间、已达最大尝试次数或不存在时返回 null；`payload` 以原始文本返回，
   * 由调用方逐条校验，避免单条损坏数据影响整批。
   */
  claim(id: number, now: string): Promise<NotificationRawRecord | null>
  /**
   * 标记已发送（写入 sent_at，并清除上次错误码）。仅当记录仍是本次认领的 sending
   * 状态（`attempts` 等于传入的本次尝试序号）时生效，返回是否实际修改。
   */
  markSent(id: number, attempts: number, now: string): Promise<boolean>
  /** 标记永久失败（写入错误码，不再重试）；同样只接受本次认领的 sending 状态。 */
  markFailed(
    id: number,
    attempts: number,
    error: NotificationErrorCode,
    now: string,
  ): Promise<boolean>
  /** 安排重试：改回 pending、写下次尝试时间与错误码；同样只接受本次认领的 sending 状态。 */
  scheduleRetry(
    id: number,
    attempts: number,
    nextAttemptAt: string,
    error: NotificationErrorCode,
    now: string,
  ): Promise<boolean>
  /** 标记过期（超过保留时限未发出）；仅 pending 状态可标记。 */
  markExpired(id: number, now: string): Promise<boolean>
  /** 作废某渠道全部待发送记录；返回实际作废条数。 */
  cancelPendingByChannel(channelId: number, now: string): Promise<number>
  /** 作废全部渠道的待发送记录（例如关闭总开关时）；返回实际作废条数。 */
  cancelAllPending(now: string): Promise<number>
  /**
   * 把 sending 状态超过 `NOTIFICATION_STUCK_MS` 的记录中尝试次数未达上限的改回 pending
   * 并立即可认领，已达上限的直接标成 failed（unknown）；同时把「待发送但尝试次数已到上限」
   * 的遗留记录直接标成 failed（unknown）。返回放回 pending 的条数（不含标成 failed 的）。
   */
  releaseStuck(now: string): Promise<number>
  /**
   * 与 `releaseStuck` 执行同一条原子 UPDATE RETURNING，分别返回实际恢复为 pending 的条数
   * 与转成终态 failed 的耗尽条数（含满次 pending），不改变状态迁移规则。
   */
  releaseStuckWithOutcome(now: string): Promise<NotificationReleaseOutcome>
  /**
   * 查询到期的待发送记录（所属渠道必须仍启用，且尝试次数未到上限），按到期时间升序取
   * 最多 `limit` 条；`payload` 以原始文本返回，由调用方逐条校验，避免单条损坏数据影响整批。
   * `excludeIds` 非空时用单个 JSON 数组参数在 SQL 内排除本次已尝试的故障记录，不改变排序。
   */
  listDue(
    now: string,
    limit: number,
    excludeIds?: readonly number[],
  ): Promise<NotificationRawRecord[]>
  /**
   * 是否存在任意渠道、状态为 pending、sending、sent、failed 的指定事件记录（按事件类型
   * 与事件键）；cancelled 与 expired 不算。
   */
  existsByEvent(eventType: NotificationEventType, eventKey: string): Promise<boolean>
  /** 删除创建时间严格早于截止时间的最多 `limit` 条记录；返回实际删除条数。 */
  deleteOldBefore(cutoff: string, limit: number): Promise<number>
  /**
   * 每个渠道最近一条记录的概要（按 created_at、id 降序取第一条），按渠道 id 升序；
   * 只查状态、错误码与时间等概要列，不读取也不解析 payload。
   */
  latestPerChannel(): Promise<NotificationLatestRecord[]>
}

export interface NotificationReleaseOutcome {
  released: number
  exhausted: number
}

export function notificationRecords(db: Database): NotificationRecordsRepository {
  const releaseStuckWithOutcome = async (now: string): Promise<NotificationReleaseOutcome> => {
    const at = normalizeNotificationTimestamp(now)
    const cutoff = new Date(Date.parse(at) - NOTIFICATION_STUCK_MS).toISOString()
    const rows = await db.all<{ id: number; status: NotificationStatus }>(
      `UPDATE notification_records
         SET status = CASE
               WHEN status = 'pending' OR attempts >= ? THEN 'failed'
               ELSE 'pending'
             END,
             last_error = CASE
               WHEN status = 'pending' OR attempts >= ? THEN 'unknown'
               ELSE last_error
             END,
             next_attempt_at = CASE
               WHEN status = 'pending' OR attempts >= ? THEN next_attempt_at
               ELSE ?
             END,
             updated_at = ?
         WHERE (status = 'sending' AND updated_at < ?)
            OR (status = 'pending' AND attempts >= ?)
         RETURNING id, status`,
      [
        NOTIFICATION_MAX_ATTEMPTS,
        NOTIFICATION_MAX_ATTEMPTS,
        NOTIFICATION_MAX_ATTEMPTS,
        at,
        at,
        cutoff,
        NOTIFICATION_MAX_ATTEMPTS,
      ],
    )
    let released = 0
    let exhausted = 0
    for (const row of rows) {
      if (row.status === 'pending') released += 1
      else if (row.status === 'failed') exhausted += 1
    }
    return { released, exhausted }
  }

  return {
    async insertMany(inputs) {
      const normalized = inputs.map((input) => ({
        ...input,
        next_attempt_at: normalizeNotificationTimestamp(input.next_attempt_at),
        created_at: normalizeNotificationTimestamp(input.created_at),
        updated_at: normalizeNotificationTimestamp(input.updated_at),
      }))
      const inserted: NotificationRecord[] = []
      for (const input of normalized) {
        const rows = await db.all<NotificationRecordRow>(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?, NULL)
           ON CONFLICT (channel_id, event_key) DO UPDATE SET
             event_type = excluded.event_type,
             payload = excluded.payload,
             status = 'pending',
             attempts = 0,
             next_attempt_at = excluded.next_attempt_at,
             last_error = NULL,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at,
             sent_at = NULL
           WHERE notification_records.status IN ('cancelled', 'expired')
           RETURNING ${recordSelect()}`,
          [
            input.channel_id,
            input.event_type,
            input.event_key,
            JSON.stringify(input.payload),
            input.next_attempt_at,
            input.created_at,
            input.updated_at,
          ],
        )
        for (const row of rows) inserted.push(toRecord(row))
      }
      return inserted
    },

    async claim(id, now) {
      const at = normalizeNotificationTimestamp(now)
      const row = (
        await db.all<NotificationRecordRow>(
          `UPDATE notification_records
           SET status = 'sending', attempts = attempts + 1, updated_at = ?
           WHERE id = ? AND status = 'pending' AND next_attempt_at <= ? AND attempts < ?
           RETURNING ${recordSelect()}`,
          [at, id, at, NOTIFICATION_MAX_ATTEMPTS],
        )
      )[0]
      return row ? toRawRecord(row) : null
    },

    async markSent(id, attempts, now) {
      const at = normalizeNotificationTimestamp(now)
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'sent', sent_at = ?, last_error = NULL, updated_at = ?
         WHERE id = ? AND status = 'sending' AND attempts = ?
         RETURNING id`,
        [at, at, id, attempts],
      )
      return rows.length > 0
    },

    async markFailed(id, attempts, error, now) {
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'failed', last_error = ?, updated_at = ?
         WHERE id = ? AND status = 'sending' AND attempts = ?
         RETURNING id`,
        [error, normalizeNotificationTimestamp(now), id, attempts],
      )
      return rows.length > 0
    },

    async scheduleRetry(id, attempts, nextAttemptAt, error, now) {
      const next = normalizeNotificationTimestamp(nextAttemptAt)
      const at = normalizeNotificationTimestamp(now)
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'pending', next_attempt_at = ?, last_error = ?, updated_at = ?
         WHERE id = ? AND status = 'sending' AND attempts = ?
         RETURNING id`,
        [next, error, at, id, attempts],
      )
      return rows.length > 0
    },

    async markExpired(id, now) {
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'expired', updated_at = ?
         WHERE id = ? AND status = 'pending'
         RETURNING id`,
        [normalizeNotificationTimestamp(now), id],
      )
      return rows.length > 0
    },

    async cancelPendingByChannel(channelId, now) {
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'cancelled', updated_at = ?
         WHERE channel_id = ? AND status = 'pending'
         RETURNING id`,
        [normalizeNotificationTimestamp(now), channelId],
      )
      return rows.length
    },

    async cancelAllPending(now) {
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'cancelled', updated_at = ?
         WHERE status = 'pending'
         RETURNING id`,
        [normalizeNotificationTimestamp(now)],
      )
      return rows.length
    },

    async releaseStuck(now) {
      return (await releaseStuckWithOutcome(now)).released
    },

    releaseStuckWithOutcome,

    async listDue(now, limit, excludeIds) {
      assertLimit(limit)
      const excludedIdsJson =
        excludeIds !== undefined && excludeIds.length > 0 ? JSON.stringify(excludeIds) : null
      const exclusionClause =
        excludedIdsJson === null
          ? ''
          : '\n           AND r.id NOT IN (SELECT value FROM json_each(?))'
      const parameters: SqlValue[] = [
        NOTIFICATION_MAX_ATTEMPTS,
        normalizeNotificationTimestamp(now),
        ...(excludedIdsJson === null ? [] : [excludedIdsJson]),
        limit,
      ]
      const rows = await db.all<NotificationRecordRow>(
        `SELECT ${recordSelect('r')}
         FROM notification_records AS r
         JOIN notification_channels AS c ON c.id = r.channel_id
         WHERE r.status = 'pending' AND r.attempts < ? AND r.next_attempt_at <= ? AND c.enabled = 1${exclusionClause}
         ORDER BY r.next_attempt_at ASC, r.id ASC
         LIMIT ?`,
        parameters,
      )
      return rows.map(toRawRecord)
    },

    async existsByEvent(eventType, eventKey) {
      const rows = await db.all<{ found: number }>(
        `SELECT 1 AS found FROM notification_records
         WHERE event_type = ? AND event_key = ?
           AND status IN ('pending', 'sending', 'sent', 'failed')
         LIMIT 1`,
        [eventType, eventKey],
      )
      return rows.length > 0
    },

    async deleteOldBefore(cutoff, limit) {
      assertLimit(limit)
      const rows = await db.all<{ id: number }>(
        `DELETE FROM notification_records
         WHERE id IN (
           SELECT id FROM notification_records
           WHERE created_at < ?
           ORDER BY created_at ASC, id ASC
           LIMIT ?
         )
         RETURNING id`,
        [normalizeNotificationTimestamp(cutoff), limit],
      )
      return rows.length
    },

    async latestPerChannel() {
      return db.all<NotificationLatestRecord>(
        `SELECT ${latestRecordSelect('r')}
         FROM notification_channels AS c
         JOIN notification_records AS r ON r.id = (
           SELECT r2.id FROM notification_records AS r2
           WHERE r2.channel_id = c.id
           ORDER BY r2.created_at DESC, r2.id DESC
           LIMIT 1
         )
         ORDER BY c.id ASC`,
      )
    },
  }
}
