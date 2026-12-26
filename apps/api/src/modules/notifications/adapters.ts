import type {
  NotificationChannelConfigByType,
  NotificationContent,
  NotificationEventType,
} from '@loom/contracts/notifications'
import { adaptNotificationContent, formatNotificationText } from './content.js'
import { utf8Encode } from './encoding.js'
import type { NotificationHttpResponse } from './http.js'
import { failure, type NotificationSendResult } from './result.js'
import {
  resolveStandardWebhookSecret,
  signDingTalkRequest,
  signFeishuRequest,
  signStandardWebhook,
} from './signatures.js'

export interface NotificationDeliveryContext {
  content: NotificationContent
  eventId: string
  eventType: NotificationEventType | 'test'
  createdAt: string
  now: string
  nowMs: number
  fetch?: typeof fetch
}

interface NotificationAdapterRequest {
  url: string
  headers: Record<string, string>
  body: string
}

export interface NotificationAdapter<C> {
  build(config: C, context: NotificationDeliveryContext): Promise<NotificationAdapterRequest>
  interpret(response: NotificationHttpResponse, nowMs: number): NotificationSendResult
}

/** 飞书、钉钉与 Discord 配置共有的 URL 形态；secret 仅飞书/钉钉存在。 */
export interface NotificationUrlConfig {
  webhookUrl: string
  secret?: string
}

const JSON_HEADERS = { 'content-type': 'application/json' }

const TELEGRAM_TEXT_MAX_LENGTH = 4096
const DISCORD_CONTENT_MAX_LENGTH = 2000
const FEISHU_BODY_MAX_BYTES = 20_480
const DINGTALK_BODY_MAX_BYTES = 20_000
const WEBHOOK_BODY_MAX_BYTES = 65_536

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseJsonObject = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

const readNumericCode = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim())
  return undefined
}

/** 对方要求的等待秒数（整数或小数）换算成毫秒并向上取整；非法值忽略，不设上限。 */
const secondsToMs = (value: unknown): number | undefined => {
  const seconds =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  const milliseconds = Math.ceil(seconds * 1000)
  return Number.isFinite(milliseconds) ? milliseconds : undefined
}

const NUMERIC_SECONDS_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/** Retry-After 支持延迟秒数或 HTTP 日期；日期相对 nowMs 换算，已过期取 0。 */
const retryAfterHeaderMs = (headers: Headers, nowMs: number): number | undefined => {
  const value = headers.get('retry-after')?.trim()
  if (value === undefined || value === '') return undefined
  if (NUMERIC_SECONDS_PATTERN.test(value)) return secondsToMs(value)
  const dateMs = Date.parse(value)
  if (!Number.isFinite(dateMs)) return undefined
  return Math.max(0, dateMs - nowMs)
}

const isSuccessStatus = (status: number): boolean => status >= 200 && status < 300

const isServerErrorStatus = (status: number): boolean => status >= 500 && status <= 599

/** Telegram / Discord：3xx 与 4xx（408、425、429 单独分类）为永久拒绝。 */
const isPermanentRejectionStatus = (status: number): boolean =>
  status >= 300 && status < 500 && status !== 408 && status !== 425 && status !== 429

/** 同时受码点数与 UTF-16 码元数限制，两者都不能超过预算。 */
const fitsCharacterBudget = (text: string, maxLength: number): boolean =>
  text.length <= maxLength && Array.from(text).length <= maxLength

const adaptTextContent = (content: NotificationContent, maxLength: number): NotificationContent =>
  adaptNotificationContent(content, (candidate) =>
    fitsCharacterBudget(formatNotificationText(candidate), maxLength),
  )

const adaptJsonBodyContent = (
  content: NotificationContent,
  buildBody: (candidate: NotificationContent) => string,
  maxBytes: number,
): NotificationContent =>
  adaptNotificationContent(
    content,
    (candidate) => utf8Encode(buildBody(candidate)).byteLength <= maxBytes,
  )

