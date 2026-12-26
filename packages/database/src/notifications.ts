import {
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_STUCK_MS,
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

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?([Zz]|[+-](\d{2}):(\d{2}))$/

const isLeapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

const daysInMonth = (year: number, month: number) =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31

/**
 * 把表示时刻的文本归一为 `toISOString()` 格式；只接受带明确时区（`Z` 或 `±HH:MM`）的
 * 日期时间字符串，并逐字段校验日期、时间和偏移量，不合法或无法解析时抛 `RangeError`；
 * 归一化后的 UTC 年份必须仍在 0000–9999，避免偏移换算越出四位年份。
 */
function normalizeTimestamp(value: unknown): string {
  if (typeof value !== 'string') throw new RangeError('Invalid timestamp')
  const match = TIMESTAMP_PATTERN.exec(value)
  if (!match) throw new RangeError('Invalid timestamp')
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const millisecond = match[7] ? Number(match[7].padEnd(3, '0')) : 0
  const offsetHour = match[9] ? Number(match[9]) : 0
  const offsetMinute = match[10] ? Number(match[10]) : 0
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59 ||
    millisecond < 0 ||
    millisecond > 999 ||
    offsetHour < 0 ||
    offsetHour > 23 ||
    offsetMinute < 0 ||
    offsetMinute > 59
  ) {
    throw new RangeError('Invalid timestamp')
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid timestamp')
  const iso = date.toISOString()
  if (!/^\d{4}-/.test(iso)) throw new RangeError('Invalid timestamp')
  return iso
}

export interface AppSettingsRepository {
  /** 按键读取存储的 JSON 文本；不存在返回 null。 */
  get(key: string): Promise<string | null>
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

    async set(key, value, now) {
      await db.run(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
        [key, value, normalizeTimestamp(now)],
      )
    },

    async insertIfAbsent(key, value, now) {
      const rows = await db.all<{ key: string }>(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING RETURNING key',
        [key, value, normalizeTimestamp(now)],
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
  get(id: number): Promise<NotificationChannelRecord | null>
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
      const at = normalizeTimestamp(now)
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

    async get(id) {
      const row = (
        await db.all<NotificationChannelRow>(
          `SELECT ${CHANNEL_SELECT} FROM notification_channels WHERE id = ?`,
          [id],
        )
      )[0]
      return row ? toChannel(row) : null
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
      parameters.push(normalizeTimestamp(now), id)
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

export interface NotificationRecord {
  id: number
  channel_id: number
  event_type: NotificationEventType
  event_key: string
  payload: NotificationContent
  status: NotificationStatus
  attempts: number
  next_attempt_at: string | null
  last_error: NotificationErrorCode | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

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

const parsePayload = (raw: string): NotificationContent => {
  const result = notificationContentSchema.safeParse(JSON.parse(raw))
  if (!result.success) throw new Error('Corrupted notification_records payload')
  return result.data
}

const toRecord = (row: NotificationRecordRow): NotificationRecord => ({
  id: row.id,
  channel_id: row.channel_id,
  event_type: row.event_type,
  event_key: row.event_key,
  payload: parsePayload(row.payload),
  status: row.status,
  attempts: row.attempts,
  next_attempt_at: row.next_attempt_at,
  last_error: row.last_error,
  created_at: row.created_at,
  updated_at: row.updated_at,
  sent_at: row.sent_at,
})

const assertLimit = (limit: number) => {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Invalid notification record limit')
  }
}

export interface NotificationRecordsRepository {
  /**
   * 批量插入待发送记录（status=pending、attempts=0）。`(channel_id, event_key)` 已存在时跳过，
   * 返回真正插入的记录；不依赖 changes，只用 `RETURNING` 取回实际插入的行。
   */
  insertMany(inputs: readonly NotificationRecordInput[]): Promise<NotificationRecord[]>
  /**
   * 原子认领一条待发送且已到时间的记录：改成 sending、attempts 加 1。
   * 已被认领、未到时间、已达最大尝试次数或不存在时返回 null。
   */
  claim(id: number, now: string): Promise<NotificationRecord | null>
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
  /** 把 sending 状态超过 `NOTIFICATION_STUCK_MS` 的记录改回 pending 并立即可认领；返回条数。 */
  releaseStuck(now: string): Promise<number>
  /** 查询到期的待发送记录（所属渠道必须仍启用），按到期时间升序取最多 `limit` 条。 */
  listDue(now: string, limit: number): Promise<NotificationRecord[]>
  /** 删除创建时间严格早于截止时间的最多 `limit` 条记录；返回实际删除条数。 */
  deleteOldBefore(cutoff: string, limit: number): Promise<number>
  /** 每个渠道最近一条记录（按 created_at、id 降序取第一条），按渠道 id 升序。 */
  latestPerChannel(): Promise<NotificationRecord[]>
}

export function notificationRecords(db: Database): NotificationRecordsRepository {
  return {
    async insertMany(inputs) {
      const normalized = inputs.map((input) => ({
        ...input,
        next_attempt_at: normalizeTimestamp(input.next_attempt_at),
        created_at: normalizeTimestamp(input.created_at),
        updated_at: normalizeTimestamp(input.updated_at),
      }))
      const inserted: NotificationRecord[] = []
      for (const input of normalized) {
        const rows = await db.all<NotificationRecordRow>(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?, NULL)
           ON CONFLICT (channel_id, event_key) DO NOTHING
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
      const at = normalizeTimestamp(now)
      const row = (
        await db.all<NotificationRecordRow>(
          `UPDATE notification_records
           SET status = 'sending', attempts = attempts + 1, updated_at = ?
           WHERE id = ? AND status = 'pending' AND next_attempt_at <= ? AND attempts < ?
           RETURNING ${recordSelect()}`,
          [at, id, at, NOTIFICATION_MAX_ATTEMPTS],
        )
      )[0]
      return row ? toRecord(row) : null
    },

    async markSent(id, attempts, now) {
      const at = normalizeTimestamp(now)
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
        [error, normalizeTimestamp(now), id, attempts],
      )
      return rows.length > 0
    },

    async scheduleRetry(id, attempts, nextAttemptAt, error, now) {
      const next = normalizeTimestamp(nextAttemptAt)
      const at = normalizeTimestamp(now)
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
        [normalizeTimestamp(now), id],
      )
      return rows.length > 0
    },

    async cancelPendingByChannel(channelId, now) {
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'cancelled', updated_at = ?
         WHERE channel_id = ? AND status = 'pending'
         RETURNING id`,
        [normalizeTimestamp(now), channelId],
      )
      return rows.length
    },

    async releaseStuck(now) {
      const at = normalizeTimestamp(now)
      const cutoff = new Date(Date.parse(at) - NOTIFICATION_STUCK_MS).toISOString()
      const rows = await db.all<{ id: number }>(
        `UPDATE notification_records
         SET status = 'pending', next_attempt_at = ?, updated_at = ?
         WHERE status = 'sending' AND updated_at < ?
         RETURNING id`,
        [at, at, cutoff],
      )
      return rows.length
    },

    async listDue(now, limit) {
      assertLimit(limit)
      const rows = await db.all<NotificationRecordRow>(
        `SELECT ${recordSelect('r')}
         FROM notification_records AS r
         JOIN notification_channels AS c ON c.id = r.channel_id
         WHERE r.status = 'pending' AND r.next_attempt_at <= ? AND c.enabled = 1
         ORDER BY r.next_attempt_at ASC, r.id ASC
         LIMIT ?`,
        [normalizeTimestamp(now), limit],
      )
      return rows.map(toRecord)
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
        [normalizeTimestamp(cutoff), limit],
      )
      return rows.length
    },

    async latestPerChannel() {
      const rows = await db.all<NotificationRecordRow>(
        `SELECT ${recordSelect('r')}
         FROM notification_channels AS c
         JOIN notification_records AS r ON r.id = (
           SELECT r2.id FROM notification_records AS r2
           WHERE r2.channel_id = c.id
           ORDER BY r2.created_at DESC, r2.id DESC
           LIMIT 1
         )
         ORDER BY c.id ASC`,
      )
      return rows.map(toRecord)
    },
  }
}
