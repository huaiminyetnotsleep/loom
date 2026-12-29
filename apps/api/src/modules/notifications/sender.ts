import {
  NOTIFICATION_EVENT_TYPES,
  isNotificationChannelType,
  normalizeNotificationTimestamp,
  notificationContentSchema,
  parseTypedNotificationChannelConfig,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationEventType,
} from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
  type NotificationDeliveryContext,
} from './adapters.js'
import { decryptNotificationConfig, readNotificationConfigKey } from './config-crypto.js'
import { postNotificationRequest } from './http.js'
import { failure, type NotificationSendResult } from './result.js'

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
  /**
   * 调用方在当前请求内已读取并复核的 32 字节配置密钥（仅单次手动发送请求内复用，
   * 绝不跨请求缓存）；缺省时按原行为只读读取密钥。
   */
  configKey?: Uint8Array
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
  const parsed = parseTypedNotificationChannelConfig(type, rawConfig)
  if (!parsed.ok) return failure('invalid_config', false)
  const typedConfig = parsed.value
  switch (typedConfig.type) {
    case 'webhook':
      return deliverTo(NOTIFICATION_ADAPTERS.webhook, typedConfig.config, context)
    case 'telegram':
      return deliverTo(NOTIFICATION_ADAPTERS.telegram, typedConfig.config, context)
    case 'discord':
      return deliverTo(NOTIFICATION_ADAPTERS.discord, typedConfig.config, context)
    case 'feishu':
      return deliverTo(NOTIFICATION_ADAPTERS.feishu, typedConfig.config, context)
    case 'dingtalk':
      return deliverTo(NOTIFICATION_ADAPTERS.dingtalk, typedConfig.config, context)
  }
}

const sendEncrypted = async (
  input: SendNotificationInput,
  type: NotificationChannelType,
  context: NotificationDeliveryContext,
): Promise<NotificationSendResult> => {
  let key: Uint8Array
  if (input.configKey !== undefined) {
    if (input.configKey.byteLength !== 32) return failure('unknown', true)
    key = input.configKey
  } else {
    const keyResult = await readNotificationConfigKey(input.db)
    if (!keyResult.ok) {
      return keyResult.reason === 'not_found'
        ? failure('invalid_config', false)
        : failure('unknown', true)
    }
    key = keyResult.key
  }
  const decrypted = await decryptNotificationConfig(input.configEncrypted, key)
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
