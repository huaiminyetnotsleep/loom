import { z } from 'zod'
import {
  OPERATION_LOG_MAX_TZ_OFFSET_MINUTES,
  OPERATION_LOG_MIN_TZ_OFFSET_MINUTES,
} from './operation-logs.js'

/**
 * 通知功能共享契约：渠道类型与配置校验、设置、到期提醒规则、通知记录状态与错误码，
 * 以及接口请求 / 响应形状。服务端与前端共用同一份定义；凭据只存在于配置里，
 * 返回给前端的渠道对象只携带掩码 hint。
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
export function normalizeNotificationTimestamp(value: unknown): string {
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

export const NOTIFICATION_CHANNEL_TYPES = [
  'webhook',
  'telegram',
  'discord',
  'feishu',
  'dingtalk',
] as const
export type NotificationChannelType = (typeof NOTIFICATION_CHANNEL_TYPES)[number]

/** 渠道类型的中文显示名；与 `NOTIFICATION_CHANNEL_TYPES` 一一对应。 */
export const NOTIFICATION_CHANNEL_TYPE_LABELS: Record<NotificationChannelType, string> = {
  webhook: 'Webhook',
  telegram: 'Telegram',
  discord: 'Discord',
  feishu: '飞书',
  dingtalk: '钉钉',
}

/** 是否为契约里的渠道类型。 */
export const isNotificationChannelType = (value: unknown): value is NotificationChannelType =>
  typeof value === 'string' && NOTIFICATION_CHANNEL_TYPES.some((type) => type === value)

/** 渠道数量上限。 */
export const NOTIFICATION_CHANNEL_LIMIT = 20
export const NOTIFICATION_CHANNEL_NAME_MAX_LENGTH = 50
export const NOTIFICATION_URL_MAX_LENGTH = 2048
export const NOTIFICATION_SECRET_MAX_LENGTH = 200

