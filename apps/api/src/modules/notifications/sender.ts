import {
  NOTIFICATION_CHANNEL_TYPES,
  NOTIFICATION_EVENT_TYPES,
  normalizeNotificationTimestamp,
  notificationContentSchema,
  parseNotificationChannelConfig,
  type NotificationChannelConfig,
  type NotificationChannelConfigByType,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationEventType,
} from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
  type NotificationDeliveryContext,
  type NotificationUrlConfig,
} from './adapters.js'
import { decryptNotificationConfig, readNotificationConfigKey } from './config-crypto.js'
import { postNotificationRequest } from './http.js'
import { failure, type NotificationSendResult } from './result.js'
import { resolveStandardWebhookSecret } from './signatures.js'

export type { NotificationSendResult }

const EVENT_ID_MAX_LENGTH = 128
const VISIBLE_ASCII_PATTERN = /^[\x21-\x7E]+$/

/**
 * 发送已保存渠道的通知：配置密文来自渠道表，调用方不负责解密。密钥不存在、解密或
 * 配置校验失败返回永久失败 `invalid_config`；密钥损坏或数据库读取失败按临时失败
 * `unknown` 返回。
 */
export interface SendNotificationInput {
  db: Database
  type: NotificationChannelType
  configEncrypted: string
  content: NotificationContent
  eventId: string
  eventType: NotificationEventType | 'test'
  createdAt?: string
  now: string
  fetch?: typeof fetch
}

/** 发送明文配置（「保存前测试」用）：与加密入口共用校验、适配器与失败分类。 */
export interface SendNotificationWithConfigInput {
  type: NotificationChannelType
  config: unknown
  content: NotificationContent
  eventId: string
  eventType: NotificationEventType | 'test'
  createdAt?: string
  now: string
  fetch?: typeof fetch
}

interface DeliveryFields {
  content: NotificationContent
  eventId: string
  eventType: NotificationEventType | 'test'
  createdAt?: string
  now: string
  fetch?: typeof fetch
}

const isWebhookConfig = (
  config: NotificationChannelConfig,
): config is NotificationChannelConfigByType['webhook'] => 'url' in config

const isTelegramConfig = (
  config: NotificationChannelConfig,
): config is NotificationChannelConfigByType['telegram'] => 'botToken' in config

const isUrlConfig = (config: NotificationChannelConfig): config is NotificationUrlConfig =>
  'webhookUrl' in config

const isNotificationChannelType = (value: unknown): value is NotificationChannelType =>
  typeof value === 'string' &&
  NOTIFICATION_CHANNEL_TYPES.some((channelType) => channelType === value)

const validateChannelType = (type: unknown): NotificationChannelType => {
  if (!isNotificationChannelType(type)) {
    throw new RangeError('Invalid notification channel type')
  }
  return type
}

const isSendableEventType = (value: unknown): value is NotificationEventType | 'test' =>
  value === 'test' ||
  (typeof value === 'string' && NOTIFICATION_EVENT_TYPES.some((eventType) => eventType === value))

const validateEventId = (eventId: unknown): string => {
  if (
    typeof eventId !== 'string' ||
    eventId.length === 0 ||
    eventId.length > EVENT_ID_MAX_LENGTH ||
    !VISIBLE_ASCII_PATTERN.test(eventId)
  ) {
    throw new RangeError('Invalid notification event id')
  }
  return eventId
}

const validateEventType = (eventType: unknown): NotificationEventType | 'test' => {
  if (!isSendableEventType(eventType)) {
    throw new RangeError('Invalid notification event type')
  }
  return eventType
}

/** 校验调用方参数（不合法抛错），并归一化时间、内容与事件字段。 */
const prepareDeliveryContext = (fields: DeliveryFields): NotificationDeliveryContext => {
  const now = normalizeNotificationTimestamp(fields.now)
  const nowMs = Date.parse(now)
  const createdAt =
    fields.createdAt === undefined ? now : normalizeNotificationTimestamp(fields.createdAt)
  const content = notificationContentSchema.parse(fields.content)
  const eventId = validateEventId(fields.eventId)
  const eventType = validateEventType(fields.eventType)
  return {
    content,
    eventId,
    eventType,
    createdAt,
    now,
    nowMs,
    fetch: fields.fetch,
  }
}

const deliverTo = async <C>(
  adapter: NotificationAdapter<C>,
  config: C,
  context: NotificationDeliveryContext,
): Promise<NotificationSendResult> => {
  try {
    const request = await adapter.build(config, context)
    const outcome = await postNotificationRequest({
      url: request.url,
      headers: request.headers,
      body: request.body,
      fetch: context.fetch,
    })
    if (outcome.kind === 'timeout') return failure('timeout', true)
    if (outcome.kind === 'network') return failure('network', true)
    return adapter.interpret(outcome.response, context.nowMs)
  } catch {
    return failure('unknown', true)
  }
}

const deliverWithType = async (
  type: NotificationChannelType,
  rawConfig: unknown,
  context: NotificationDeliveryContext,
): Promise<NotificationSendResult> => {
  const parsed = parseNotificationChannelConfig(type, rawConfig)
  if (!parsed.success) return failure('invalid_config', false)
  const config = parsed.data
  switch (type) {
    case 'webhook': {
      if (!isWebhookConfig(config)) return failure('invalid_config', false)
      if (config.secret !== undefined && resolveStandardWebhookSecret(config.secret) === null) {
        return failure('invalid_config', false)
      }
      return deliverTo(NOTIFICATION_ADAPTERS.webhook, config, context)
    }
    case 'telegram': {
      if (!isTelegramConfig(config)) return failure('invalid_config', false)
      return deliverTo(NOTIFICATION_ADAPTERS.telegram, config, context)
    }
    case 'discord': {
      if (!isUrlConfig(config)) return failure('invalid_config', false)
      return deliverTo(NOTIFICATION_ADAPTERS.discord, config, context)
    }
    case 'feishu': {
      if (!isUrlConfig(config)) return failure('invalid_config', false)
      return deliverTo(NOTIFICATION_ADAPTERS.feishu, config, context)
    }
    case 'dingtalk': {
      if (!isUrlConfig(config)) return failure('invalid_config', false)
      return deliverTo(NOTIFICATION_ADAPTERS.dingtalk, config, context)
    }
  }
}

const sendEncrypted = async (
  input: SendNotificationInput,
  type: NotificationChannelType,
  context: NotificationDeliveryContext,
): Promise<NotificationSendResult> => {
  const keyResult = await readNotificationConfigKey(input.db)
  if (!keyResult.ok) {
    return keyResult.reason === 'not_found'
      ? failure('invalid_config', false)
      : failure('unknown', true)
  }
  const decrypted = await decryptNotificationConfig(input.configEncrypted, keyResult.key)
  if (!decrypted.ok) return failure('invalid_config', false)
  return deliverWithType(type, decrypted.value, context)
}

/** 发送明文配置；参数不合法时同步抛错，配置校验失败返回永久失败 `invalid_config`。 */
export const sendNotificationWithConfig = (
  input: SendNotificationWithConfigInput,
): Promise<NotificationSendResult> => {
  const type = validateChannelType(input.type)
  const context = prepareDeliveryContext(input)
  return deliverWithType(type, input.config, context)
}

/** 解密并校验已保存的加密配置后发送；参数不合法时同步抛错。 */
export function sendNotification(input: SendNotificationInput): Promise<NotificationSendResult> {
  const type = validateChannelType(input.type)
  const context = prepareDeliveryContext(input)
  return sendEncrypted(input, type, context)
}
