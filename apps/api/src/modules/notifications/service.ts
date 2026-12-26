import type { Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationChannelRecord,
  type NotificationChannelUpdateInput,
  type NotificationRecord,
} from '@loom/database/notifications'
import {
  NOTIFICATION_CHANNEL_CONFIG_SCHEMAS,
  NOTIFICATION_CHANNEL_TYPES,
  notificationChannelCreateSchema,
  notificationChannelHint,
  notificationChannelPatchSchema,
  notificationChannelTestRequestSchema,
  notificationSettingsSchema,
  parseNotificationSettings,
  type NotificationChannelDto,
  type NotificationChannelListDto,
  type NotificationChannelTestResultDto,
  type NotificationChannelType,
  type NotificationChannelTypedConfig,
  type NotificationContent,
  type NotificationLastDeliveryDto,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { encryptNotificationConfig, getOrCreateNotificationConfigKey } from './config-crypto.js'
import {
  enqueueChannelChange,
  NOTIFICATION_CHANNEL_TYPE_LABELS,
  randomHex,
  type ChannelChangeNotification,
} from './enqueue.js'
import {
  sendNotification,
  sendNotificationWithConfig,
  type NotificationSendResult,
} from './sender.js'
import {
  parseId,
  zodIssues,
  type ServiceIssues,
  type ServiceResult,
} from '../shared/service-result.js'

/** 通知设置存在 app_settings 的固定键下，值即设置对象的 JSON。 */
export const NOTIFICATION_SETTINGS_KEY = 'notifications.settings'

/** 已存设置损坏（非法 JSON 或不合契约）时的唯一固定告警，不含那一行的内容。 */
export const NOTIFICATION_SETTINGS_CORRUPTED_WARNING =
  'notification_settings 已存设置损坏，无法读取'

/** 通知渠道变更后直接入队失败时的唯一固定告警，不含配置、名称或异常。 */
export const NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING = '通知渠道变更后的通知入队失败'

export type NotificationServiceError =
  'invalid_request' | 'channel_not_found' | 'channel_limit_reached'

export type NotificationServiceResult<T> = ServiceResult<T, NotificationServiceError>

export interface NotificationServiceOptions {
  now?: () => Date
  fetch?: typeof fetch
}

/** 指向站点首页的链接；未设置访问地址时为 null。 */
export const siteHomeLink = (siteUrl: string | null): string | null =>
  siteUrl === null ? null : new URL('/', siteUrl).href

const testEventId = (current: Date): string => `test-${current.getTime()}-${randomHex(8)}`

const testMessageContent = (
  type: NotificationChannelType,
  siteUrl: string | null,
): NotificationContent => {
  const homeLink = siteHomeLink(siteUrl)
  return {
    title: 'Loom 测试消息',
    lines: [
      `收到这条消息，说明「${NOTIFICATION_CHANNEL_TYPE_LABELS[type]}」的通知配置可以正常工作`,
    ],
    ...(homeLink === null ? {} : { url: homeLink }),
  }
}

const toTestResult = (result: NotificationSendResult): NotificationChannelTestResultDto =>
  result.ok ? { ok: true } : { ok: false, error: result.error }

/** 输出固定告警；告警输出本身失败也不能掩盖读取失败或影响调用方。 */
export const warnFixed = (message: string) => {
  try {
    console.warn(message)
  } catch {
    // 告警输出本身失败时忽略
  }
}

const corruptedSettings = (): never => {
  warnFixed(NOTIFICATION_SETTINGS_CORRUPTED_WARNING)
  throw new Error('notification_settings_corrupted')
}

/**
 * 读取通知设置：没有记录用默认设置；已存的那一行不是合法 JSON、不是对象，
 * 或不符合契约时都不能静默降级为默认值，输出固定告警后抛出。
 */
export async function readNotificationSettings(db: Database): Promise<NotificationSettings> {
  const raw = await appSettings(db).get(NOTIFICATION_SETTINGS_KEY)
  if (raw === null) return parseNotificationSettings(null)
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return corruptedSettings()
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return corruptedSettings()
  }
  try {
    return parseNotificationSettings(value)
  } catch {
    return corruptedSettings()
  }
}

