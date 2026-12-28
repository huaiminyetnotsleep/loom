import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { NOTIFICATION_SETTINGS_KEY } from '@loom/contracts/notifications'
import {
  initialTimeZoneSetting,
  parseLegacyOffsetTimeZone,
  parseTimeZoneSetting,
  UTC_TIME_ZONE,
  type EffectiveTimeZone,
  type TimeZoneSetting,
} from '@loom/contracts/time-zone'
import { systemSettingsUpdateSchema, type SystemSettingsDto } from '@loom/contracts/system-settings'
import { zodIssues, type ServiceResult } from '../shared/service-result.js'
import { warnFixed } from '../shared/warn.js'

/** app_settings 中系统时区的固定键：值为规范化 IANA 名称（含 UTC）的 JSON 字符串。 */
export const SYSTEM_TIME_ZONE_KEY = 'system.timezone'

/** 系统时区已存值损坏（非法 JSON 结构或非法时区名）的唯一固定告警，不含原始内容。 */
export const SYSTEM_TIME_ZONE_CORRUPTED_WARNING = 'system_timezone 已存设置损坏，无法读取'

/** 旧通知设置中的 tzOffset 损坏时的唯一固定告警，不含原始内容。 */
export const LEGACY_TIME_ZONE_CORRUPTED_WARNING = 'notifications.settings 中的时区损坏，无法读取'

/** 系统时区读写遇到存储异常时的唯一固定告警，不含异常或数据。 */
export const SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING = 'system_timezone 读写失败'

/** 初始化时附加写入系统时区失败时的唯一固定告警，不含异常或请求内容。 */
export const INITIAL_SYSTEM_TIME_ZONE_WRITE_FAILURE_WARNING = '初始化时写入 system_timezone 失败'

export type SystemTimeZoneFailureError = 'system_timezone_corrupted' | 'system_timezone_unavailable'

export type SystemTimeZoneReadResult<T> =
  { ok: true; value: T } | { ok: false; error: SystemTimeZoneFailureError }

export type SystemSettingsServiceError = 'invalid_request' | SystemTimeZoneFailureError

export type SystemSettingsServiceResult<T> = ServiceResult<T, SystemSettingsServiceError>

export type EffectiveTimeZoneResult = SystemTimeZoneReadResult<EffectiveTimeZone>

export interface SystemSettingsServiceOptions {
  /** 写入 updated_at 使用的当前时间；缺省取系统时钟。 */
  now?: () => Date
}

type LegacyTimeZone =
  { kind: 'none' } | { kind: 'offset'; offsetMinutes: number } | { kind: 'corrupted' }

/** 解析本服务写入的存储值：必须是 JSON 字符串且为合法可写时区；否则视为损坏。 */
const parseStoredTimeZone = (raw: string): TimeZoneSetting | null => {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'string') return null
  return parseTimeZoneSetting(value)
}

/**
 * 解析旧通知设置里真实保存的 tzOffset：只看行本身是否为 JSON 对象及其自身 tzOffset 属性，
 * 不校验其他通知字段（其他字段损坏不影响时区判断）；没有该行或没有自身 tzOffset 视为无旧值；
 * 行不是对象或 tzOffset 不是合法固定偏移视为损坏；偏移不做地区推断。
 */
const parseLegacyNotificationTimeZone = (raw: string | null): LegacyTimeZone => {
  if (raw === null) return { kind: 'none' }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { kind: 'corrupted' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'corrupted' }
  }
  const tzOffsetProperty = Object.getOwnPropertyDescriptor(value, 'tzOffset')
  if (tzOffsetProperty === undefined) return { kind: 'none' }
  const offset = parseLegacyOffsetTimeZone(tzOffsetProperty.value)
  if (offset === null) return { kind: 'corrupted' }
  return { kind: 'offset', offsetMinutes: offset.offsetMinutes }
}

const resolveStoredTimeZone = (raw: string): EffectiveTimeZoneResult => {
  const setting = parseStoredTimeZone(raw)
  if (setting === null) {
    warnFixed(SYSTEM_TIME_ZONE_CORRUPTED_WARNING)
    return { ok: false, error: 'system_timezone_corrupted' }
  }
  return { ok: true, value: setting }
}

const resolveLegacyNotificationTimeZone = (raw: string | null): EffectiveTimeZoneResult => {
  const legacy = parseLegacyNotificationTimeZone(raw)
  if (legacy.kind === 'corrupted') {
    warnFixed(LEGACY_TIME_ZONE_CORRUPTED_WARNING)
    return { ok: false, error: 'system_timezone_corrupted' }
  }
  return {
    ok: true,
    value:
      legacy.kind === 'none'
        ? UTC_TIME_ZONE
        : { kind: 'fixed-offset', offsetMinutes: legacy.offsetMinutes },
  }
}

