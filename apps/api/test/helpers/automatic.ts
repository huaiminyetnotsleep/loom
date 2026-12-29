import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { domains, type Database, type SqlValue } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationChannelRecord,
} from '@loom/database/notifications'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { NOTIFICATION_SETTINGS_KEY } from '../../src/modules/notifications/service.js'

export const AUTOMATIC_NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')
export const AUTOMATIC_NOW = new Date(AUTOMATIC_NOW_MS).toISOString()
export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS

export interface MutableClock {
  now: () => Date
  setMs: (ms: number) => void
  advance: (ms: number) => void
}

export const createMutableClock = (initialMs: number): MutableClock => {
  let currentMs = initialMs
  return {
    now: () => new Date(currentMs),
    setMs(ms) {
      currentMs = ms
    },
    advance(ms) {
      currentMs += ms
    },
  }
}

export type RunNext = () => Promise<{ lastRowId: number | null; changes: number }>

export interface DatabaseHooks {
  run?: (
    sql: string,
    parameters: SqlValue[] | undefined,
    next: RunNext,
  ) => Promise<{ lastRowId: number | null; changes: number }>
  all?: <T>(
    sql: string,
    parameters: SqlValue[] | undefined,
    next: () => Promise<T[]>,
  ) => Promise<T[]>
}

/** 只拦截指定 SQL 的测试数据库包装；其余语句原样交给真实适配器。 */
export const wrapDatabase = (db: Database, hooks: DatabaseHooks): Database => ({
  run(sql, parameters) {
    const next = () => db.run(sql, parameters)
    return hooks.run ? hooks.run(sql, parameters, next) : next()
  },
  all<T>(sql: string, parameters?: SqlValue[]) {
    const next = () => db.all<T>(sql, parameters)
    return hooks.all ? hooks.all<T>(sql, parameters, next) : next()
  },
})

export const setNotificationSettings = (
  db: Database,
  overrides: Partial<NotificationSettings> = {},
  at = AUTOMATIC_NOW,
) =>
  appSettings(db).set(
    NOTIFICATION_SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      enabled: true,
      reminderTime: '09:00',
      tzOffset: 0,
      ...overrides,
    }),
    at,
  )

export const createWebhookChannel = async (
  db: Database,
  url = 'https://hooks.example.com/notify',
  enabled = true,
  at = AUTOMATIC_NOW,
): Promise<NotificationChannelRecord> => {
  const key = await getOrCreateNotificationConfigKey(db, at)
  if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
  const encrypted = await encryptNotificationConfig({ url }, key.key)
  return notificationChannels(db).create(
    {
      type: 'webhook',
      name: 'Webhook 渠道',
      config_encrypted: encrypted,
      hint: '****1234',
      enabled,
    },
    at,
  )
}

export const addDomain = (db: Database, name: string, expiresOn: string) =>
  domains(db).create({
    name,
    expires_on: expiresOn,
    notes: null,
    tags: [],
    registered_on: null,
    registrar_site_id: null,
    registrar_account_id: null,
    dns_site_id: null,
    dns_account_id: null,
    is_free: false,
    purchase_amount: null,
    purchase_currency: null,
    renewal_amount: null,
    renewal_currency: null,
  })

export const DIGEST_CONTENT: NotificationContent = {
  title: 'Loom 关键操作',
  lines: ['新建域名 example.test'],
}

export const insertPendingRecord = async (
  db: Database,
  channelId: number,
  eventKey: string,
  createdAt: string,
  nextAttemptAt = createdAt,
  content: NotificationContent = DIGEST_CONTENT,
) => {
  const [record] = await notificationRecords(db).insertMany([
    {
      channel_id: channelId,
      event_type: 'operation',
      event_key: eventKey,
      payload: content,
      next_attempt_at: nextAttemptAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
  ])
  if (!record) throw new Error('record not inserted')
  return record
}

export interface RawTaskLogRow {
  id: number
  task_type: string
  trigger_source: string
  runtime: string
  result: string
  error_code: string | null
  request_id: string | null
  planned_at: string | null
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  steps: string | null
  channels: string | null
  summary: string | null
}

export const listTaskLogRows = (db: Database) =>
  db.all<RawTaskLogRow>('SELECT * FROM task_log ORDER BY id ASC')

export const latestTaskLogRow = async (db: Database): Promise<RawTaskLogRow> => {
  const [row] = await db.all<RawTaskLogRow>('SELECT * FROM task_log ORDER BY id DESC LIMIT 1')
  if (!row) throw new Error('missing task_log row')
  return row
}

export const countTable = async (
  db: Database,
  table: 'task_log' | 'notification_records' | 'operation_log' | 'domains',
): Promise<number> => {
  const rows = await db.all<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
  return rows[0]?.count ?? 0
}

export const countWhere = async (
  db: Database,
  table: 'task_log' | 'notification_records' | 'operation_log',
  where: string,
  parameters: SqlValue[],
): Promise<number> => {
  const rows = await db.all<{ count: number }>(
    `SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`,
    parameters,
  )
  return rows[0]?.count ?? 0
}