const isChannelType = (value: unknown): value is NotificationChannelType =>
  typeof value === 'string' && NOTIFICATION_CHANNEL_TYPES.some((type) => type === value)

const channelTypeOf = (body: unknown): NotificationChannelType | null => {
  if (typeof body !== 'object' || body === null || !('type' in body)) return null
  return isChannelType(body.type) ? body.type : null
}

type ValidationIssue = {
  code?: string
  keys?: readonly string[]
  path: readonly PropertyKey[]
  message: string
}

const unsupportedConfigFieldMessage = (type: NotificationChannelType) =>
  `${NOTIFICATION_CHANNEL_TYPE_LABELS[type]} 渠道不支持这个字段`

const unrecognizedKeyIssues = (
  type: NotificationChannelType,
  issue: ValidationIssue,
  basePath: string,
): ServiceIssues[] | null => {
  if (issue.code !== 'unrecognized_keys' || !issue.keys || issue.keys.length === 0) return null
  return issue.keys.map((key) => ({
    path: `${basePath}.${key}`,
    message: unsupportedConfigFieldMessage(type),
  }))
}

type TypedConfigParseResult =
  { ok: true; value: NotificationChannelTypedConfig } | { ok: false; issues: ServiceIssues[] }

/** 把配置字段的校验明细路径挂到 `config.` 下，供前端标到表单字段上。 */
const configIssues = (
  type: NotificationChannelType,
  error: { issues: readonly ValidationIssue[] },
): ServiceIssues[] =>
  error.issues.flatMap((issue) => {
    const relativePath = issue.path.map(String).join('.')
    const basePath = relativePath.length > 0 ? `config.${relativePath}` : 'config'
    const expanded = unrecognizedKeyIssues(type, issue, basePath)
    if (expanded) return expanded
    return [{ path: basePath, message: issue.message }]
  })

/** 请求体 schema 的校验明细：配置里不认识的键展开到具体字段并换成中文提示。 */
const requestIssues = (
  type: NotificationChannelType | null,
  error: { issues: readonly ValidationIssue[] },
): ServiceIssues[] =>
  error.issues.flatMap((issue) => {
    const path = issue.path.map(String).join('.')
    if (type !== null && path === 'config') {
      const expanded = unrecognizedKeyIssues(type, issue, 'config')
      if (expanded) return expanded
    }
    return [{ path, message: issue.message }]
  })

/** 按渠道类型校验配置并返回带类型标签的配置，同时供掩码计算使用。 */
const parseTypedChannelConfig = (
  type: NotificationChannelType,
  input: unknown,
): TypedConfigParseResult => {
  switch (type) {
    case 'webhook': {
      const parsed = NOTIFICATION_CHANNEL_CONFIG_SCHEMAS.webhook.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: configIssues(type, parsed.error) }
    }
    case 'telegram': {
      const parsed = NOTIFICATION_CHANNEL_CONFIG_SCHEMAS.telegram.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: configIssues(type, parsed.error) }
    }
    case 'discord': {
      const parsed = NOTIFICATION_CHANNEL_CONFIG_SCHEMAS.discord.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: configIssues(type, parsed.error) }
    }
    case 'feishu': {
      const parsed = NOTIFICATION_CHANNEL_CONFIG_SCHEMAS.feishu.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: configIssues(type, parsed.error) }
    }
    case 'dingtalk': {
      const parsed = NOTIFICATION_CHANNEL_CONFIG_SCHEMAS.dingtalk.safeParse(input)
      return parsed.success
        ? { ok: true, value: { type, config: parsed.data } }
        : { ok: false, issues: configIssues(type, parsed.error) }
    }
  }
}

/** 取或创建配置加密密钥；密钥不可用属于基础设施故障，向上抛出由入口按意外错误处理。 */
const loadConfigKey = async (db: Database, nowIso: string) => {
  const result = await getOrCreateNotificationConfigKey(db, nowIso)
  if (!result.ok) throw new Error('notification_config_key_unavailable')
  return result.key
}

const deliveryOf = (record: NotificationRecord | undefined): NotificationLastDeliveryDto | null =>
  record ? { status: record.status, at: record.updated_at, error: record.last_error } : null