const parseHttpUrl = (value: string): URL | null => {
  if (!/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

const hasUrlCredentials = (url: URL) => url.username.length > 0 || url.password.length > 0

const parseIpv4Octets = (value: string): number[] | null => {
  const parts = value.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    octets.push(octet)
  }
  return octets
}

const isBlockedIpv4 = ([first, second, third, fourth]: number[]): boolean => {
  if (first === 0 && second === 0 && third === 0 && fourth === 0) return true // 0.0.0.0
  if (first === 127) return true // 127.0.0.0/8 回环
  if (first === 169 && second === 254) return true // 169.254.0.0/16 链路本地（含云元数据地址）
  return false
}

const parseIpv6Hextets = (value: string): number[] | null => {
  let text = value.toLowerCase()
  const zoneIndex = text.indexOf('%')
  if (zoneIndex !== -1) text = text.slice(0, zoneIndex)
  if (!text.includes(':')) return null
  const embeddedIpv4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (embeddedIpv4) {
    const octets = parseIpv4Octets(embeddedIpv4[2])
    if (!octets) return null
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    text = `${embeddedIpv4[1]}${high}:${low}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const splitPart = (part: string) => (part.length > 0 ? part.split(':') : [])
  let groups: string[]
  if (halves.length === 2) {
    const left = splitPart(halves[0])
    const right = splitPart(halves[1])
    if (left.length + right.length > 7) return null
    const zeros = Array<string>(8 - left.length - right.length).fill('0')
    groups = [...left, ...zeros, ...right]
  } else {
    groups = splitPart(text)
    if (groups.length !== 8) return null
  }
  const hextets: number[] = []
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    hextets.push(Number.parseInt(group, 16))
  }
  return hextets
}

const isBlockedIpv6 = (hextets: number[]): boolean => {
  if (hextets.every((hextet, index) => (index === 7 ? hextet === 1 : hextet === 0))) return true // ::1
  if (hextets.every((hextet) => hextet === 0)) return true // ::
  if ((hextets[0] & 0xffc0) === 0xfe80) return true // fe80::/10 链路本地
  const embeddedIpv4 = [hextets[6] >> 8, hextets[6] & 0xff, hextets[7] >> 8, hextets[7] & 0xff]
  // IPv4 映射 ::ffff:a.b.c.d 与 IPv4 兼容 ::a.b.c.d 按内嵌 IPv4 判断。
  if (
    hextets.slice(0, 5).every((hextet) => hextet === 0) &&
    (hextets[5] === 0xffff || hextets[5] === 0)
  ) {
    return isBlockedIpv4(embeddedIpv4)
  }
  // IPv4 转换 ::ffff:0:a.b.c.d 同样按内嵌 IPv4 判断。
  if (
    hextets.slice(0, 4).every((hextet) => hextet === 0) &&
    hextets[4] === 0xffff &&
    hextets[5] === 0
  ) {
    return isBlockedIpv4(embeddedIpv4)
  }
  return false
}

/**
 * 通用 Webhook 主机黑名单：拒绝 localhost、回环地址、链路本地地址（含云元数据地址）
 * 与未指定地址；私网地址（10/8、172.16/12、192.168/16 等）放行，允许发往局域网内工具。
 * 接受 URL.hostname 原样（可带 IPv6 方括号或末尾点）。去掉全部末尾点后只认规范点分
 * 四段 IPv4；其余主机若末段标签全是数字（或整个主机只由数字和点组成）也拒绝，
 * 防止 IPv4 简写/十六进制/八进制形式借末尾点绕过归一化。真实域名不会以纯数字标签结尾。
 */
export function isBlockedWebhookHost(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .replace(/\.+$/, '')
  if (normalized.length === 0 || normalized.startsWith('.') || normalized.includes('..'))
    return true
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) return true
  const ipv6 = parseIpv6Hextets(normalized)
  if (ipv6) return isBlockedIpv6(ipv6)
  // 含冒号但不是合法 IPv6 的主机名同样拒绝。
  if (normalized.includes(':')) return true
  const ipv4 = parseIpv4Octets(normalized)
  if (ipv4) return isBlockedIpv4(ipv4)
  const lastLabel = normalized.slice(normalized.lastIndexOf('.') + 1)
  if (/^\d+$/.test(lastLabel) || /^[\d.]+$/.test(normalized)) return true
  return false
}

const webhookUrlSchema = z
  .string()
  .trim()
  .max(NOTIFICATION_URL_MAX_LENGTH, `Webhook 地址最多 ${NOTIFICATION_URL_MAX_LENGTH} 个字符`)
  .superRefine((value, ctx) => {
    const url = parseHttpUrl(value)
    if (!url) {
      ctx.addIssue({
        code: 'custom',
        message: 'Webhook 地址必须是 http:// 或 https:// 开头的完整网址',
      })
      return
    }
    if (hasUrlCredentials(url)) {
      ctx.addIssue({ code: 'custom', message: 'Webhook 地址不能包含用户名或密码' })
      return
    }
    if (isBlockedWebhookHost(url.hostname)) {
      ctx.addIssue({ code: 'custom', message: 'Webhook 地址不能指向本机、回环或链路本地主机' })
    }
  })

const siteUrlValueSchema = z
  .string()
  .max(NOTIFICATION_URL_MAX_LENGTH, `站点地址最多 ${NOTIFICATION_URL_MAX_LENGTH} 个字符`)
  .superRefine((value, ctx) => {
    const url = parseHttpUrl(value)
    if (!url || hasUrlCredentials(url)) {
      ctx.addIssue({
        code: 'custom',
        message: '站点地址必须是 http:// 或 https:// 开头的完整网址，且不能包含用户名或密码',
      })
    }
  })

const secretStringSchema = z
  .string()
  .trim()
  .max(NOTIFICATION_SECRET_MAX_LENGTH, `密钥最多 ${NOTIFICATION_SECRET_MAX_LENGTH} 个字符`)

const optionalSecretSchema = <T extends z.ZodType<string>>(schema: T) =>
  schema.transform((value) => (value.length > 0 ? value : undefined)).optional()

const notificationSecretSchema = optionalSecretSchema(secretStringSchema)

const STANDARD_WEBHOOK_SECRET_PREFIX = 'whsec_'
const WEBHOOK_SECRET_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
export const INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE =
  '以 whsec_ 开头的签名密钥，后面必须是 Base64 编码的内容'

/**
 * 解析 Standard Webhooks 签名密钥：`whsec_` 前缀后为严格 base64 编码的原始字节；
 * 无前缀时直接使用 UTF-8 文本。前缀后 base64 非法或解码为空时返回 null。
 * 契约校验、渠道保存和发送适配器共用这一份判定。
 */
export function resolveStandardWebhookSecret(secret: string): Uint8Array | null {
  if (!secret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)) return new TextEncoder().encode(secret)
  const encoded = secret.slice(STANDARD_WEBHOOK_SECRET_PREFIX.length)
  if (encoded.length % 4 !== 0 || !WEBHOOK_SECRET_BASE64_PATTERN.test(encoded)) return null
  let binary: string
  try {
    binary = atob(encoded)
  } catch {
    return null
  }
  if (binary.length === 0) return null
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

const webhookSecretSchema = optionalSecretSchema(
  secretStringSchema.superRefine((value, ctx) => {
    if (
      value.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX) &&
      resolveStandardWebhookSecret(value) === null
    ) {
      ctx.addIssue({ code: 'custom', message: INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE })
    }
  }),
)

const officialWebhookUrlSchema = (
  label: string,
  hosts: readonly string[],
  validate: (url: URL, value: string) => boolean,
) =>
  z
    .string()
    .trim()
    .max(NOTIFICATION_URL_MAX_LENGTH, `${label} 地址最多 ${NOTIFICATION_URL_MAX_LENGTH} 个字符`)
    .superRefine((value, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: 'custom', message })
      if (!/^https:\/\//i.test(value) || /\s/.test(value)) {
        issue(`${label} 地址必须是 https:// 开头的完整网址`)
        return
      }
      let url: URL
      try {
        url = new URL(value)
      } catch {
        issue(`${label} 地址格式无效`)
        return
      }
      if (
        url.protocol !== 'https:' ||
        hasUrlCredentials(url) ||
        url.port !== '' ||
        !hosts.includes(url.hostname) ||
        !validate(url, value)
      ) {
        issue(`${label} 地址格式无效`)
      }
    })

