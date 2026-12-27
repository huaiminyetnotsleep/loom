import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_REMINDER_TIME_PATTERN,
  type NotificationCategories,
  type NotificationSettings,
} from '@loom/contracts/notifications'

export type NotificationCategoryKey = keyof NotificationCategories

/** 关键操作通知的四个分类，顺序与页面开关一致。 */
export const NOTIFICATION_CATEGORY_KEYS: readonly NotificationCategoryKey[] = [
  'auth',
  'domains',
  'sites',
  'accounts',
]

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategoryKey, string> = {
  auth: '登录',
  domains: '域名',
  sites: '站点',
  accounts: '账号',
}

/** 提醒设置表单里由用户编辑的字段；tzOffset 与 siteUrl 保存时由浏览器环境补齐。 */
export type NotificationSettingsFormValues = Pick<
  NotificationSettings,
  'enabled' | 'reminderTime' | 'categories'
>

export function initialSettingsFormValues(
  settings: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
): NotificationSettingsFormValues {
  return {
    enabled: settings.enabled,
    reminderTime: settings.reminderTime,
    categories: { ...settings.categories },
  }
}

/** 提醒时间校验：必须是 24 小时制 HH:mm；合法返回 null，否则返回提示文案。 */
export function validateReminderTime(value: string): string | null {
  return NOTIFICATION_REMINDER_TIME_PATTERN.test(value.trim())
    ? null
    : '提醒时间必须是 HH:mm 格式（例如 09:00）'
}

export interface NotificationSettingsSaveContext {
  /** 本地时间相对 UTC 的分钟偏移，东为正（与契约 tzOffset 同口径）。 */
  tzOffset: number
  /** 当前站点的访问地址，后端用它拼接通知里的链接。 */
  siteUrl: string | null
}

/** 保存设置时由浏览器环境补齐的字段。 */
export function settingsClientContext(
  now: Date = new Date(),
  origin?: string | null,
): NotificationSettingsSaveContext {
  const siteUrl =
    origin !== undefined ? origin : typeof window !== 'undefined' ? window.location.origin : null
  return { tzOffset: contractTzOffset(now.getTimezoneOffset()), siteUrl }
}

/**
 * 浏览器 Date#getTimezoneOffset 是「UTC 减本地」的分钟数（东区为负），
 * 契约的 tzOffset 是「本地减 UTC」（东为正），这里取反统一口径。
 */
export function contractTzOffset(jsTimezoneOffsetMinutes: number): number {
  return jsTimezoneOffsetMinutes === 0 ? 0 : -jsTimezoneOffsetMinutes
}

/** 组装 PUT /api/notification-settings 的请求体：补齐 tzOffset 与 siteUrl。 */
export function buildSettingsSaveInput(
  values: NotificationSettingsFormValues,
  context: NotificationSettingsSaveContext,
): NotificationSettings {
  return {
    enabled: values.enabled,
    reminderTime: values.reminderTime.trim(),
    tzOffset: context.tzOffset,
    categories: { ...values.categories },
    siteUrl: context.siteUrl,
  }
}

/** UTC 偏移文案：UTC+8、UTC-5、UTC+5:30；输入为东为正的分钟数。 */
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60)
  const minutes = absolute % 60
  return minutes === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(minutes).padStart(2, '0')}`
}

/** 提醒时间旁的时区说明，例如「按你当前的时区 Asia/Shanghai (UTC+8)」。 */
export function describeBrowserTimeZone(timeZoneName: string, offsetMinutes: number): string {
  return `按你当前的时区 ${timeZoneName} (${formatUtcOffset(offsetMinutes)})`
}

/** 读取浏览器当前时区名与偏移，生成提醒时间旁的说明。 */
export function browserTimezoneNote(now: Date = new Date()): string {
  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
  const timeZoneName = resolved.length > 0 ? resolved : '本地时区'
  return describeBrowserTimeZone(timeZoneName, contractTzOffset(now.getTimezoneOffset()))
}