const telegramAdapter: NotificationAdapter<NotificationChannelConfigByType['telegram']> = {
  async build(config, context) {
    const adapted = adaptTextContent(context.content, TELEGRAM_TEXT_MAX_LENGTH)
    return {
      url: `https://api.telegram.org/bot${config.botToken}/sendMessage`,
      headers: JSON_HEADERS,
      body: JSON.stringify({
        chat_id: config.chatId,
        text: formatNotificationText(adapted),
      }),
    }
  },

  interpret({ status, headers, body }, nowMs) {
    const parsed = parseJsonObject(body)
    if (status === 429) {
      const parameters = parsed && isRecord(parsed.parameters) ? parsed.parameters : null
      return failure(
        'rate_limited',
        true,
        secondsToMs(parameters?.retry_after) ?? retryAfterHeaderMs(headers, nowMs),
      )
    }
    if (status === 408) return failure('timeout', true)
    if (status === 425) return failure('unknown', true)
    if (isPermanentRejectionStatus(status)) return failure('rejected', false)
    if (isServerErrorStatus(status)) return failure('http_error', true)
    if (status === 200 && parsed?.ok === true) return { ok: true }
    return failure('unknown', true)
  },
}

const discordAdapter: NotificationAdapter<NotificationUrlConfig> = {
  async build(config, context) {
    const adapted = adaptTextContent(context.content, DISCORD_CONTENT_MAX_LENGTH)
    return {
      url: `${config.webhookUrl}?wait=true`,
      headers: JSON_HEADERS,
      body: JSON.stringify({ content: formatNotificationText(adapted) }),
    }
  },

  interpret({ status, headers, body }, nowMs) {
    if (status === 429) {
      const parsed = parseJsonObject(body)
      return failure(
        'rate_limited',
        true,
        secondsToMs(parsed?.retry_after) ?? retryAfterHeaderMs(headers, nowMs),
      )
    }
    if (isSuccessStatus(status)) return { ok: true }
    if (status === 408) return failure('timeout', true)
    if (status === 425) return failure('unknown', true)
    if (isPermanentRejectionStatus(status)) return failure('rejected', false)
    if (isServerErrorStatus(status)) return failure('http_error', true)
    return failure('unknown', true)
  },
}

interface BusinessCodeRules {
  rejected: ReadonlySet<number>
  rateLimited: ReadonlySet<number>
}

/** 飞书业务码：凭据、地址、签名、关键词校验失败及请求体/参数错误为永久失败；11232 为限流。 */
const FEISHU_CODE_RULES: BusinessCodeRules = {
  rejected: new Set([9499, 19001, 19002, 19007, 19021, 19022, 19024, 11246, 230051]),
  rateLimited: new Set([11232]),
}

const readFeishuCode = (parsed: Record<string, unknown> | null): number | undefined =>
  parsed ? (readNumericCode(parsed.code) ?? readNumericCode(parsed.StatusCode)) : undefined

const classifyBusinessCodeResponse = (
  response: NotificationHttpResponse,
  code: number | undefined,
  rules: BusinessCodeRules,
  nowMs: number,
): NotificationSendResult => {
  if (response.status === 429) {
    return failure('rate_limited', true, retryAfterHeaderMs(response.headers, nowMs))
  }
  if (isServerErrorStatus(response.status)) return failure('http_error', true)
  if (code === undefined) return failure('unknown', true)
  if (code === 0) return isSuccessStatus(response.status) ? { ok: true } : failure('unknown', true)
  if (rules.rateLimited.has(code)) {
    return failure('rate_limited', true, retryAfterHeaderMs(response.headers, nowMs))
  }
  return rules.rejected.has(code) ? failure('rejected', false) : failure('http_error', true)
}

const buildFeishuBody = (
  content: NotificationContent,
  signature?: { timestamp: string; sign: string },
): string =>
  JSON.stringify({
    msg_type: 'text',
    content: { text: formatNotificationText(content) },
    ...(signature === undefined ? {} : { timestamp: signature.timestamp, sign: signature.sign }),
  })