const hasNoQueryOrHash = (url: URL, value: string) =>
  url.search === '' && url.hash === '' && !value.includes('?') && !value.includes('#')

const discordWebhookUrlSchema = officialWebhookUrlSchema(
  'Discord Webhook',
  ['discord.com'],
  (url, value) =>
    hasNoQueryOrHash(url, value) &&
    /^\/api\/webhooks\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.pathname),
)

const feishuWebhookUrlSchema = officialWebhookUrlSchema(
  '飞书 Webhook',
  ['open.feishu.cn', 'open.larksuite.com'],
  (url, value) =>
    hasNoQueryOrHash(url, value) &&
    /^\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9-]{16,64}$/.test(url.pathname),
)

const dingtalkWebhookUrlSchema = officialWebhookUrlSchema(
  '钉钉 Webhook',
  ['oapi.dingtalk.com'],
  (url, value) =>
    url.pathname === '/robot/send' &&
    !value.includes('#') &&
    /^\?access_token=[A-Za-z0-9]{16,128}$/.test(url.search),
)

const telegramBotTokenSchema = z
  .string()
  .trim()
  .max(512, 'Bot Token 最多 512 个字符')
  .regex(/^\d+:[A-Za-z0-9_-]+$/, 'Bot Token 格式无效')

const telegramChatIdSchema = z
  .string()
  .trim()
  .max(64, 'Chat ID 最多 64 个字符')
  .regex(/^-?\d+$/, 'Chat ID 只能包含数字，可带负号')

