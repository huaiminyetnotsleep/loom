import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_REMINDER_TIME_PATTERN,
  type NotificationCategories,
  type NotificationSettings,
  type NotificationSettingsUpdateInput,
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

/** 提醒设置表单里由用户编辑的字段；siteUrl 保存时由浏览器环境补齐，tzOffset 不再由浏览器发送。 */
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

/** 界面提供的整点选项：00:00 到 23:00，每小时一个。 */
export const NOTIFICATION_REMINDER_HOUR_OPTIONS: readonly string[] = Array.from(
  { length: 24 },
  (_, hour) => `${String(hour).padStart(2, '0')}:00`,
)

/** 旧版分钟值在界面上的标注后缀。 */
export const LEGACY_REMINDER_TIME_SUFFIX = '（旧版时间）'

/** 合法的非整点分钟值（旧库或旧客户端保存的 HH:mm），界面不自动舍入。 */
export function isLegacyReminderTime(value: string): boolean {
  const trimmed = value.trim()
  return (
    validateReminderTime(trimmed) === null && !NOTIFICATION_REMINDER_HOUR_OPTIONS.includes(trimmed)
  )
}

/** 提醒时间在触发器与选项里的显示文案；旧版分钟值保留原值并标注。 */
export function reminderTimeLabel(value: string): string {
  const trimmed = value.trim()
  return isLegacyReminderTime(trimmed) ? `${trimmed}${LEGACY_REMINDER_TIME_SUFFIX}` : trimmed
}

export interface ReminderTimeOption {
  value: string
  label: string
}

/**
 * 提醒时间下拉选项：24 个整点，另把已保存的旧版分钟值（如 09:15）作为兼容选项放在最前，
 * 让它能原样显示、保留或改选整点，不由界面自动舍入。
 */
export function reminderTimeOptions(savedReminderTime?: string | null): ReminderTimeOption[] {
  const options: ReminderTimeOption[] = NOTIFICATION_REMINDER_HOUR_OPTIONS.map((value) => ({
    value,
    label: value,
  }))
  if (savedReminderTime && isLegacyReminderTime(savedReminderTime)) {
    const legacy = savedReminderTime.trim()
    options.unshift({ value: legacy, label: reminderTimeLabel(legacy) })
  }
  return options
}

export interface NotificationSettingsSaveContext {
  /** 当前站点的访问地址，后端用它拼接通知里的链接。 */
  siteUrl: string | null
}

/** 保存设置时由浏览器环境补齐的字段；不再读取或发送浏览器时区偏移。 */
export function settingsClientContext(origin?: string | null): NotificationSettingsSaveContext {
  const siteUrl =
    origin !== undefined ? origin : typeof window !== 'undefined' ? window.location.origin : null
  return { siteUrl }
}

/** 组装 PUT /api/notification-settings 的请求体：只带提醒设置与 siteUrl，不发送 tzOffset。 */
export function buildSettingsSaveInput(
  values: NotificationSettingsFormValues,
  context: NotificationSettingsSaveContext,
): NotificationSettingsUpdateInput {
  return {
    enabled: values.enabled,
    reminderTime: values.reminderTime.trim(),
    categories: { ...values.categories },
    siteUrl: context.siteUrl,
  }
}