/** 读取旧通知设置的原始文本；存储异常输出固定告警并返回可辨别错误。 */
async function readLegacyNotificationRaw(
  store: ReturnType<typeof appSettings>,
): Promise<SystemTimeZoneReadResult<string | null>> {
  try {
    return { ok: true, value: await store.get(NOTIFICATION_SETTINGS_KEY) }
  } catch {
    warnFixed(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
    return { ok: false, error: 'system_timezone_unavailable' }
  }
}

/**
 * 从已读取的两行原始值解析生效时区，不再访问数据库；供需要两键同一快照的读取复用。
 * 优先全局键；不存在时只解析传入的旧通知设置原文（含缺失、实际 0、非法值与 JSON null 区分）。
 */
export function resolveEffectiveTimeZoneFromRaw(
  systemRaw: string | null,
  notificationSettingsRaw: string | null,
): EffectiveTimeZoneResult {
  return systemRaw !== null
    ? resolveStoredTimeZone(systemRaw)
    : resolveLegacyNotificationTimeZone(notificationSettingsRaw)
}

/**
 * 统一读取当前生效时区（供路由与后续业务复用，不跨调用缓存）：
 * 1. 全局键 `system.timezone` 存在时只读它，绝不读取通知设置；损坏或存储异常返回错误，
 *    不静默回退、不覆盖、不写入；
 * 2. 全局键不存在时兼容读取旧 `notifications.settings` 中真实保存的合法 tzOffset
 *    （含 0）作为固定分钟偏移；没有旧值则返回 UTC；旧值损坏或存储异常同样返回错误。
 */
export async function readEffectiveTimeZone(db: Database): Promise<EffectiveTimeZoneResult> {
  const store = appSettings(db)
  let raw: string | null
  try {
    raw = await store.get(SYSTEM_TIME_ZONE_KEY)
  } catch {
    warnFixed(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
    return { ok: false, error: 'system_timezone_unavailable' }
  }
  if (raw !== null) return resolveStoredTimeZone(raw)

  const legacyRaw = await readLegacyNotificationRaw(store)
  if (!legacyRaw.ok) return legacyRaw
  return resolveLegacyNotificationTimeZone(legacyRaw.value)
}

/**
 * 旧库通知设置保存时的 tzOffset 策略，避免保存通知让生效时区漂移：
 * - 全局键已存在：`unchanged`，通知设置按原样读写（含 tzOffset），不读取旧通知设置；
 * - 全局键不存在且旧通知设置保存了合法偏移：`preserve-offset`，保存时保留该偏移；
 * - 全局键不存在且没有合法旧偏移（含无 tzOffset 属性）：`preserve-without-offset`，
 *   保存时省略 tzOffset 字段，使兼容读取仍为 UTC 而不是浏览器传入的偏移。
 * 无法确定旧偏移（旧行损坏或 tzOffset 非法）或任一读取失败时返回可辨别错误，
 * 输出固定脱敏告警，不写入任何设置；不依赖通知服务，不修改通知调度。
 */
export type NotificationSaveTzOffsetPolicy =
  | { kind: 'unchanged' }
  | { kind: 'preserve-offset'; offsetMinutes: number }
  | { kind: 'preserve-without-offset' }

export type NotificationSaveTzOffsetPolicyResult =
  SystemTimeZoneReadResult<NotificationSaveTzOffsetPolicy>

export async function notificationSaveTzOffsetPolicy(
  db: Database,
): Promise<NotificationSaveTzOffsetPolicyResult> {
  const store = appSettings(db)
  let systemRaw: string | null
  try {
    systemRaw = await store.get(SYSTEM_TIME_ZONE_KEY)
  } catch {
    warnFixed(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
    return { ok: false, error: 'system_timezone_unavailable' }
  }
  if (systemRaw !== null) return { ok: true, value: { kind: 'unchanged' } }
  const legacyRaw = await readLegacyNotificationRaw(store)
  if (!legacyRaw.ok) return legacyRaw
  const legacy = resolveLegacyNotificationTimeZone(legacyRaw.value)
  if (!legacy.ok) return legacy
  return {
    ok: true,
    value:
      legacy.value.kind === 'fixed-offset'
        ? { kind: 'preserve-offset', offsetMinutes: legacy.value.offsetMinutes }
        : { kind: 'preserve-without-offset' },
  }
}

/**
 * 首次初始化管理员成功后调用：按浏览器时区识别（缺失/异常/非法回退 UTC）并只在全局键
 * 不存在时写入（并发时后到者不覆盖）。附加设置失败只输出固定告警，不影响初始化结果。
 */
export async function applyInitialSystemTimeZone(
  db: Database,
  browserTimeZone: unknown,
  now: () => Date,
): Promise<void> {
  try {
    const setting = initialTimeZoneSetting(browserTimeZone)
    await appSettings(db).insertIfAbsent(
      SYSTEM_TIME_ZONE_KEY,
      JSON.stringify(setting.name),
      now().toISOString(),
    )
  } catch {
    warnFixed(INITIAL_SYSTEM_TIME_ZONE_WRITE_FAILURE_WARNING)
  }
}

/** 系统设置服务：读取生效时区与显式更新全局时区。 */
export function createSystemSettingsService(
  db: Database,
  options: SystemSettingsServiceOptions = {},
) {
  const now = options.now ?? (() => new Date())
  return {
    /** 读取当前生效时区；只读，不写入或修复任何存储值。 */
    async getSettings(): Promise<SystemSettingsServiceResult<SystemSettingsDto>> {
      const result = await readEffectiveTimeZone(db)
      return result.ok
        ? { ok: true, value: { timeZone: result.value } }
        : { ok: false, error: result.error }
    },

    /** 显式保存系统时区：严格校验后写入规范化 IANA 名称；失败不覆盖已有值。 */
    async updateSettings(body: unknown): Promise<SystemSettingsServiceResult<SystemSettingsDto>> {
      const parsed = systemSettingsUpdateSchema.safeParse(body)
      if (!parsed.success) {
        return { ok: false, error: 'invalid_request', issues: zodIssues(parsed.error) }
      }
      const setting = parsed.data.timeZone
      try {
        await appSettings(db).set(
          SYSTEM_TIME_ZONE_KEY,
          JSON.stringify(setting.name),
          now().toISOString(),
        )
      } catch {
        warnFixed(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
        return { ok: false, error: 'system_timezone_unavailable' }
      }
      return { ok: true, value: { timeZone: setting } }
    },
  }
}