const webhookConfigSchema = z.strictObject({
  url: webhookUrlSchema,
  secret: webhookSecretSchema,
})

const telegramConfigSchema = z.strictObject({
  botToken: telegramBotTokenSchema,
  chatId: telegramChatIdSchema,
})

const discordConfigSchema = z.strictObject({
  webhookUrl: discordWebhookUrlSchema,
})

const feishuConfigSchema = z.strictObject({
  webhookUrl: feishuWebhookUrlSchema,
  secret: notificationSecretSchema,
})

const dingtalkConfigSchema = z.strictObject({
  webhookUrl: dingtalkWebhookUrlSchema,
  secret: notificationSecretSchema,
})

export const NOTIFICATION_CHANNEL_CONFIG_SCHEMAS = {
  webhook: webhookConfigSchema,
  telegram: telegramConfigSchema,
  discord: discordConfigSchema,
  feishu: feishuConfigSchema,
  dingtalk: dingtalkConfigSchema,
} as const

/** 各渠道类型的配置形状（凭据字段在落库前整体加密，这里只负责形状与校验）。 */
export interface NotificationChannelConfigByType {
  webhook: z.infer<typeof webhookConfigSchema>
  telegram: z.infer<typeof telegramConfigSchema>
  discord: z.infer<typeof discordConfigSchema>
  feishu: z.infer<typeof feishuConfigSchema>
  dingtalk: z.infer<typeof dingtalkConfigSchema>
}
export type NotificationChannelConfig = NotificationChannelConfigByType[NotificationChannelType]

export type NotificationChannelTypedConfig = {
  [K in NotificationChannelType]: { type: K; config: NotificationChannelConfigByType[K] }
}[NotificationChannelType]

/** 按渠道类型取对应的配置校验 schema。 */
const notificationChannelConfigSchema = (type: NotificationChannelType) =>
  NOTIFICATION_CHANNEL_CONFIG_SCHEMAS[type]

/** 按渠道类型校验配置；问题路径统一带 `config.` 前缀，与接口错误明细一致。 */
export const parseNotificationChannelConfig = (type: NotificationChannelType, input: unknown) => {
  const parsed = z
    .strictObject({ config: notificationChannelConfigSchema(type) })
    .safeParse({ config: input })
  return parsed.success ? { success: true as const, data: parsed.data.config } : parsed
}

/** 配置校验明细的最小形状，与 zod issue 结构兼容。 */
export interface NotificationChannelConfigIssue {
  code?: string
  keys?: readonly string[]
  path: readonly PropertyKey[]
  message: string
}

export type NotificationTypedConfigParseResult =
  | { ok: true; value: NotificationChannelTypedConfig }
  | { ok: false; issues: readonly NotificationChannelConfigIssue[] }

/** 按渠道类型校验配置，并把结果收窄为带类型标签的配置对象。 */
export function parseTypedNotificationChannelConfig(
  type: NotificationChannelType,
  input: unknown,
): NotificationTypedConfigParseResult {
  switch (type) {
    case 'webhook': {
      const parsed = webhookConfigSchema.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: parsed.error.issues }
    }
    case 'telegram': {
      const parsed = telegramConfigSchema.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: parsed.error.issues }
    }
    case 'discord': {
      const parsed = discordConfigSchema.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: parsed.error.issues }
    }
    case 'feishu': {
      const parsed = feishuConfigSchema.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: parsed.error.issues }
    }
    case 'dingtalk': {
      const parsed = dingtalkConfigSchema.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: parsed.error.issues }
    }
  }
}

const channelNameSchema = z
  .string()
  .trim()
  .min(1, '渠道名称不能为空')
  .max(
    NOTIFICATION_CHANNEL_NAME_MAX_LENGTH,
    `渠道名称最多 ${NOTIFICATION_CHANNEL_NAME_MAX_LENGTH} 个字符`,
  )