const toChannelDto = (
  record: NotificationChannelRecord,
  latest: NotificationRecord | undefined,
): NotificationChannelDto => ({
  id: record.id,
  type: record.type,
  name: record.name,
  enabled: record.enabled,
  hint: record.hint,
  lastDelivery: deliveryOf(latest),
  createdAt: record.created_at,
  updatedAt: record.updated_at,
})

/**
 * 通知设置与渠道管理服务：校验失败返回带字段明细的 invalid_request，
 * 响应对象绝不包含凭据或完整地址，只有掩码 hint。
 */
export function createNotificationService(db: Database, options: NotificationServiceOptions = {}) {
  const now = options.now ?? (() => new Date())
  const settingsStore = appSettings(db)
  const channelsRepo = notificationChannels(db)
  const recordsRepo = notificationRecords(db)

  const latestByChannel = async () => {
    const latest = new Map<number, NotificationRecord>()
    for (const record of await recordsRepo.latestPerChannel()) {
      latest.set(record.channel_id, record)
    }
    return latest
  }

  /**
   * 渠道成功变更后的直接入队：只看总开关，不看分类开关；任何错误都只输出
   * 固定告警并吞掉，绝不影响已成功的渠道请求。调用前已完成停用渠道的作废。
   */
  const notifyChannelChange = async (
    change: ChannelChangeNotification,
    current?: Date,
  ): Promise<void> => {
    try {
      const settings = await readNotificationSettings(db)
      await enqueueChannelChange(db, settings, change, current ?? now())
    } catch {
      warnFixed(NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING)
    }
  }

  return {
    /** 当前通知设置（没有记录为默认设置，损坏时告警并抛出）。 */
    getSettings(): Promise<NotificationSettings> {
      return readNotificationSettings(db)
    },

    /** 保存完整设置并返回规范化后的设置对象；保存为关闭时先写设置，再作废全部待发送记录。 */
    async updateSettings(body: unknown): Promise<NotificationServiceResult<NotificationSettings>> {
      const parsed = notificationSettingsSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_request', issues: zodIssues(parsed.error) }
      const nowIso = now().toISOString()
      await settingsStore.set(NOTIFICATION_SETTINGS_KEY, JSON.stringify(parsed.data), nowIso)
      if (!parsed.data.enabled) await recordsRepo.cancelAllPending(nowIso)
      return { ok: true, value: parsed.data }
    },

    /** 全部渠道，按创建时间从早到晚，附带各自最近一条通知记录概要。 */
    async listChannels(): Promise<NotificationServiceResult<NotificationChannelListDto>> {
      const [channels, latest] = await Promise.all([channelsRepo.list(), latestByChannel()])
      return {
        ok: true,
        value: {
          channels: channels.map((record) => toChannelDto(record, latest.get(record.id))),
        },
      }
    },

    /** 新建渠道：先校验，再取密钥、加密配置、计算掩码并原子检查数量上限后插入。 */
    async createChannel(body: unknown): Promise<NotificationServiceResult<NotificationChannelDto>> {
      const parsed = notificationChannelCreateSchema.safeParse(body)
      if (!parsed.success)
        return {
          ok: false,
          error: 'invalid_request',
          issues: requestIssues(channelTypeOf(body), parsed.error),
        }
      const current = now()
      const nowIso = current.toISOString()
      const key = await loadConfigKey(db, nowIso)
      const { type } = parsed.data
      // 联合校验已按 type 收窄配置形状；这里复用统一的文本掩码规则。
      const hint = notificationChannelHint(parsed.data)
      const configEncrypted = await encryptNotificationConfig(parsed.data.config, key)
      const record = await channelsRepo.createWithinLimit(
        {
          type,
          name: parsed.data.name,
          config_encrypted: configEncrypted,
          hint,
          enabled: parsed.data.enabled,
        },
        nowIso,
      )
      if (!record) return { ok: false, error: 'channel_limit_reached' }
      await notifyChannelChange(
        { action: 'create', channelId: record.id, name: record.name, type: record.type },
        current,
      )
      return { ok: true, value: toChannelDto(record, undefined) }
    },

    /**
     * 部分更新渠道：带 config 时按渠道原有类型整体校验、重新加密并重算掩码；
     * 停用渠道时作废该渠道全部待发送的通知记录。
     */
    async patchChannel(
      rawId: string,
      body: unknown,
    ): Promise<NotificationServiceResult<NotificationChannelDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'channel_not_found' }
      const parsed = notificationChannelPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_request', issues: zodIssues(parsed.error) }
      const existing = await channelsRepo.get(id)
      if (!existing) return { ok: false, error: 'channel_not_found' }
      const current = now()
      const nowIso = current.toISOString()
      const changes: NotificationChannelUpdateInput = {}
      if (parsed.data.name !== undefined) changes.name = parsed.data.name
      if (parsed.data.enabled !== undefined) changes.enabled = parsed.data.enabled
      const configProvided = parsed.data.config !== undefined
      if (configProvided) {
        const config = parseTypedChannelConfig(existing.type, parsed.data.config)
        if (!config.ok) return { ok: false, error: 'invalid_request', issues: config.issues }
        const key = await loadConfigKey(db, nowIso)
        changes.hint = notificationChannelHint(config.value)
        changes.config_encrypted = await encryptNotificationConfig(config.value.config, key)
      }
      const nameChanged = parsed.data.name !== undefined && parsed.data.name !== existing.name
      const enabledChanged =
        parsed.data.enabled !== undefined && parsed.data.enabled !== existing.enabled
      // 先作废被停用渠道自己的待发送记录，再更新渠道，最后给停用后仍启用的渠道直接入队
      // 本次变更通知；作废或更新失败时请求返回 500，不吞掉错误。
      if (parsed.data.enabled === false) await recordsRepo.cancelPendingByChannel(id, nowIso)
      const updated = await channelsRepo.update(id, changes, nowIso)
      if (!updated) return { ok: false, error: 'channel_not_found' }
      if (nameChanged || configProvided || enabledChanged) {
        await notifyChannelChange(
          {
            action: 'update',
            channelId: updated.id,
            name: updated.name,
            renamed: updated.name !== existing.name,
            configChanged: configProvided,
            enabledChange:
              updated.enabled === existing.enabled
                ? null
                : updated.enabled
                  ? 'enabled'
                  : 'disabled',
          },
          current,
        )
      }
      const latest = (await latestByChannel()).get(id)
      return { ok: true, value: toChannelDto(updated, latest) }
    },

    /** 删除渠道；外键连带删除该渠道的通知记录。 */
    async deleteChannel(rawId: string): Promise<NotificationServiceResult<undefined>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'channel_not_found' }
      const existing = await channelsRepo.get(id)
      if (!existing || !(await channelsRepo.delete(id)))
        return { ok: false, error: 'channel_not_found' }
      await notifyChannelChange({ action: 'delete', channelId: id, name: existing.name })
      return { ok: true, value: undefined }
    },

    /** 保存前测试：用请求里的明文配置发测试消息，不落库、不写通知记录。 */
    async testDraft(
      body: unknown,
    ): Promise<NotificationServiceResult<NotificationChannelTestResultDto>> {
      const parsed = notificationChannelTestRequestSchema.safeParse(body)
      if (!parsed.success)
        return {
          ok: false,
          error: 'invalid_request',
          issues: requestIssues(channelTypeOf(body), parsed.error),
        }
      const settings = await readNotificationSettings(db)
      const current = now()
      const result = await sendNotificationWithConfig({
        type: parsed.data.type,
        config: parsed.data.config,
        content: testMessageContent(parsed.data.type, settings.siteUrl),
        eventId: testEventId(current),
        eventType: 'test',
        now: current.toISOString(),
        fetch: options.fetch,
      })
      return { ok: true, value: toTestResult(result) }
    },

    /** 已保存渠道测试：解密该渠道配置发测试消息，不落库、不写通知记录。 */
    async testSaved(
      rawId: string,
    ): Promise<NotificationServiceResult<NotificationChannelTestResultDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'channel_not_found' }
      const channel = await channelsRepo.get(id)
      if (!channel) return { ok: false, error: 'channel_not_found' }
      const settings = await readNotificationSettings(db)
      const current = now()
      const result = await sendNotification({
        db,
        type: channel.type,
        configEncrypted: channel.config_encrypted,
        content: testMessageContent(channel.type, settings.siteUrl),
        eventId: testEventId(current),
        eventType: 'test',
        now: current.toISOString(),
        fetch: options.fetch,
      })
      return { ok: true, value: toTestResult(result) }
    },
  }
}
