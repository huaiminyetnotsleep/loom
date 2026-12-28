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