const channelCommonFields = {
  name: channelNameSchema,
  enabled: z.boolean().default(true),
}

/** 新建渠道请求体：type 与 config 按封闭联合匹配，enabled 缺省为 true。 */
export const notificationChannelCreateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('webhook'), ...channelCommonFields, config: webhookConfigSchema }),
  z.object({ type: z.literal('telegram'), ...channelCommonFields, config: telegramConfigSchema }),
  z.object({ type: z.literal('discord'), ...channelCommonFields, config: discordConfigSchema }),
  z.object({ type: z.literal('feishu'), ...channelCommonFields, config: feishuConfigSchema }),
  z.object({ type: z.literal('dingtalk'), ...channelCommonFields, config: dingtalkConfigSchema }),
])
export type NotificationChannelCreateInput = z.infer<typeof notificationChannelCreateSchema>

/**
 * 更新渠道请求体，至少提供一个字段。请求体不带渠道类型，config 的具体形状由服务层按
 * 原渠道类型调用 `parseNotificationChannelConfig` 完成；带了 config 就必须是对象并
 * 整体替换，不带则保留原来的配置（null、数组等非对象一律拒绝）。
 */
export const notificationChannelPatchSchema = z
  .object({
    name: channelNameSchema.optional(),
    enabled: z.boolean().optional(),
    config: z.looseObject({}).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined || value.enabled !== undefined || value.config !== undefined,
    '至少提供一个字段',
  )
export type NotificationChannelPatch = z.infer<typeof notificationChannelPatchSchema>

/** 保存前测试渠道的请求体：只带类型与配置，不落库。 */
export const notificationChannelTestRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('webhook'), config: webhookConfigSchema }),
  z.object({ type: z.literal('telegram'), config: telegramConfigSchema }),
  z.object({ type: z.literal('discord'), config: discordConfigSchema }),
  z.object({ type: z.literal('feishu'), config: feishuConfigSchema }),
  z.object({ type: z.literal('dingtalk'), config: dingtalkConfigSchema }),
])
export type NotificationChannelTestRequest = z.infer<typeof notificationChannelTestRequestSchema>

/** 掩码只保留某个凭据的最后 4 位；凭据不超过 8 位时全部隐藏，避免短地址露出大半。 */
const maskTail = (value: string) => (value.length > 8 ? `****${value.slice(-4)}` : '****')

/**
 * 生成渠道对象的掩码 hint：只含主凭据（Webhook / Bot Token / 渠道 Webhook 地址）的最后 4 位，
 * 不包含完整地址或其它配置内容。
 */
export function notificationChannelHint({ type, config }: NotificationChannelTypedConfig): string {
  switch (type) {
    case 'webhook':
      return maskTail(config.url)
    case 'telegram':
      return maskTail(config.botToken)
    case 'discord':
      return maskTail(config.webhookUrl)
    case 'feishu':
      return maskTail(config.webhookUrl)
    case 'dingtalk':
      return maskTail(config.webhookUrl)
  }
}

// ---------------------------------------------------------------------------
// 通知设置
// ---------------------------------------------------------------------------

/** app_settings 中通知设置的固定键；系统时区兼容读取与通知服务共用。 */
export const NOTIFICATION_SETTINGS_KEY = 'notifications.settings'

/**
 * 提醒时刻（本地时间）格式 HH:mm；默认每天 09:00。
 * 界面按整点 00:00–23:00 选择；接口仍接受任意合法分钟值，兼容旧库和旧客户端。
 */
export const NOTIFICATION_REMINDER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const reminderTimeSchema = z
  .string()
  .trim()
  .regex(NOTIFICATION_REMINDER_TIME_PATTERN, '提醒时间必须是 HH:mm 格式')
  .default('09:00')

