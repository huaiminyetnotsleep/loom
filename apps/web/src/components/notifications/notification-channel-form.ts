import {
  NOTIFICATION_CHANNEL_NAME_MAX_LENGTH,
  NOTIFICATION_SECRET_MAX_LENGTH,
  NOTIFICATION_URL_MAX_LENGTH,
  parseNotificationChannelConfig,
  type NotificationChannelConfigByType,
  type NotificationChannelCreateInput,
  type NotificationChannelDto,
  type NotificationChannelPatch,
  type NotificationChannelTestRequest,
  type NotificationChannelType,
} from '@loom/contracts/notifications'
import { ApiError } from '@/api/client'
import { describeNotificationError } from './notification-errors'

/** 各渠道类型的配置字段（不含公共的名称字段）。 */
export type NotificationChannelConfigField = 'url' | 'secret' | 'botToken' | 'chatId' | 'webhookUrl'

export type NotificationChannelFormField = 'name' | NotificationChannelConfigField

/** 弹窗表单的完整草稿；各类型只读取自己用到的字段，切换类型时清空配置字段。 */
export interface NotificationChannelFormValues {
  name: string
  url: string
  secret: string
  botToken: string
  chatId: string
  webhookUrl: string
}

export type NotificationChannelFormErrors = Partial<Record<NotificationChannelFormField, string>>

export interface NotificationChannelFieldDef {
  key: NotificationChannelConfigField
  label: string
  placeholder: string
  /** 敏感字段用 PasswordInput 渲染，默认掩码、可切换明文。 */
  sensitive?: boolean
  maxLength: number
  inputMode?: 'url'
}

/** 各渠道类型在弹窗里的配置字段与标签；顺序即页面上的字段顺序。 */
export const CHANNEL_CONFIG_FIELDS: Record<
  NotificationChannelType,
  readonly NotificationChannelFieldDef[]
> = {
  webhook: [
    {
      key: 'url',
      label: '接收地址',
      placeholder: 'https://example.com/webhook',
      maxLength: NOTIFICATION_URL_MAX_LENGTH,
      inputMode: 'url',
    },
    {
      key: 'secret',
      label: '签名密钥（选填）',
      placeholder: '选填，用于签名校验',
      sensitive: true,
      maxLength: NOTIFICATION_SECRET_MAX_LENGTH,
    },
  ],
  telegram: [
    {
      key: 'botToken',
      label: 'Bot Token',
      placeholder: '123456789:AA...',
      sensitive: true,
      maxLength: 512,
    },
    {
      key: 'chatId',
      label: 'Chat ID',
      placeholder: '例如 123456789 或 -1001234567890',
      maxLength: 64,
    },
  ],
  discord: [
    {
      key: 'webhookUrl',
      label: 'Webhook 地址',
      placeholder: 'https://discord.com/api/webhooks/...',
      maxLength: NOTIFICATION_URL_MAX_LENGTH,
      inputMode: 'url',
    },
  ],
  feishu: [
    {
      key: 'webhookUrl',
      label: 'Webhook 地址',
      placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
      maxLength: NOTIFICATION_URL_MAX_LENGTH,
      inputMode: 'url',
    },
    {
      key: 'secret',
      label: '签名密钥（选填）',
      placeholder: '选填，开启签名校验时填写',
      sensitive: true,
      maxLength: NOTIFICATION_SECRET_MAX_LENGTH,
    },
  ],
  dingtalk: [
    {
      key: 'webhookUrl',
      label: 'Webhook 地址',
      placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=...',
      maxLength: NOTIFICATION_URL_MAX_LENGTH,
      inputMode: 'url',
    },
    {
      key: 'secret',
      label: '加签密钥（选填）',
      placeholder: '选填，SEC 开头的加签密钥',
      sensitive: true,
      maxLength: NOTIFICATION_SECRET_MAX_LENGTH,
    },
  ],
}

/** 各渠道类型的获取步骤说明；Webhook 无需额外说明。 */
export const CHANNEL_TYPE_GUIDES: Record<NotificationChannelType, readonly string[]> = {
  webhook: [],
  telegram: [
    '在 Telegram 里找 @BotFather 发送 /newbot，按提示创建机器人并复制得到的 token。',
    '用你自己或目标群给这个 bot 发一条消息。',
    '在浏览器打开 https://api.telegram.org/bot<你的 token>/getUpdates，在返回的 JSON 里找 result[].message.chat.id。',
  ],
  discord: ['在 Discord 服务器设置 → 整合 → Webhook → 新建 Webhook → 复制 Webhook URL。'],
  feishu: [
    '在群设置 → 群机器人 → 添加机器人 → 自定义机器人，复制 Webhook 地址。',
    '安全设置如果选了「自定义关键词」，消息里不会带关键词、会发送失败；建议选「签名校验」并把密钥填在这里，或者都不选。',
  ],
  dingtalk: [
    '在群设置 → 智能群助手 → 添加机器人 → 自定义机器人，复制 Webhook 地址。',
    '安全设置建议只选「加签」并把密钥填在这里，不要选「自定义关键词」。',
  ],
}