const feishuAdapter: NotificationAdapter<NotificationUrlConfig> = {
  async build(config, context) {
    let signature: { timestamp: string; sign: string } | undefined
    if (config.secret !== undefined) {
      const timestamp = String(Math.floor(context.nowMs / 1000))
      signature = {
        timestamp,
        sign: await signFeishuRequest(config.secret, timestamp),
      }
    }
    const adapted = adaptJsonBodyContent(
      context.content,
      (candidate) => buildFeishuBody(candidate, signature),
      FEISHU_BODY_MAX_BYTES,
    )
    return {
      url: config.webhookUrl,
      headers: JSON_HEADERS,
      body: buildFeishuBody(adapted, signature),
    }
  },

  interpret(response, nowMs) {
    return classifyBusinessCodeResponse(
      response,
      readFeishuCode(parseJsonObject(response.body)),
      FEISHU_CODE_RULES,
      nowMs,
    )
  },
}

/** 钉钉业务码：凭据、地址、签名、关键词、权限类错误为永久失败；130101 为每分钟 20 次限流。 */
const DINGTALK_CODE_RULES: BusinessCodeRules = {
  rejected: new Set([310000, 300001, 40035, 400102, 450103]),
  rateLimited: new Set([130101]),
}

const buildDingTalkBody = (content: NotificationContent): string =>
  JSON.stringify({
    msgtype: 'text',
    text: { content: formatNotificationText(content) },
  })

const dingtalkAdapter: NotificationAdapter<NotificationUrlConfig> = {
  async build(config, context) {
    const adapted = adaptJsonBodyContent(
      context.content,
      buildDingTalkBody,
      DINGTALK_BODY_MAX_BYTES,
    )
    let url = config.webhookUrl
    if (config.secret !== undefined) {
      const timestamp = String(context.nowMs)
      const sign = await signDingTalkRequest(config.secret, timestamp)
      const signedUrl = new URL(config.webhookUrl)
      signedUrl.searchParams.set('timestamp', timestamp)
      signedUrl.searchParams.set('sign', sign)
      url = signedUrl.toString()
    }
    return {
      url,
      headers: JSON_HEADERS,
      body: buildDingTalkBody(adapted),
    }
  },

  interpret(response, nowMs) {
    const parsed = parseJsonObject(response.body)
    const code = parsed ? readNumericCode(parsed.errcode) : undefined
    return classifyBusinessCodeResponse(response, code, DINGTALK_CODE_RULES, nowMs)
  },
}

const buildWebhookBody = (
  content: NotificationContent,
  context: NotificationDeliveryContext,
): string =>
  JSON.stringify({
    id: context.eventId,
    type: context.eventType,
    created_at: context.createdAt,
    data: content,
  })

const webhookAdapter: NotificationAdapter<NotificationChannelConfigByType['webhook']> = {
  async build(config, context) {
    const adapted = adaptJsonBodyContent(
      context.content,
      (candidate) => buildWebhookBody(candidate, context),
      WEBHOOK_BODY_MAX_BYTES,
    )
    const body = buildWebhookBody(adapted, context)
    const headers: Record<string, string> = {
      ...JSON_HEADERS,
      'webhook-id': context.eventId,
    }
    if (config.secret !== undefined) {
      const key = resolveStandardWebhookSecret(config.secret)
      if (key === null) throw new RangeError('Invalid Standard Webhooks secret')
      const timestamp = String(Math.floor(context.nowMs / 1000))
      headers['webhook-timestamp'] = timestamp
      headers['webhook-signature'] = await signStandardWebhook(
        key,
        context.eventId,
        timestamp,
        body,
      )
    }
    return { url: config.url, headers, body }
  },

  interpret({ status, headers }, nowMs) {
    if (isSuccessStatus(status)) return { ok: true }
    if (status === 429) return failure('rate_limited', true, retryAfterHeaderMs(headers, nowMs))
    if (status === 408) return failure('timeout', true)
    if (status === 425) return failure('unknown', true)
    if (status >= 300 && status < 500) return failure('rejected', false)
    if (isServerErrorStatus(status)) return failure('http_error', true)
    return failure('unknown', true)
  },
}

export const NOTIFICATION_ADAPTERS = {
  webhook: webhookAdapter,
  telegram: telegramAdapter,
  discord: discordAdapter,
  feishu: feishuAdapter,
  dingtalk: dingtalkAdapter,
} as const