/** 与操作日志的 tzOffset 同一口径：本地时间相对 UTC 的分钟偏移，东为正，-840..840。 */
const tzOffsetSchema = z
  .number()
  .int('时区偏移必须是整数')
  .min(OPERATION_LOG_MIN_TZ_OFFSET_MINUTES, '时区偏移超出范围')
  .max(OPERATION_LOG_MAX_TZ_OFFSET_MINUTES, '时区偏移超出范围')
  .default(0)

/** 关键操作通知的四个分类开关，缺省全开。 */
export const notificationCategoriesSchema = z.object({
  auth: z.boolean().default(true),
  domains: z.boolean().default(true),
  sites: z.boolean().default(true),
  accounts: z.boolean().default(true),
})
export type NotificationCategories = z.infer<typeof notificationCategoriesSchema>

const defaultCategories = (): NotificationCategories => ({
  auth: true,
  domains: true,
  sites: true,
  accounts: true,
})

/** 可空的 Loom 访问地址：缺省、null、空白字符串都归一化为 null。 */
const siteUrlSchema = z
  .string()
  .nullish()
  .transform((value) => {
    const trimmed = value?.trim()
    return trimmed && trimmed.length > 0 ? trimmed : null
  })
  .pipe(z.union([z.null(), siteUrlValueSchema]))

/** 通知设置对象；缺省字段按默认值补齐（总开关关闭、09:00、UTC、四个分类全开、无站点地址）。 */
export const notificationSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  reminderTime: reminderTimeSchema,
  tzOffset: tzOffsetSchema,
  categories: notificationCategoriesSchema.default(defaultCategories),
  siteUrl: siteUrlSchema,
})
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>

/**
 * PUT /api/notification-settings 的请求体：时区由系统设置决定，新客户端不再发送 tzOffset；
 * 仍兼容旧客户端提交合法的 tzOffset，服务端按保存策略决定是否保留到旧数据中。
 */
export type NotificationSettingsUpdateInput = Omit<NotificationSettings, 'tzOffset'> & {
  tzOffset?: number
}

/** 数据库里没有设置记录或记录为空时使用的默认设置。 */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  reminderTime: '09:00',
  tzOffset: 0,
  categories: defaultCategories(),
  siteUrl: null,
}

/**
 * 带默认值解析设置：接受已解析的对象或数据库里的 JSON 文本；null / undefined 视为
 * 空对象，返回默认设置；字段非法时照常抛错，不静默降级。
 */
export function parseNotificationSettings(input: unknown): NotificationSettings {
  const value = typeof input === 'string' ? JSON.parse(input) : input
  return notificationSettingsSchema.parse(value ?? {})
}

// ---------------------------------------------------------------------------
// 到期提醒规则
// ---------------------------------------------------------------------------

/** 剩余天数等于这些值时各提醒一次。 */
export const EXPIRY_REMINDER_MILESTONE_DAYS = [30, 14] as const

/** 剩余天数在 [-7, 7] 内（含两端）时每天提醒；过期超过 7 天不再提醒。 */
export const EXPIRY_REMINDER_DAILY_WINDOW_DAYS = 7

/**
 * 判断剩余天数为 daysLeft 的域名当天是否需要出现在到期提醒里。
 * daysLeft 与域名页「剩余天数」同一口径，用 `@loom/contracts/domains` 的
 * `daysUntilExpiry` 计算：到期当天为 0，过期为负数，按 UTC 日历日计算。
 */
export function shouldRemindExpiry(daysLeft: number): boolean {
  if (!Number.isInteger(daysLeft)) return false
  if ((EXPIRY_REMINDER_MILESTONE_DAYS as readonly number[]).includes(daysLeft)) return true
  return (
    daysLeft >= -EXPIRY_REMINDER_DAILY_WINDOW_DAYS && daysLeft <= EXPIRY_REMINDER_DAILY_WINDOW_DAYS
  )
}

// ---------------------------------------------------------------------------
// 通知记录
// ---------------------------------------------------------------------------