/** 空表单草稿：名称与全部配置字段都为空字符串。 */
export function emptyChannelFormValues(): NotificationChannelFormValues {
  return {
    name: '',
    url: '',
    secret: '',
    botToken: '',
    chatId: '',
    webhookUrl: '',
  }
}

const channelFormWithName = (name: string): NotificationChannelFormValues => ({
  ...emptyChannelFormValues(),
  name,
})

/** 编辑时的初始草稿：只回填名称，凭据不回显（也不进入表单值）。 */
export function initialChannelFormValues(
  channel?: NotificationChannelDto | null,
): NotificationChannelFormValues {
  return channelFormWithName(channel?.name ?? '')
}

/** 切换渠道类型时保留名称、清空配置字段，避免把上一类型的输入带到新类型。 */
export function withChannelTypeChanged(
  values: NotificationChannelFormValues,
): NotificationChannelFormValues {
  return channelFormWithName(values.name)
}

/** 各渠道类型必填配置字段为空时的提示。 */
const REQUIRED_CONFIG_MESSAGES: Record<
  NotificationChannelType,
  Partial<Record<NotificationChannelConfigField, string>>
> = {
  webhook: { url: '请输入接收地址' },
  telegram: { botToken: '请输入 Bot Token', chatId: '请输入 Chat ID' },
  discord: { webhookUrl: '请输入Discord Webhook 地址' },
  feishu: { webhookUrl: '请输入飞书 Webhook 地址' },
  dingtalk: { webhookUrl: '请输入钉钉 Webhook 地址' },
}

/** 校验渠道配置字段（不含名称）；规则与文案直接复用契约的配置校验。 */
export function validateChannelConfig(
  type: NotificationChannelType,
  values: NotificationChannelFormValues,
): NotificationChannelFormErrors {
  const errors: NotificationChannelFormErrors = {}
  const required = REQUIRED_CONFIG_MESSAGES[type]
  const parsed = parseNotificationChannelConfig(type, buildChannelConfig(type, values))
  for (const field of CHANNEL_CONFIG_FIELDS[type]) {
    const requiredMessage = required[field.key]
    if (requiredMessage !== undefined && values[field.key].trim().length === 0) {
      errors[field.key] = requiredMessage
      continue
    }
    if (parsed.success) continue
    const issue = parsed.error.issues.find(
      (candidate) => candidate.path[0] === 'config' && candidate.path[1] === field.key,
    )
    if (issue !== undefined) errors[field.key] = issue.message
  }
  return errors
}

/**
 * 校验整个渠道表单：名称始终必填；新建或展开「更换配置」时还校验该类型的配置字段，
 * 编辑但未展开更换配置时只校验名称。
 */
export function validateChannelForm(
  type: NotificationChannelType,
  values: NotificationChannelFormValues,
  { requireConfig = true }: { requireConfig?: boolean } = {},
): NotificationChannelFormErrors {
  const trimmedName = values.name.trim()
  let nameError: string | null = null
  if (trimmedName.length === 0) nameError = '请输入渠道名称'
  else if (trimmedName.length > NOTIFICATION_CHANNEL_NAME_MAX_LENGTH)
    nameError = `渠道名称最多 ${NOTIFICATION_CHANNEL_NAME_MAX_LENGTH} 个字符`
  const nameErrors: NotificationChannelFormErrors = nameError ? { name: nameError } : {}
  if (!requireConfig) return nameErrors
  return { ...nameErrors, ...validateChannelConfig(type, values) }
}

/** 按页面字段顺序找出第一个出错的字段，用于聚焦。 */
export function firstChannelFormErrorField(
  type: NotificationChannelType | null,
  errors: NotificationChannelFormErrors,
): NotificationChannelFormField | null {
  if (errors.name) return 'name'
  if (!type) return null
  return firstChannelConfigErrorField(type, errors)
}

/** 按该类型的配置字段顺序找出第一个出错字段（保存前测试时只校验配置）。 */
export function firstChannelConfigErrorField(
  type: NotificationChannelType,
  errors: NotificationChannelFormErrors,
): NotificationChannelConfigField | null {
  return CHANNEL_CONFIG_FIELDS[type].find((field) => errors[field.key])?.key ?? null
}

/** 当前表单里实际显示的字段：名称始终显示，配置字段仅在展开且已选类型时按类型显示。 */
export function visibleChannelFormFields(
  type: NotificationChannelType | null,
  configVisible: boolean,
): NotificationChannelFormField[] {
  if (!configVisible || type === null) return ['name']
  return ['name', ...CHANNEL_CONFIG_FIELDS[type].map((field) => field.key)]
}

const CHANNEL_FORM_FIELD_PATHS: readonly NotificationChannelFormField[] = [
  'name',
  'url',
  'secret',
  'botToken',
  'chatId',
  'webhookUrl',
]

/** 服务端 details[].path 可能是顶层字段名，也可能是 config.<字段>。 */
function channelFormFieldForPath(path: string): NotificationChannelFormField | null {
  const normalized = path.startsWith('config.') ? path.slice('config.'.length) : path
  return CHANNEL_FORM_FIELD_PATHS.find((field) => field === normalized) ?? null
}

export interface NotificationChannelFormErrorSplit {
  /** 能对应到表单字段的服务端错误文案；同字段多条取第一条。 */
  fields: NotificationChannelFormErrors
  /** 无法归位到字段时的整体提示；全部归位时为 null。 */
  message: string | null
}

/**
 * 保存/发送测试失败的归位：400 invalid_request 的 details 只按 path 归位到当前可见字段，
 * 有任一条无法对应或对应到不可见字段时同时给出整体提示；其余错误沿用原有的整体文案规则。
 */
export function splitChannelFormError(
  error: unknown,
  fallbackPrefix: string,
  visibleFields: readonly NotificationChannelFormField[],
): NotificationChannelFormErrorSplit {
  if (error instanceof ApiError && error.code === 'invalid_request' && error.details?.length) {
    const fields: NotificationChannelFormErrors = {}
    let unmatched = false
    for (const { path, message } of error.details) {
      const field = channelFormFieldForPath(path)
      if (field === null || !visibleFields.includes(field)) {
        unmatched = true
        continue
      }
      if (fields[field] === undefined) fields[field] = message
    }
    return {
      fields,
      message: unmatched ? describeNotificationError(error, fallbackPrefix) : null,
    }
  }
  return { fields: {}, message: describeNotificationError(error, fallbackPrefix) }
}

const optionalSecret = (value: string): string | undefined => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function webhookConfig(
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType['webhook'] {
  const url = values.url.trim()
  const secret = optionalSecret(values.secret)
  return secret === undefined ? { url } : { url, secret }
}

function telegramConfig(
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType['telegram'] {
  return { botToken: values.botToken.trim(), chatId: values.chatId.trim() }
}

function discordConfig(
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType['discord'] {
  return { webhookUrl: values.webhookUrl.trim() }
}

function feishuConfig(
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType['feishu'] {
  const webhookUrl = values.webhookUrl.trim()
  const secret = optionalSecret(values.secret)
  return secret === undefined ? { webhookUrl } : { webhookUrl, secret }
}

function dingtalkConfig(
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType['dingtalk'] {
  const webhookUrl = values.webhookUrl.trim()
  const secret = optionalSecret(values.secret)
  return secret === undefined ? { webhookUrl } : { webhookUrl, secret }
}

/** 表单值转该类型的配置对象：文本去首尾空格，空的可选密钥不发送。 */
export function buildChannelConfig(
  type: NotificationChannelType,
  values: NotificationChannelFormValues,
): NotificationChannelConfigByType[NotificationChannelType] {
  switch (type) {
    case 'webhook':
      return webhookConfig(values)
    case 'telegram':
      return telegramConfig(values)
    case 'discord':
      return discordConfig(values)
    case 'feishu':
      return feishuConfig(values)
    case 'dingtalk':
      return dingtalkConfig(values)
  }
}

/** 新建渠道请求体：名称去首尾空格，默认启用（enabled 为契约必填字段，缺省为 true）。 */
export function buildChannelCreateInput(
  type: NotificationChannelType,
  values: NotificationChannelFormValues,
): NotificationChannelCreateInput {
  const name = values.name.trim()
  switch (type) {
    case 'webhook':
      return { type: 'webhook', name, enabled: true, config: webhookConfig(values) }
    case 'telegram':
      return { type: 'telegram', name, enabled: true, config: telegramConfig(values) }
    case 'discord':
      return { type: 'discord', name, enabled: true, config: discordConfig(values) }
    case 'feishu':
      return { type: 'feishu', name, enabled: true, config: feishuConfig(values) }
    case 'dingtalk':
      return { type: 'dingtalk', name, enabled: true, config: dingtalkConfig(values) }
  }
}

/** 保存前测试请求体：只带类型与配置。 */
export function buildChannelTestRequest(
  type: NotificationChannelType,
  values: NotificationChannelFormValues,
): NotificationChannelTestRequest {
  switch (type) {
    case 'webhook':
      return { type: 'webhook', config: webhookConfig(values) }
    case 'telegram':
      return { type: 'telegram', config: telegramConfig(values) }
    case 'discord':
      return { type: 'discord', config: discordConfig(values) }
    case 'feishu':
      return { type: 'feishu', config: feishuConfig(values) }
    case 'dingtalk':
      return { type: 'dingtalk', config: dingtalkConfig(values) }
  }
}

/**
 * 编辑提交的增量 PATCH：名称变化才带 name；replaceConfig 为 true 时整体替换配置。
 * 什么都没改返回 null，不发请求直接关闭。
 */
export function buildChannelEditPatch(
  channel: NotificationChannelDto,
  values: NotificationChannelFormValues,
  replaceConfig: boolean,
): NotificationChannelPatch | null {
  const patch: NotificationChannelPatch = {}
  const name = values.name.trim()
  if (name !== channel.name) patch.name = name
  if (replaceConfig) patch.config = buildChannelConfig(channel.type, values)
  if (patch.name === undefined && patch.config === undefined) return null
  return patch
}