export const NOTIFICATION_STATUSES = [
  'pending',
  'sending',
  'sent',
  'failed',
  'expired',
  'cancelled',
] as const
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number]

export const NOTIFICATION_EVENT_TYPES = ['domain_expiry_digest', 'operation'] as const
export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number]

/** 存进 last_error 的错误码（封闭枚举），不保存对方原始响应。 */
export const NOTIFICATION_ERROR_CODES = [
  'invalid_config',
  'rejected',
  'rate_limited',
  'timeout',
  'network',
  'http_error',
  'unknown',
] as const
export type NotificationErrorCode = (typeof NOTIFICATION_ERROR_CODES)[number]

/** 已拼好的通知文字，不含任何凭据。 */
export const notificationContentSchema = z.strictObject({
  title: z.string().trim().min(1, '通知标题不能为空').max(200, '通知标题最多 200 个字符'),
  lines: z.array(z.string().max(1000, '单行内容最多 1000 个字符')).max(200, '通知最多 200 行'),
  url: siteUrlValueSchema.optional(),
})
export type NotificationContent = z.infer<typeof notificationContentSchema>

/** 单条记录最多尝试发送的次数；修改该常量须同时修改迁移 0031 的 attempts CHECK 上限。 */
export const NOTIFICATION_MAX_ATTEMPTS = 5
/** 通知从创建起超过该时长仍未发出即视为过期。 */
export const NOTIFICATION_TTL_MS = 24 * 60 * 60 * 1000
/** sending 状态超过该时长视为派发器卡住，可释放回 pending。 */
export const NOTIFICATION_STUCK_MS = 5 * 60 * 1000
/** 第 n 次失败（1 起）后等待的时长：依次 1、2、4、8 小时；第 5 次失败即永久失败。 */
export const NOTIFICATION_RETRY_DELAYS_MS = [
  60 * 60 * 1000,
  2 * 60 * 60 * 1000,
  4 * 60 * 60 * 1000,
  8 * 60 * 60 * 1000,
] as const

// ---------------------------------------------------------------------------
// 接口形状
// ---------------------------------------------------------------------------
//
// GET    /api/notification-settings             → NotificationSettings
// PUT    /api/notification-settings             请求体 NotificationSettings → NotificationSettings
// GET    /api/notification-channels             → NotificationChannelListDto
// POST   /api/notification-channels             请求体 NotificationChannelCreateInput → NotificationChannelDto
// PATCH  /api/notification-channels/:id        请求体 NotificationChannelPatch → NotificationChannelDto
// DELETE /api/notification-channels/:id         → 无内容
// POST   /api/notification-channels/test        请求体 NotificationChannelTestRequest → NotificationChannelTestResultDto
//
// 业务错误码（错误响应外层沿用 createFailure 的 { error, details? } 约定）：
export const NOTIFICATION_BUSINESS_ERROR_CODES = [
  'channel_not_found',
  'channel_limit_reached',
  'invalid_request',
] as const
export type NotificationBusinessErrorCode = (typeof NOTIFICATION_BUSINESS_ERROR_CODES)[number]

/** 渠道最近一条通知记录的概要。 */
export interface NotificationLastDeliveryDto {
  status: NotificationStatus
  /** 最近一条记录最后一次状态变化的时间（ISO UTC）。 */
  at: string
  error: NotificationErrorCode | null
}

/** 返回给前端的渠道对象：不含任何凭据，只有掩码 hint。 */
export interface NotificationChannelDto {
  id: number
  type: NotificationChannelType
  name: string
  enabled: boolean
  hint: string
  lastDelivery: NotificationLastDeliveryDto | null
  createdAt: string
  updatedAt: string
}

export interface NotificationChannelListDto {
  channels: NotificationChannelDto[]
}

export type NotificationChannelTestResultDto =
  { ok: true } | { ok: false; error: NotificationErrorCode }
