import { createHmac } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationChannelConfigByType,
  NotificationChannelType,
  NotificationContent,
  NotificationEventType,
} from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import { appSettings, notificationChannels } from '@loom/database/notifications'
import {
  NOTIFICATION_CONFIG_KEY_SETTING,
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { adaptNotificationContent } from '../../src/modules/notifications/content.js'
import { bytesToBase64 } from '../../src/modules/notifications/encoding.js'
import {
  NOTIFICATION_REQUEST_TIMEOUT_MS,
  NOTIFICATION_RESPONSE_MAX_BYTES,
} from '../../src/modules/notifications/http.js'
import type {
  NotificationSendResult,
  SendNotificationInput,
  SendNotificationWithConfigInput,
} from '../../src/modules/notifications/sender.js'
import {
  sendNotification,
  sendNotificationWithConfig,
} from '../../src/modules/notifications/sender.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const NOW = '2026-12-27T08:00:00.000Z'
const NOW_MS = Date.parse(NOW)
const NOW_SECONDS = String(Math.floor(NOW_MS / 1000))
const EVENT_ID = 'evt-20261227-001'
const EVENT_TYPE: NotificationEventType = 'operation'
const FUTURE_RETRY_DATE = 'Wed, 21 Oct 2026 07:28:00 GMT'
const DATE_TEST_NOW = '2026-10-21T07:27:30.000Z'

const CONTENT: NotificationContent = {
  title: 'Loom 提醒',
  lines: ['a.example 即将到期', 'b.example'],
  url: 'https://loom.example.com/domains',
}
const TEXT = `${CONTENT.title}\n${CONTENT.lines.join('\n')}\n${CONTENT.url}`
const LONG_URL = `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`

const configs = {
  webhook: {
    url: 'https://hooks.example.com/notify?token=abcdef123456',
    secret: 'webhook-shared-secret',
  },
  telegram: {
    botToken: '123456789:ABCdefGHI_jkl-MNO',
    chatId: '-1001234567890',
  },
  discord: {
    webhookUrl: 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop',
  },
  feishu: {
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890',
    secret: 'feishu-secret',
  },
  dingtalk: {
    webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
    secret: 'SECdingtalksecret',
  },
} as const satisfies { [K in NotificationChannelType]: NotificationChannelConfigByType[K] }

const TYPES: readonly NotificationChannelType[] = [
  'webhook',
  'telegram',
  'discord',
  'feishu',
  'dingtalk',
]

type Responder = (url: string, init: RequestInit) => Response | Promise<Response>

interface CapturedCall {
  url: string
  init: RequestInit
}

const createFakeFetch = (responder: Responder) => {
  const calls: CapturedCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const requestInit = init ?? {}
    calls.push({ url, init: requestInit })
    return responder(url, requestInit)
  }
  return { calls, fetch: fetchImpl }
}

const createPendingFetch = () => {
  let markStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const fake = createFakeFetch(() => {
    markStarted?.()
    return new Promise<Response>(() => {})
  })
  return { ...fake, started }
}

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const headerEntries = (init: RequestInit): [string, string][] => {
  const entries: [string, string][] = []
  new Headers(init.headers).forEach((value, key) => entries.push([key, value]))
  return entries.sort(([left], [right]) => left.localeCompare(right))
}

const requestView = (call: CapturedCall) => ({
  url: call.url,
  method: call.init.method,
  redirect: call.init.redirect,
  headers: headerEntries(call.init),
  body: call.init.body,
})

interface PlainRunOptions {
  content?: NotificationContent
  eventId?: string
  eventType?: NotificationEventType
  createdAt?: string
  now?: string
}

const runPlain = async (
  type: NotificationChannelType,
  responder: Responder,
  config?: unknown,
  options: PlainRunOptions = {},
) => {
  const fake = createFakeFetch(responder)
  const result = await sendNotificationWithConfig({
    type,
    config: config ?? configs[type],
    content: options.content ?? CONTENT,
    eventId: options.eventId ?? EVENT_ID,
    eventType: options.eventType ?? EVENT_TYPE,
    ...(options.createdAt === undefined ? {} : { createdAt: options.createdAt }),
    now: options.now ?? NOW,
    fetch: fake.fetch,
  })
  return { result, fake }
}

const successResponders: Record<NotificationChannelType, Responder> = {
  webhook: () => new Response(null, { status: 204 }),
  telegram: () => jsonResponse({ ok: true, result: { message_id: 1 } }),
  discord: () => jsonResponse({ id: '1', channel_id: '2' }),
  feishu: () => jsonResponse({ code: 0, msg: 'success' }),
  dingtalk: () => jsonResponse({ errcode: 0, errmsg: 'ok' }),
}

const rejectedResponders: Record<NotificationChannelType, Responder> = {
  webhook: () => jsonResponse({}, 404),
  telegram: () => jsonResponse({ ok: false, error_code: 401 }, 401),
  discord: () => jsonResponse({ message: 'Invalid Webhook Token', code: 50027 }, 401),
  feishu: () => jsonResponse({ code: 19021, msg: 'sign match fail' }),
  dingtalk: () => jsonResponse({ errcode: 310000, errmsg: 'sign not match' }),
}

const rateLimitedResponders: Record<NotificationChannelType, Responder> = {
  webhook: () => new Response(null, { status: 429, headers: { 'retry-after': '5' } }),
  telegram: () => jsonResponse({ ok: false, error_code: 429, parameters: { retry_after: 5 } }, 429),
  discord: () => jsonResponse({ message: 'rate limited', retry_after: 5 }, 429),
  feishu: () => jsonResponse({ code: 11232, msg: 'rate limit' }),
  dingtalk: () => jsonResponse({ errcode: 130101, errmsg: 'send too fast' }),
}

const serverErrorResponders: Record<NotificationChannelType, Responder> = {
  webhook: () => new Response(null, { status: 500 }),
  telegram: () => jsonResponse({ ok: false }, 503),
  discord: () => jsonResponse({ message: 'server error' }, 500),
  feishu: () => jsonResponse({ code: 400001, msg: 'internal error' }),
  dingtalk: () => jsonResponse({ errcode: 400001, errmsg: 'system error' }),
}

const flipCiphertextCharacter = (encrypted: string): string => {
  const index = 'v1:'.length + 1
  const replacement = encrypted[index] === 'A' ? 'B' : 'A'
  return `${encrypted.slice(0, index)}${replacement}${encrypted.slice(index + 1)}`
}

const failingReadDb: Database = {
  async run(): Promise<{ lastRowId: number | null; changes: number }> {
    throw new Error('D1_ERROR: database is locked')
  },
  async all<T>(): Promise<T[]> {
    throw new Error('D1_ERROR: database is locked')
  },
}

interface TestBodyReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>
  cancel(): Promise<void>
  releaseLock(): void
}

const responseWithReader = (reader: TestBodyReader): Response => {
  const response = new Response(null, { status: 200 })
  Object.defineProperty(response, 'body', { value: { getReader: () => reader } })
  return response
}

const callPlainWithOverrides = (overrides: Record<string, unknown>) => {
  const input = {
    type: 'webhook',
    config: configs.webhook,
    content: CONTENT,
    eventId: EVENT_ID,
    eventType: EVENT_TYPE,
    now: NOW,
    ...overrides,
  } as SendNotificationWithConfigInput
  return sendNotificationWithConfig(input)
}

const callEncryptedWithOverrides = (db: Database, overrides: Record<string, unknown>) => {
  const input = {
    db,
    type: 'telegram',
    configEncrypted: 'v1:AAAA',
    content: CONTENT,
    eventId: EVENT_ID,
    eventType: EVENT_TYPE,
    now: NOW,
    ...overrides,
  } as SendNotificationInput
  return sendNotification(input)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseBodyObject = (body: unknown): Record<string, unknown> => {
  if (typeof body !== 'string') throw new Error('Expected JSON request body string')
  const value: unknown = JSON.parse(body)
  if (!isRecord(value)) throw new Error('Expected JSON object request body')
  return value
}

const renderContent = (content: NotificationContent): string => {
  const parts = [content.title, ...content.lines]
  if (content.url !== undefined) parts.push(content.url)
  return parts.join('\n')
}

const truncationHintFor = (omitted: number): string => `……还有 ${omitted} 项未显示`

const parseHintLine = (line: string | undefined): string | null => {
  if (line === undefined) return null
  if (line === '…') return line
  return /^……还有 \d+ 项未显示$/.test(line) ? line : null
}

const BUDGETS: Record<NotificationChannelType, number> = {
  telegram: 4096,
  discord: 2000,
  feishu: 20_480,
  dingtalk: 20_000,
  webhook: 65_536,
}

interface AdaptedPayload {
  title: string
  contentLines: string[]
  hint: string | null
  url: string | null
  renderedText: string
  bodyBytes: number
}

const inspectPayload = (
  type: NotificationChannelType,
  call: CapturedCall,
  original: NotificationContent,
): AdaptedPayload => {
  const rawBody = call.init.body
  if (typeof rawBody !== 'string') throw new Error('Expected string request body')
  const bodyBytes = new TextEncoder().encode(rawBody).byteLength
  if (type === 'webhook') {
    const body = parseBodyObject(rawBody)
    const data = body.data
    if (!isRecord(data)) throw new Error('Expected webhook data object')
    const title = data.title
    const linesValue = data.lines
    const urlValue = data.url
    if (typeof title !== 'string') throw new Error('Expected webhook title string')
    if (!Array.isArray(linesValue)) throw new Error('Expected webhook lines array')
    const lines: string[] = []
    for (const line of linesValue) {
      if (typeof line !== 'string') throw new Error('Expected webhook line string')
      lines.push(line)
    }
    if (urlValue !== undefined && typeof urlValue !== 'string') {
      throw new Error('Expected webhook url string')
    }
    const hint = parseHintLine(lines[lines.length - 1])
    const contentLines = hint === null ? lines : lines.slice(0, -1)
    const url = urlValue ?? null
    const adapted: NotificationContent = {
      title,
      lines: [...contentLines, ...(hint === null ? [] : [hint])],
    }
    if (url !== null) adapted.url = url
    return {
      title,
      contentLines,
      hint,
      url,
      renderedText: renderContent(adapted),
      bodyBytes,
    }
  }
  const body = parseBodyObject(rawBody)
  let text: unknown
  if (type === 'telegram') text = body.text
  else if (type === 'discord') text = body.content
  else {
    const container = type === 'feishu' ? body.content : body.text
    if (!isRecord(container)) throw new Error(`Expected ${type} content object`)
    text = type === 'feishu' ? container.text : container.content
  }
  if (typeof text !== 'string') throw new Error(`Expected ${type} text string`)
  const parts = text.split('\n')
  const title = parts[0] ?? ''
  let remaining = parts.slice(1)
  let url: string | null = null
  if (
    original.url !== undefined &&
    remaining.length > 0 &&
    remaining[remaining.length - 1] === original.url
  ) {
    url = original.url
    remaining = remaining.slice(0, -1)
  }
  const hint = parseHintLine(remaining[remaining.length - 1])
  const contentLines = hint === null ? remaining : remaining.slice(0, -1)
  return { title, contentLines, hint, url, renderedText: text, bodyBytes }
}

const expectWithinBudget = (type: NotificationChannelType, payload: AdaptedPayload) => {
  if (type === 'telegram' || type === 'discord') {
    const limit = BUDGETS[type]
    expect(payload.renderedText.length, `${type} utf-16 length`).toBeLessThanOrEqual(limit)
    expect(
      Array.from(payload.renderedText).length,
      `${type} code point length`,
    ).toBeLessThanOrEqual(limit)
  } else {
    expect(payload.bodyBytes, `${type} body bytes`).toBeLessThanOrEqual(BUDGETS[type])
  }
}

const expectFullContent = (
  type: NotificationChannelType,
  payload: AdaptedPayload,
  original: NotificationContent,
) => {
  expect(payload.title, type).toBe(original.title)
  expect(payload.contentLines, type).toEqual(original.lines)
  expect(payload.hint, type).toBeNull()
  expect(payload.url, type).toBe(original.url ?? null)
  expect(payload.renderedText, type).toBe(renderContent(original))
}

const expectTruncatedContent = (
  type: NotificationChannelType,
  payload: AdaptedPayload,
  original: NotificationContent,
) => {
  expect(payload.hint, `${type} should include a truncation hint`).not.toBeNull()
  const hint = payload.hint ?? ''
  const match = /^……还有 (\d+) 项未显示$/.exec(hint)
  expect(match, `${type} hint=${hint}`).not.toBeNull()
  const omitted = Number(match?.[1] ?? Number.NaN)
  expect(omitted, type).toBeGreaterThan(0)
  expect(payload.contentLines, type).toEqual(original.lines.slice(0, payload.contentLines.length))
  expect(payload.contentLines.length, type).toBeLessThan(original.lines.length)
  expect(omitted, type).toBe(original.lines.length - payload.contentLines.length)
  expect(payload.title.length, type).toBeGreaterThan(0)
  expect(original.title.startsWith(payload.title), type).toBe(true)
  if (payload.url !== null) expect(payload.url, type).toBe(original.url)
  const ordered =
    `${payload.title}\n` +
    `${payload.contentLines.length > 0 ? `${payload.contentLines.join('\n')}\n` : ''}` +
    `${hint}${payload.url !== null ? `\n${payload.url}` : ''}`
  expect(payload.renderedText, type).toBe(ordered)
}

const measureFullContent = (
  type: NotificationChannelType,
  content: NotificationContent,
): number => {
  const text = renderContent(content)
  switch (type) {
    case 'telegram':
    case 'discord':
      return text.length
    case 'feishu':
      return new TextEncoder().encode(
        JSON.stringify({
          msg_type: 'text',
          content: { text },
          timestamp: NOW_SECONDS,
          sign: 'x'.repeat(44),
        }),
      ).byteLength
    case 'dingtalk':
      return new TextEncoder().encode(JSON.stringify({ msgtype: 'text', text: { content: text } }))
        .byteLength
    case 'webhook':
      return new TextEncoder().encode(
        JSON.stringify({
          id: EVENT_ID,
          type: EVENT_TYPE,
          created_at: NOW,
          data: content,
        }),
      ).byteLength
  }
}

const buildExactBudgetContent = (type: NotificationChannelType): NotificationContent => {
  const target = BUDGETS[type]
  for (let lineCount = 1; lineCount <= 200; lineCount += 1) {
    const prefixLines = Array.from({ length: lineCount - 1 }, () => 'a'.repeat(1000))
    const base: NotificationContent = { title: 'T', lines: [...prefixLines, ''] }
    const delta = target - measureFullContent(type, base)
    if (delta < 0) break
    if (delta <= 1199) {
      const extraTitleChars = Math.min(199, Math.max(0, delta - 1000))
      const lineLength = delta - extraTitleChars
      const content: NotificationContent = {
        title: 'T'.repeat(1 + extraTitleChars),
        lines: [...prefixLines, 'a'.repeat(lineLength)],
      }
      if (measureFullContent(type, content) !== target) {
        throw new Error(`Exact content size mismatch for ${type}`)
      }
      return content
    }
  }
  throw new Error(`Could not construct exact-budget content for ${type}`)
}

const runContentScenario = async (type: NotificationChannelType, content: NotificationContent) => {
  const { result, fake } = await runPlain(type, successResponders[type], undefined, {
    content,
  })
  expect(result, type).toEqual({ ok: true })
  expect(fake.calls, type).toHaveLength(1)
  const payload = inspectPayload(type, fake.calls[0], content)
  expectWithinBudget(type, payload)
  return payload
}

describe('notification sender adapters', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('Telegram', () => {
    it('builds the sendMessage request and requires ok=true for success', async () => {
      const { result, fake } = await runPlain('telegram', () =>
        jsonResponse({ ok: true, result: { message_id: 1 } }),
      )
      expect(result).toEqual({ ok: true })
      expect(fake.calls).toHaveLength(1)
      const [call] = fake.calls
      expect(call.url).toBe('https://api.telegram.org/bot123456789:ABCdefGHI_jkl-MNO/sendMessage')
      expect(call.init.method).toBe('POST')
      expect(call.init.redirect).toBe('manual')
      expect(headerEntries(call.init)).toEqual([['content-type', 'application/json']])
      expect(call.init.body).toBe(JSON.stringify({ chat_id: '-1001234567890', text: TEXT }))
      const body: unknown = JSON.parse(String(call.init.body))
      expect(body).not.toHaveProperty('parse_mode')
    })

    it('treats 3xx and 4xx except 408, 425, and 429 as permanent rejected', async () => {
      for (const status of [301, 302, 400, 401, 403, 404, 405, 413, 422, 431]) {
        const { result } = await runPlain('telegram', () =>
          jsonResponse({ ok: false, error_code: status }, status),
        )
        expect(result, String(status)).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
      }
    })

    it('classifies 408, 425, 5xx, and unexpected 2xx responses', async () => {
      const timeout = await runPlain('telegram', () => jsonResponse({ ok: false }, 408))
      expect(timeout.result).toEqual({ ok: false, error: 'timeout', retryable: true })
      const tooEarly = await runPlain('telegram', () => jsonResponse({ ok: false }, 425))
      expect(tooEarly.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      for (const status of [500, 502, 503]) {
        const { result } = await runPlain('telegram', () => jsonResponse({ ok: false }, status))
        expect(result, String(status)).toEqual({
          ok: false,
          error: 'http_error',
          retryable: true,
        })
      }
      const emptyOk = await runPlain('telegram', () => jsonResponse({ ok: false }))
      expect(emptyOk.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      const notJson = await runPlain('telegram', () => new Response('ok', { status: 200 }))
      expect(notJson.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      const otherSuccessStatus = await runPlain('telegram', () => jsonResponse({ ok: true }, 201))
      expect(otherSuccessStatus.result).toEqual({
        ok: false,
        error: 'unknown',
        retryable: true,
      })
    })

    it('returns body retry_after on 429 and falls back to Retry-After header', async () => {
      const long = await runPlain('telegram', () =>
        jsonResponse(
          {
            ok: false,
            error_code: 429,
            description: 'Too Many Requests',
            parameters: { retry_after: 7200 },
          },
          429,
        ),
      )
      expect(long.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 7_200_000,
      })
      const bodyWins = await runPlain('telegram', () =>
        jsonResponse({ ok: false, parameters: { retry_after: 5 } }, 429, {
          'retry-after': '60',
        }),
      )
      expect(bodyWins.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 5000,
      })
      const headerFallback = await runPlain(
        'telegram',
        () => new Response(null, { status: 429, headers: { 'retry-after': '15' } }),
      )
      expect(headerFallback.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 15_000,
      })
      const missing = await runPlain('telegram', () => new Response(null, { status: 429 }))
      expect(missing.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
      })
    })

    it('caps response body reads at 64 KB', async () => {
      const huge = `{"ok":true,"padding":"${'x'.repeat(NOTIFICATION_RESPONSE_MAX_BYTES)}"}`
      const { result } = await runPlain('telegram', () => new Response(huge, { status: 200 }))
      expect(result).toEqual({ ok: false, error: 'unknown', retryable: true })
    })
  })

  describe('Discord', () => {
    it('posts to the webhook with wait=true and classifies responses', async () => {
      const success = await runPlain('discord', successResponders.discord)
      expect(success.result).toEqual({ ok: true })
      const [call] = success.fake.calls
      expect(call.url).toBe('https://discord.com/api/webhooks/123456789/abcdefghijklmnop?wait=true')
      expect(call.init.method).toBe('POST')
      expect(call.init.redirect).toBe('manual')
      expect(headerEntries(call.init)).toEqual([['content-type', 'application/json']])
      expect(call.init.body).toBe(JSON.stringify({ content: TEXT }))
    })

    it('classifies permanent HTTP rejections', async () => {
      for (const status of [301, 302, 400, 401, 403, 404, 405, 413, 422, 431]) {
        const { result } = await runPlain('discord', () =>
          jsonResponse({ message: 'error' }, status),
        )
        expect(result, String(status)).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
      }
    })

    it('classifies 408, 425, 429 retry_after with header fallback, and 5xx', async () => {
      const timeout = await runPlain('discord', () => jsonResponse({ message: 'timeout' }, 408))
      expect(timeout.result).toEqual({ ok: false, error: 'timeout', retryable: true })
      const tooEarly = await runPlain('discord', () => jsonResponse({ message: 'early' }, 425))
      expect(tooEarly.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      const limited = await runPlain('discord', () =>
        jsonResponse({ message: 'rate limited', retry_after: 1.5, global: false }, 429),
      )
      expect(limited.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 1500,
      })
      const headerFallback = await runPlain('discord', () =>
        jsonResponse({ message: 'rate limited' }, 429, { 'retry-after': '20' }),
      )
      expect(headerFallback.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 20_000,
      })
      const noWait = await runPlain('discord', () => new Response(null, { status: 429 }))
      expect(noWait.result).toEqual({ ok: false, error: 'rate_limited', retryable: true })
      const serverError = await runPlain('discord', () => jsonResponse({}, 500))
      expect(serverError.result).toEqual({
        ok: false,
        error: 'http_error',
        retryable: true,
      })
    })
  })

  describe('Feishu', () => {
    it('posts text without signing fields when no secret is configured', async () => {
      const config = { webhookUrl: configs.feishu.webhookUrl }
      const { result, fake } = await runPlain(
        'feishu',
        () => jsonResponse({ code: 0, msg: 'success', data: {} }),
        config,
      )
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      expect(call.url).toBe(configs.feishu.webhookUrl)
      expect(call.init.method).toBe('POST')
      expect(call.init.redirect).toBe('manual')
      expect(headerEntries(call.init)).toEqual([['content-type', 'application/json']])
      expect(call.init.body).toBe(JSON.stringify({ msg_type: 'text', content: { text: TEXT } }))
    })

    it('signs with timestamp + newline + secret as the HMAC key', async () => {
      const { result, fake } = await runPlain('feishu', () =>
        jsonResponse({ code: 0, msg: 'success' }),
      )
      expect(result).toEqual({ ok: true })
      const body: unknown = JSON.parse(String(fake.calls[0].init.body))
      expect(body).toEqual({
        msg_type: 'text',
        content: { text: TEXT },
        timestamp: NOW_SECONDS,
        sign: 'YpT3YxRYwJMD/xBuHHeVXWBLI//IonyVN0RSGZgpHAo=',
      })
      const independent = createHmac('sha256', `${NOW_SECONDS}\n${configs.feishu.secret}`)
        .update('')
        .digest('base64')
      expect(independent).toBe('YpT3YxRYwJMD/xBuHHeVXWBLI//IonyVN0RSGZgpHAo=')
    })

    it('accepts the legacy StatusCode success field', async () => {
      const { result } = await runPlain('feishu', () =>
        jsonResponse({ StatusCode: 0, StatusMessage: 'success' }),
      )
      expect(result).toEqual({ ok: true })
    })

    it('treats documented permanent business codes as rejected', async () => {
      for (const code of [9499, 19001, 19002, 19007, 19021, 19022, 19024, 11246, 230051]) {
        const { result } = await runPlain('feishu', () => jsonResponse({ code, msg: 'fail' }))
        expect(result, String(code)).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
      }
    })

    it('treats business rate limiting and 429 as rate_limited', async () => {
      const business = await runPlain('feishu', () =>
        jsonResponse({ code: 11232, msg: 'rate limit' }, 200, { 'retry-after': '30' }),
      )
      expect(business.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 30_000,
      })
      const http = await runPlain(
        'feishu',
        () => new Response(null, { status: 429, headers: { 'retry-after': '120' } }),
      )
      expect(http.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 120_000,
      })
    })

    it('maps unknown business codes to http_error, 5xx to http_error, malformed bodies to unknown', async () => {
      const business = await runPlain('feishu', () => jsonResponse({ code: 400001, msg: 'x' }))
      expect(business.result).toEqual({
        ok: false,
        error: 'http_error',
        retryable: true,
      })
      const serverError = await runPlain('feishu', () => jsonResponse({}, 502))
      expect(serverError.result).toEqual({
        ok: false,
        error: 'http_error',
        retryable: true,
      })
      const notJson = await runPlain('feishu', () => new Response('ok', { status: 200 }))
      expect(notJson.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      const noCode = await runPlain('feishu', () => jsonResponse({ msg: 'success' }))
      expect(noCode.result).toEqual({ ok: false, error: 'unknown', retryable: true })
    })

    it('does not treat HTTP 200 without business code 0 as success', async () => {
      const { result } = await runPlain('feishu', () => jsonResponse({ code: 19021 }))
      expect(result).toEqual({ ok: false, error: 'rejected', retryable: false })
    })
  })

  describe('DingTalk', () => {
    it('posts text without signing query parameters when no secret is configured', async () => {
      const config = { webhookUrl: configs.dingtalk.webhookUrl }
      const { result, fake } = await runPlain(
        'dingtalk',
        () => jsonResponse({ errcode: 0, errmsg: 'ok' }),
        config,
      )
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      expect(call.url).toBe(configs.dingtalk.webhookUrl)
      expect(call.init.method).toBe('POST')
      expect(call.init.redirect).toBe('manual')
      expect(headerEntries(call.init)).toEqual([['content-type', 'application/json']])
      expect(call.init.body).toBe(JSON.stringify({ msgtype: 'text', text: { content: TEXT } }))
    })

    it('signs with millisecond timestamp and URL-encoded base64 signature', async () => {
      const { result, fake } = await runPlain('dingtalk', () =>
        jsonResponse({ errcode: 0, errmsg: 'ok' }),
      )
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      const url = new URL(call.url)
      expect(url.pathname).toBe('/robot/send')
      expect(url.searchParams.get('access_token')).toBe('abcdef1234567890')
      expect(url.searchParams.get('timestamp')).toBe(String(NOW_MS))
      const expectedSign = 'mHgE3KdQ1XceeH3jmmOj26GTsOEKPGD25KSn6u/HQk8='
      expect(url.searchParams.get('sign')).toBe(expectedSign)
      expect(call.url).toContain(`sign=${encodeURIComponent(expectedSign)}`)
      const independent = createHmac('sha256', configs.dingtalk.secret)
        .update(`${NOW_MS}\n${configs.dingtalk.secret}`)
        .digest('base64')
      expect(independent).toBe(expectedSign)
      expect(call.init.body).toBe(JSON.stringify({ msgtype: 'text', text: { content: TEXT } }))
    })

    it('treats documented permanent business codes as rejected', async () => {
      for (const errcode of [310000, 300001, 40035, 400102, 450103]) {
        const { result } = await runPlain('dingtalk', () =>
          jsonResponse({ errcode, errmsg: 'fail' }),
        )
        expect(result, String(errcode)).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
      }
    })

    it('classifies rate limits, other business errors, 5xx, and malformed bodies', async () => {
      const limited = await runPlain('dingtalk', () =>
        jsonResponse({ errcode: 130101, errmsg: 'send too fast, exceed 20 times per minute' }),
      )
      expect(limited.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
      })
      const httpLimited = await runPlain(
        'dingtalk',
        () => new Response(null, { status: 429, headers: { 'retry-after': '90' } }),
      )
      expect(httpLimited.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 90_000,
      })
      const business = await runPlain('dingtalk', () =>
        jsonResponse({ errcode: 400001, errmsg: 'system error' }),
      )
      expect(business.result).toEqual({
        ok: false,
        error: 'http_error',
        retryable: true,
      })
      const serverError = await runPlain('dingtalk', () => jsonResponse({}, 503))
      expect(serverError.result).toEqual({
        ok: false,
        error: 'http_error',
        retryable: true,
      })
      const notJson = await runPlain('dingtalk', () => new Response('ok', { status: 200 }))
      expect(notJson.result).toEqual({ ok: false, error: 'unknown', retryable: true })
      const noCode = await runPlain('dingtalk', () => jsonResponse({ errmsg: 'ok' }))
      expect(noCode.result).toEqual({ ok: false, error: 'unknown', retryable: true })
    })

    it('does not treat HTTP 200 without errcode 0 as success', async () => {
      const { result } = await runPlain('dingtalk', () =>
        jsonResponse({ errcode: 310000, errmsg: 'sign not match' }),
      )
      expect(result).toEqual({ ok: false, error: 'rejected', retryable: false })
    })
  })

  describe('generic webhook', () => {
    it('builds the Standard Webhooks request and signature', async () => {
      const expectedBody = JSON.stringify({
        id: EVENT_ID,
        type: EVENT_TYPE,
        created_at: NOW,
        data: CONTENT,
      })
      const expectedBodyLiteral =
        '{"id":"evt-20261227-001","type":"operation","created_at":"2026-12-27T08:00:00.000Z","data":{"title":"Loom 提醒","lines":["a.example 即将到期","b.example"],"url":"https://loom.example.com/domains"}}'
      expect(expectedBody).toBe(expectedBodyLiteral)
      const expectedSignature = 'v1,kOrF9PYTto4/cx9yPVwsOJFaBXWxufrWZVOguzdiX/c='
      const independent = `v1,${createHmac('sha256', configs.webhook.secret)
        .update(`${EVENT_ID}.${NOW_SECONDS}.${expectedBody}`)
        .digest('base64')}`
      expect(independent).toBe(expectedSignature)

      const { result, fake } = await runPlain('webhook', () => new Response(null, { status: 200 }))
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      expect(call.url).toBe(configs.webhook.url)
      expect(call.init.method).toBe('POST')
      expect(call.init.redirect).toBe('manual')
      expect(headerEntries(call.init)).toEqual([
        ['content-type', 'application/json'],
        ['webhook-id', EVENT_ID],
        ['webhook-signature', expectedSignature],
        ['webhook-timestamp', NOW_SECONDS],
      ])
      expect(call.init.body).toBe(expectedBodyLiteral)
    })

    it('sends the idempotency header without signature headers when no secret is configured', async () => {
      const fake = createFakeFetch(() => new Response(null, { status: 204 }))
      const result = await sendNotificationWithConfig({
        type: 'webhook',
        config: { url: configs.webhook.url },
        content: CONTENT,
        eventId: EVENT_ID,
        eventType: EVENT_TYPE,
        now: NOW,
        fetch: fake.fetch,
      })
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      expect(headerEntries(call.init)).toEqual([
        ['content-type', 'application/json'],
        ['webhook-id', EVENT_ID],
      ])
      const body: unknown = JSON.parse(String(call.init.body))
      expect(body).toEqual({
        id: EVENT_ID,
        type: EVENT_TYPE,
        created_at: NOW,
        data: CONTENT,
      })
    })

    it('uses createdAt for body created_at while signing with now', async () => {
      const createdAt = '2026-12-27T16:30:45+08:00'
      const normalizedCreatedAt = '2026-12-27T08:30:45.000Z'
      const expectedBody = JSON.stringify({
        id: EVENT_ID,
        type: EVENT_TYPE,
        created_at: normalizedCreatedAt,
        data: CONTENT,
      })
      const expectedSignature = `v1,${createHmac('sha256', configs.webhook.secret)
        .update(`${EVENT_ID}.${NOW_SECONDS}.${expectedBody}`)
        .digest('base64')}`
      const { result, fake } = await runPlain(
        'webhook',
        () => new Response(null, { status: 204 }),
        undefined,
        { createdAt, now: '2026-12-27T16:00:00+08:00' },
      )
      expect(result).toEqual({ ok: true })
      const [call] = fake.calls
      expect(call.init.body).toBe(expectedBody)
      expect(headerEntries(call.init)).toContainEqual(['webhook-timestamp', NOW_SECONDS])
      expect(headerEntries(call.init)).toContainEqual(['webhook-signature', expectedSignature])
      const body = parseBodyObject(call.init.body)
      expect(body.created_at).toBe(normalizedCreatedAt)
    })

    it('classifies 408 as a retryable timeout', async () => {
      const { result } = await runPlain('webhook', () => jsonResponse({}, 408))
      expect(result).toEqual({ ok: false, error: 'timeout', retryable: true })
    })

    it('classifies 425 as a retryable unknown error', async () => {
      const { result } = await runPlain('webhook', () => jsonResponse({}, 425))
      expect(result).toEqual({ ok: false, error: 'unknown', retryable: true })
    })

    it('does not follow redirects and treats 3xx/4xx as permanent rejected', async () => {
      const redirect = await runPlain(
        'webhook',
        () =>
          new Response(null, { status: 302, headers: { location: 'https://other.example.com/' } }),
      )
      expect(redirect.result).toEqual({
        ok: false,
        error: 'rejected',
        retryable: false,
      })
      expect(redirect.fake.calls).toHaveLength(1)
      expect(redirect.fake.calls[0].init.redirect).toBe('manual')
      for (const status of [301, 307, 400, 401, 403, 404, 418]) {
        const { result } = await runPlain('webhook', () => jsonResponse({}, status))
        expect(result, String(status)).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
      }
    })

    it('classifies 429 with Retry-After, 5xx, and unexpected statuses', async () => {
      const limited = await runPlain(
        'webhook',
        () => new Response(null, { status: 429, headers: { 'retry-after': '7200' } }),
      )
      expect(limited.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
        retryAfterMs: 7_200_000,
      })
      const noWait = await runPlain('webhook', () => new Response(null, { status: 429 }))
      expect(noWait.result).toEqual({
        ok: false,
        error: 'rate_limited',
        retryable: true,
      })
      for (const status of [500, 502, 503]) {
        const { result } = await runPlain('webhook', () => jsonResponse({}, status))
        expect(result, String(status)).toEqual({
          ok: false,
          error: 'http_error',
          retryable: true,
        })
      }
    })
  })

  describe('Standard Webhooks secret formats', () => {
    it('uses decoded bytes for whsec_ secrets and raw UTF-8 otherwise', async () => {
      const rawKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
      const prefixedSecret = `whsec_${bytesToBase64(rawKey)}`
      const plainSecret = bytesToBase64(rawKey)
      const expectedBody = JSON.stringify({
        id: EVENT_ID,
        type: EVENT_TYPE,
        created_at: NOW,
        data: CONTENT,
      })
      const message = `${EVENT_ID}.${NOW_SECONDS}.${expectedBody}`
      const prefixedSignature = `v1,${createHmac('sha256', rawKey).update(message).digest('base64')}`
      const plainSignature = `v1,${createHmac('sha256', plainSecret).update(message).digest('base64')}`
      expect(prefixedSignature).not.toBe(plainSignature)

      const prefixed = await runPlain('webhook', () => new Response(null, { status: 204 }), {
        url: configs.webhook.url,
        secret: prefixedSecret,
      })
      expect(prefixed.result).toEqual({ ok: true })
      expect(prefixed.fake.calls[0].init.body).toBe(expectedBody)
      expect(headerEntries(prefixed.fake.calls[0].init)).toContainEqual([
        'webhook-signature',
        prefixedSignature,
      ])

      const plain = await runPlain('webhook', () => new Response(null, { status: 204 }), {
        url: configs.webhook.url,
        secret: plainSecret,
      })
      expect(plain.result).toEqual({ ok: true })
      expect(plain.fake.calls[0].init.body).toBe(expectedBody)
      expect(headerEntries(plain.fake.calls[0].init)).toContainEqual([
        'webhook-signature',
        plainSignature,
      ])
    })

    it('returns permanent invalid_config for malformed whsec_ secrets without sending', async () => {
      for (const secret of ['whsec_', 'whsec_abc', 'whsec_not!base64', 'whsec_====']) {
        const { result, fake } = await runPlain('webhook', successResponders.webhook, {
          url: configs.webhook.url,
          secret,
        })
        expect(result, secret).toEqual({
          ok: false,
          error: 'invalid_config',
          retryable: false,
        })
        expect(fake.calls, secret).toHaveLength(0)
      }
    })
  })

  describe('Retry-After header dates', () => {
    for (const type of TYPES) {
      it(`${type}: converts an HTTP-date relative to now`, async () => {
        const { result } = await runPlain(
          type,
          () => new Response(null, { status: 429, headers: { 'retry-after': FUTURE_RETRY_DATE } }),
          undefined,
          { now: DATE_TEST_NOW },
        )
        expect(result).toEqual({
          ok: false,
          error: 'rate_limited',
          retryable: true,
          retryAfterMs: 30_000,
        })
      })

      it(`${type}: clamps a past HTTP-date to zero`, async () => {
        const { result } = await runPlain(
          type,
          () => new Response(null, { status: 429, headers: { 'retry-after': FUTURE_RETRY_DATE } }),
        )
        expect(result).toEqual({
          ok: false,
          error: 'rate_limited',
          retryable: true,
          retryAfterMs: 0,
        })
      })
    }
  })

  describe('transport and pipeline', () => {
    it('flags every request as redirect manual', async () => {
      for (const type of TYPES) {
        const { fake } = await runPlain(type, successResponders[type])
        expect(fake.calls[0].init.redirect, type).toBe('manual')
      }
    })

    it('returns timeout after 10 seconds when fetch never settles', async () => {
      vi.useFakeTimers()
      try {
        for (const type of TYPES) {
          const fake = createPendingFetch()
          let settled = false
          const pending = sendNotificationWithConfig({
            type,
            config: configs[type],
            content: CONTENT,
            eventId: EVENT_ID,
            eventType: EVENT_TYPE,
            now: NOW,
            fetch: fake.fetch,
          }).then((value) => {
            settled = true
            return value
          })
          // 等适配器完成签名并真正发起请求（此时超时定时器已注册），再推进假时钟。
          await fake.started
          await vi.advanceTimersByTimeAsync(NOTIFICATION_REQUEST_TIMEOUT_MS - 1)
          expect(settled, type).toBe(false)
          await vi.advanceTimersByTimeAsync(1)
          await expect(pending, type).resolves.toEqual({
            ok: false,
            error: 'timeout',
            retryable: true,
          })
          expect(fake.calls, type).toHaveLength(1)
        }
      } finally {
        vi.useRealTimers()
      }
    })

    it('returns network for fetch failures', async () => {
      for (const type of TYPES) {
        const { result } = await runPlain(type, async () => {
          throw new TypeError('fetch failed')
        })
        expect(result, type).toEqual({ ok: false, error: 'network', retryable: true })
      }
    })

    it('cancels and releases the response reader when reading fails', async () => {
      let cancelled = 0
      let released = 0
      const reader: TestBodyReader = {
        read: async () => {
          throw new Error('stream failed')
        },
        cancel: async () => {
          cancelled += 1
        },
        releaseLock: () => {
          released += 1
        },
      }
      const { result } = await runPlain('telegram', () => responseWithReader(reader))
      expect(result).toEqual({ ok: false, error: 'network', retryable: true })
      expect(cancelled).toBe(1)
      expect(released).toBe(1)
    })

    it('cancels and releases the response reader when the body exceeds the limit', async () => {
      let cancelled = 0
      let released = 0
      let reads = 0
      const reader: TestBodyReader = {
        read: async () => {
          reads += 1
          if (reads === 1) {
            return { done: false, value: new Uint8Array(NOTIFICATION_RESPONSE_MAX_BYTES + 1) }
          }
          return { done: true }
        },
        cancel: async () => {
          cancelled += 1
        },
        releaseLock: () => {
          released += 1
        },
      }
      const { result } = await runPlain('telegram', () => responseWithReader(reader))
      expect(result).toEqual({ ok: false, error: 'unknown', retryable: true })
      expect(cancelled).toBe(1)
      expect(released).toBe(1)
    })

    it('cancels and releases the response reader when reading times out', async () => {
      vi.useFakeTimers()
      try {
        let cancelled = 0
        let released = 0
        let markStarted: (() => void) | undefined
        const started = new Promise<void>((resolve) => {
          markStarted = resolve
        })
        const reader: TestBodyReader = {
          read: () => {
            markStarted?.()
            return new Promise<{ done: boolean; value?: Uint8Array }>(() => {})
          },
          cancel: async () => {
            cancelled += 1
          },
          releaseLock: () => {
            released += 1
          },
        }
        const fake = createFakeFetch(() => responseWithReader(reader))
        const pending = sendNotificationWithConfig({
          type: 'telegram',
          config: configs.telegram,
          content: CONTENT,
          eventId: EVENT_ID,
          eventType: EVENT_TYPE,
          now: NOW,
          fetch: fake.fetch,
        })
        await started
        await vi.advanceTimersByTimeAsync(NOTIFICATION_REQUEST_TIMEOUT_MS)
        await expect(pending).resolves.toEqual({
          ok: false,
          error: 'timeout',
          retryable: true,
        })
        await vi.advanceTimersByTimeAsync(0)
        expect(cancelled).toBe(1)
        expect(released).toBe(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('returns invalid_config for invalid plaintext configuration without sending', async () => {
      const cases: readonly [NotificationChannelType, unknown][] = [
        ['webhook', { url: 'http://localhost/hook' }],
        ['webhook', { url: 'https://hooks.example.com/hook', extra: true }],
        ['webhook', { url: configs.webhook.url, secret: 'whsec_not!base64' }],
        ['telegram', { botToken: 'bad', chatId: '1' }],
        ['discord', { webhookUrl: 'https://example.com/api/webhooks/1/2' }],
        ['feishu', { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/short' }],
        ['dingtalk', { webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=short' }],
      ]
      for (const [type, config] of cases) {
        const { result, fake } = await runPlain(type, successResponders[type], config)
        expect(result, `${type}:${JSON.stringify(config)}`).toEqual({
          ok: false,
          error: 'invalid_config',
          retryable: false,
        })
        expect(fake.calls).toHaveLength(0)
      }
    })

    it('never leaks credentials, secrets, or full URLs in serialized results', async () => {
      const results: { label: string; result: NotificationSendResult }[] = []
      for (const type of TYPES) {
        const success = await runPlain(type, successResponders[type])
        results.push({ label: `${type}:success`, result: success.result })
        const rejected = await runPlain(type, rejectedResponders[type])
        results.push({ label: `${type}:rejected`, result: rejected.result })
        const limited = await runPlain(type, rateLimitedResponders[type])
        results.push({ label: `${type}:rate_limited`, result: limited.result })
        const serverError = await runPlain(type, serverErrorResponders[type])
        results.push({ label: `${type}:http_error`, result: serverError.result })
        const network = await runPlain(type, async () => {
          throw new TypeError('fetch failed')
        })
        results.push({ label: `${type}:network`, result: network.result })
        const invalid = await runPlain(type, successResponders[type], { invalid: true })
        results.push({ label: `${type}:invalid_config`, result: invalid.result })
      }
      vi.useFakeTimers()
      try {
        const timeoutFake = createPendingFetch()
        const pending = sendNotificationWithConfig({
          type: 'telegram',
          config: configs.telegram,
          content: CONTENT,
          eventId: EVENT_ID,
          eventType: EVENT_TYPE,
          now: NOW,
          fetch: timeoutFake.fetch,
        })
        await timeoutFake.started
        await vi.advanceTimersByTimeAsync(NOTIFICATION_REQUEST_TIMEOUT_MS)
        results.push({ label: 'telegram:timeout', result: await pending })
      } finally {
        vi.useRealTimers()
      }
      const sensitiveValues = [
        configs.webhook.url,
        configs.webhook.secret,
        configs.telegram.botToken,
        configs.discord.webhookUrl,
        configs.feishu.webhookUrl,
        configs.feishu.secret,
        configs.dingtalk.webhookUrl,
        configs.dingtalk.secret,
        'access_token=abcdef1234567890',
      ]
      for (const { label, result } of results) {
        const serialized = JSON.stringify(result)
        for (const value of sensitiveValues) {
          expect(serialized, `${label} leaked ${value}`).not.toContain(value)
        }
        expect(Object.keys(result), label).not.toContain('url')
        expect(Object.keys(result), label).not.toContain('headers')
        expect(Object.keys(result), label).not.toContain('body')
      }
      expect(results.map(({ result }) => (result.ok ? 'ok' : result.error))).toEqual(
        expect.arrayContaining([
          'ok',
          'rejected',
          'rate_limited',
          'http_error',
          'network',
          'invalid_config',
          'timeout',
        ]),
      )
    })
  })

  describe('entry argument validation', () => {
    it('throws RangeError synchronously for invalid channel types without reading the database or sending', () => {
      for (const type of ['sms', 'webhook ', 'Telegram', '', undefined, 42]) {
        const plainFake = createFakeFetch(successResponders.webhook)
        expect(
          () => callPlainWithOverrides({ type, fetch: plainFake.fetch }),
          String(type),
        ).toThrow(RangeError)
        expect(plainFake.calls, String(type)).toHaveLength(0)
        let reads = 0
        let writes = 0
        const countingDb: Database = {
          async run(): Promise<{ lastRowId: number | null; changes: number }> {
            writes += 1
            return { lastRowId: null, changes: 0 }
          },
          async all<T>(): Promise<T[]> {
            reads += 1
            return []
          },
        }
        const encryptedFake = createFakeFetch(successResponders.telegram)
        expect(
          () => callEncryptedWithOverrides(countingDb, { type, fetch: encryptedFake.fetch }),
          String(type),
        ).toThrow(RangeError)
        expect(encryptedFake.calls, String(type)).toHaveLength(0)
        expect({ reads, writes }, String(type)).toEqual({ reads: 0, writes: 0 })
      }
    })

    it('throws RangeError synchronously for invalid now values', () => {
      const invalidValues: unknown[] = ['2026-12-27', '2026-12-27T08:00:00', 'garbage', 123]
      for (const now of invalidValues) {
        const plainFake = createFakeFetch(successResponders.webhook)
        expect(() => callPlainWithOverrides({ now, fetch: plainFake.fetch }), String(now)).toThrow(
          RangeError,
        )
        expect(plainFake.calls).toHaveLength(0)
        const encryptedFake = createFakeFetch(successResponders.telegram)
        expect(
          () =>
            callEncryptedWithOverrides(failingReadDb, {
              now,
              fetch: encryptedFake.fetch,
            }),
          String(now),
        ).toThrow(RangeError)
        expect(encryptedFake.calls).toHaveLength(0)
      }
    })

    it('throws synchronously for invalid content', () => {
      const invalidContents: unknown[] = [
        { title: '', lines: [] },
        { title: 't', lines: Array.from({ length: 201 }, () => 'x') },
        { title: 't', lines: ['x'.repeat(1001)] },
      ]
      for (const content of invalidContents) {
        const fake = createFakeFetch(successResponders.webhook)
        expect(() => callPlainWithOverrides({ content, fetch: fake.fetch })).toThrow()
        expect(fake.calls).toHaveLength(0)
        expect(() =>
          callEncryptedWithOverrides(failingReadDb, {
            content,
            fetch: fake.fetch,
          }),
        ).toThrow()
        expect(fake.calls).toHaveLength(0)
      }
    })

    it('throws RangeError synchronously for invalid eventId values', () => {
      for (const eventId of ['', 'line\nbreak', '中文', 'a'.repeat(129), 'a b']) {
        const fake = createFakeFetch(successResponders.webhook)
        expect(() => callPlainWithOverrides({ eventId, fetch: fake.fetch }), eventId).toThrow(
          RangeError,
        )
        expect(fake.calls).toHaveLength(0)
        expect(() =>
          callEncryptedWithOverrides(failingReadDb, { eventId, fetch: fake.fetch }),
        ).toThrow(RangeError)
        expect(fake.calls).toHaveLength(0)
      }
    })

    it('requires eventType and rejects values outside the contract', () => {
      for (const eventType of [undefined, 'notification', 'other']) {
        expect(() => callPlainWithOverrides({ eventType }), String(eventType)).toThrow(RangeError)
      }
    })

    it('validates createdAt when provided', () => {
      expect(() => callPlainWithOverrides({ createdAt: 'garbage' })).toThrow(RangeError)
      expect(() => callPlainWithOverrides({ createdAt: '2026-12-27' })).toThrow(RangeError)
    })

    it('accepts a 128-character visible ASCII eventId and normalizes now', async () => {
      const fake = createFakeFetch(successResponders.webhook)
      const eventId = 'a'.repeat(128)
      const result = await sendNotificationWithConfig({
        type: 'webhook',
        config: configs.webhook,
        content: CONTENT,
        eventId,
        eventType: EVENT_TYPE,
        now: '2026-12-27T16:00:00+08:00',
        fetch: fake.fetch,
      })
      expect(result).toEqual({ ok: true })
      expect(headerEntries(fake.calls[0].init)).toContainEqual(['webhook-id', eventId])
      expect(headerEntries(fake.calls[0].init)).toContainEqual(['webhook-timestamp', NOW_SECONDS])
      expect(parseBodyObject(fake.calls[0].init.body).created_at).toBe(NOW)
    })
  })

  describe('notification content adaptation', () => {
    for (const type of TYPES) {
      describe(type, () => {
        it('keeps content whose payload exactly fills the budget', async () => {
          const exact = buildExactBudgetContent(type)
          const payload = await runContentScenario(type, exact)
          expectFullContent(type, payload, exact)
          if (type === 'telegram' || type === 'discord') {
            expect(payload.renderedText.length, type).toBe(BUDGETS[type])
            expect(Array.from(payload.renderedText).length, type).toBe(BUDGETS[type])
          } else {
            expect(payload.bodyBytes, type).toBe(BUDGETS[type])
          }
        })

        it('truncates content one line over budget with the correct omitted count', async () => {
          const exact = buildExactBudgetContent(type)
          const over: NotificationContent = {
            title: exact.title,
            lines: [...exact.lines, 'overflow'],
          }
          const payload = await runContentScenario(type, over)
          expectTruncatedContent(type, payload, over)
        })

        it('truncates 200 lines of 1000 characters preserving order and hint', async () => {
          const content: NotificationContent = {
            title: 'Loom 提醒',
            lines: Array.from({ length: 200 }, () => 'x'.repeat(1000)),
          }
          const payload = await runContentScenario(type, content)
          expectTruncatedContent(type, payload, content)
          expect(payload.contentLines.length, type).toBeLessThan(200)
        })

        it('keeps all-Chinese content within the budget', async () => {
          const content: NotificationContent = {
            title: '到期提醒',
            lines: Array.from({ length: 200 }, () => '中'.repeat(1000)),
          }
          const payload = await runContentScenario(type, content)
          expectTruncatedContent(type, payload, content)
        })

        it('handles content without a link', async () => {
          const content: NotificationContent = {
            title: '无链接通知',
            lines: ['第一行', '第二行'],
          }
          const payload = await runContentScenario(type, content)
          expectFullContent(type, payload, content)
          expect(payload.url, type).toBeNull()
        })

        it('replaces line breaks in the title and lines so each item stays on one line', async () => {
          const content: NotificationContent = {
            title: '标题\n第二行',
            lines: ['第一行\r\n第二行', '普通行'],
            url: 'https://loom.example.com/domains',
          }
          const normalized: NotificationContent = {
            title: '标题 第二行',
            lines: ['第一行 第二行', '普通行'],
            url: 'https://loom.example.com/domains',
          }
          const payload = await runContentScenario(type, content)
          expectFullContent(type, payload, normalized)
          expect(payload.renderedText.split('\n')).toEqual([
            '标题 第二行',
            '第一行 第二行',
            '普通行',
            'https://loom.example.com/domains',
          ])
          expect(payload.renderedText).not.toContain('\r')
        })

        it('handles a 2048-character link according to link priority and budget', async () => {
          const content: NotificationContent = {
            title: 'L',
            lines: Array.from({ length: 100 }, () => '中'.repeat(1000)),
            url: LONG_URL,
          }
          const payload = await runContentScenario(type, content)
          if (type === 'discord') {
            expect(payload.url, type).toBeNull()
            expectTruncatedContent(type, payload, content)
          } else {
            expect(payload.url, type).toBe(LONG_URL)
            expect(payload.renderedText.endsWith(`\n${LONG_URL}`), type).toBe(true)
            expectTruncatedContent(type, payload, content)
          }
        })

        it('keeps the site link at the end when long content is truncated', async () => {
          const content: NotificationContent = {
            title: 'Loom 关键操作',
            lines: Array.from({ length: 200 }, () => '中'.repeat(1000)),
            url: 'https://loom.example/',
          }
          const payload = await runContentScenario(type, content)
          expectTruncatedContent(type, payload, content)
          expect(payload.url, type).toBe(content.url)
          expect(payload.renderedText.split('\n').at(-1), type).toBe(content.url)
        })

        it('keeps a 200-character title ahead of content lines', async () => {
          const content: NotificationContent = {
            title: '标'.repeat(200),
            lines: Array.from({ length: 200 }, () => 'x'.repeat(1000)),
          }
          const payload = await runContentScenario(type, content)
          expect(payload.title, type).toBe(content.title)
          expectTruncatedContent(type, payload, content)
        })

        it('handles a single maximum-length Unicode line without partial lines', async () => {
          if (type === 'discord') {
            const content: NotificationContent = {
              title: '单行超限',
              lines: ['😀'.repeat(1000)],
            }
            const payload = await runContentScenario(type, content)
            expect(payload.title, type).toBe(content.title)
            expect(payload.contentLines, type).toEqual([])
            expect(payload.hint, type).toBe(truncationHintFor(1))
            expect(payload.url, type).toBeNull()
            return
          }
          if (type === 'telegram') {
            const content: NotificationContent = {
              title: '😀'.repeat(200),
              lines: ['😀'.repeat(1000)],
              url: LONG_URL,
            }
            const payload = await runContentScenario(type, content)
            expect(payload.title, type).toBe(content.title)
            expect(payload.contentLines, type).toEqual([])
            expect(payload.hint, type).toBe(truncationHintFor(1))
            expect(payload.url, type).toBe(LONG_URL)
            return
          }
          const content: NotificationContent = {
            title: '😀'.repeat(200),
            lines: ['😀'.repeat(1000)],
            url: LONG_URL,
          }
          const payload = await runContentScenario(type, content)
          expectFullContent(type, payload, content)
        })
      })
    }

    it('omits a Discord link that cannot fit without counting it in the hint', async () => {
      const content: NotificationContent = {
        title: '链接过长',
        lines: ['第一行', '第二行'],
        url: LONG_URL,
      }
      const payload = await runContentScenario('discord', content)
      expect(payload.url).toBeNull()
      expect(payload.hint).toBeNull()
      expect(payload.title).toBe(content.title)
      expect(payload.contentLines).toEqual(content.lines)
      expect(payload.renderedText).toBe(
        renderContent({ title: content.title, lines: content.lines }),
      )
    })

    it('truncates an overflowing title and keeps a hint for omitted lines', () => {
      const content: NotificationContent = {
        title: 'abcdefghijklmnopqrst',
        lines: ['xxxxxxxxxxxxxxxxxxxx'],
        url: LONG_URL,
      }
      const adapted = adaptNotificationContent(
        content,
        (candidate) => renderContent(candidate).length <= 15,
      )
      expect(adapted.title).toBe('abc')
      expect(adapted.lines).toEqual([truncationHintFor(1)])
      expect(adapted.url).toBeUndefined()
    })

    it('falls back to the shortest hint and truncates the title when needed', () => {
      const content: NotificationContent = {
        title: 'abcdefghij',
        lines: ['line-long'],
        url: LONG_URL,
      }
      const adapted = adaptNotificationContent(
        content,
        (candidate) => renderContent(candidate).length <= 6,
      )
      expect(adapted.title).toBe('abcd')
      expect(adapted.lines).toEqual(['…'])
      expect(adapted.url).toBeUndefined()
    })
  })
})

describe('notification config key storage failures', () => {
  it('returns retryable unknown when reading the key fails', async () => {
    const fake = createFakeFetch(successResponders.telegram)
    const result = await sendNotification({
      db: failingReadDb,
      type: 'telegram',
      configEncrypted: 'v1:AAAA',
      content: CONTENT,
      eventId: EVENT_ID,
      eventType: EVENT_TYPE,
      now: NOW,
      fetch: fake.fetch,
    })
    expect(result).toEqual({ ok: false, error: 'unknown', retryable: true })
    expect(fake.calls).toHaveLength(0)
  })

  it('does not create a missing key and returns invalid_config without sending', async () => {
    let writes = 0
    const missingKeyDb: Database = {
      async run(): Promise<{ lastRowId: number | null; changes: number }> {
        writes += 1
        throw new Error('D1_ERROR: database is locked')
      },
      async all<T>(sql: string): Promise<T[]> {
        if (sql.startsWith('INSERT')) {
          writes += 1
          throw new Error('D1_ERROR: database is locked')
        }
        return []
      },
    }
    const fake = createFakeFetch(successResponders.telegram)
    const result = await sendNotification({
      db: missingKeyDb,
      type: 'telegram',
      configEncrypted: 'v1:AAAA',
      content: CONTENT,
      eventId: EVENT_ID,
      eventType: EVENT_TYPE,
      now: NOW,
      fetch: fake.fetch,
    })
    expect(result).toEqual({ ok: false, error: 'invalid_config', retryable: false })
    expect(fake.calls).toHaveLength(0)
    expect(writes).toBe(0)
  })
})

for (const [engineName, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`notification sender persistence (${engineName})`, () => {
    let fixture: Fixture | undefined

    beforeAll(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
    })

    afterAll(async () => {
      await fixture?.close()
      fixture = undefined
    })

    beforeEach(async () => {
      if (fixture === undefined) throw new Error('Fixture not initialized')
      await fixture.db.run('DELETE FROM app_settings WHERE key = ?', [
        NOTIFICATION_CONFIG_KEY_SETTING,
      ])
    })

    const requireDb = (): Database => {
      if (fixture === undefined) throw new Error('Fixture not initialized')
      return fixture.db
    }

    const encryptFor = async (config: unknown): Promise<string> => {
      const keyResult = await getOrCreateNotificationConfigKey(requireDb(), NOW)
      if (!keyResult.ok) throw new Error(`Failed to load key: ${keyResult.reason}`)
      return encryptNotificationConfig(config, keyResult.key)
    }

    it('returns invalid_config for tampered ciphertext without sending', async () => {
      const db = requireDb()
      const encrypted = await encryptFor(configs.telegram)
      const fake = createFakeFetch(successResponders.telegram)
      const result = await sendNotification({
        db,
        type: 'telegram',
        configEncrypted: flipCiphertextCharacter(encrypted),
        content: CONTENT,
        eventId: EVENT_ID,
        eventType: EVENT_TYPE,
        now: NOW,
        fetch: fake.fetch,
      })
      expect(result).toEqual({
        ok: false,
        error: 'invalid_config',
        retryable: false,
      })
      expect(fake.calls).toHaveLength(0)
    })

    it('does not write app_settings rows when sending a bad ciphertext without a key', async () => {
      const db = requireDb()
      const before = await db.all<{ key: string }>('SELECT key FROM app_settings ORDER BY key')
      expect(before).toEqual([])
      const fake = createFakeFetch(successResponders.telegram)
      const result = await sendNotification({
        db,
        type: 'telegram',
        configEncrypted: 'v1:AAAA',
        content: CONTENT,
        eventId: EVENT_ID,
        eventType: EVENT_TYPE,
        now: NOW,
        fetch: fake.fetch,
      })
      expect(result).toEqual({
        ok: false,
        error: 'invalid_config',
        retryable: false,
      })
      expect(fake.calls).toHaveLength(0)
      const after = await db.all<{ key: string }>('SELECT key FROM app_settings ORDER BY key')
      expect(after).toEqual([])
    })

    it('rejects blocked webhook hosts through config validation with encrypted configs', async () => {
      const db = requireDb()
      for (const url of [
        'http://127.0.0.1:8080/hook',
        'http://169.254.169.254/latest/meta-data',
        'http://localhost/hook',
      ]) {
        const encrypted = await encryptFor({ url })
        const fake = createFakeFetch(successResponders.webhook)
        const result = await sendNotification({
          db,
          type: 'webhook',
          configEncrypted: encrypted,
          content: CONTENT,
          eventId: EVENT_ID,
          eventType: EVENT_TYPE,
          now: NOW,
          fetch: fake.fetch,
        })
        expect(result, url).toEqual({
          ok: false,
          error: 'invalid_config',
          retryable: false,
        })
        expect(fake.calls, url).toHaveLength(0)
      }
    })

    it('returns permanent invalid_config for a stored malformed whsec_ secret without sending', async () => {
      const db = requireDb()
      const encrypted = await encryptFor({
        url: configs.webhook.url,
        secret: 'whsec_not!base64',
      })
      const channels = notificationChannels(db)
      const channel = await channels.create(
        {
          type: 'webhook',
          name: '存有非法密钥的渠道',
          config_encrypted: encrypted,
          hint: '****1234',
          enabled: true,
        },
        NOW,
      )
      try {
        const fake = createFakeFetch(successResponders.webhook)
        const result = await sendNotification({
          db,
          type: channel.type,
          configEncrypted: channel.config_encrypted,
          content: CONTENT,
          eventId: EVENT_ID,
          eventType: EVENT_TYPE,
          now: NOW,
          fetch: fake.fetch,
        })
        expect(result).toEqual({
          ok: false,
          error: 'invalid_config',
          retryable: false,
        })
        expect(fake.calls).toHaveLength(0)
      } finally {
        await channels.delete(channel.id)
      }
    })

    it('uses the same adapters and classification for plaintext and encrypted configs', async () => {
      const db = requireDb()
      for (const type of TYPES) {
        const encrypted = await encryptFor(configs[type])
        const plainFake = createFakeFetch(successResponders[type])
        const encryptedFake = createFakeFetch(successResponders[type])
        const [plainResult, encryptedResult] = await Promise.all([
          sendNotificationWithConfig({
            type,
            config: configs[type],
            content: CONTENT,
            eventId: EVENT_ID,
            eventType: EVENT_TYPE,
            now: NOW,
            fetch: plainFake.fetch,
          }),
          sendNotification({
            db,
            type,
            configEncrypted: encrypted,
            content: CONTENT,
            eventId: EVENT_ID,
            eventType: EVENT_TYPE,
            now: NOW,
            fetch: encryptedFake.fetch,
          }),
        ])
        expect(plainResult, type).toEqual({ ok: true })
        expect(encryptedResult, type).toEqual({ ok: true })
        expect(encryptedFake.calls.map(requestView), type).toEqual(plainFake.calls.map(requestView))
      }
      for (const type of TYPES) {
        const encrypted = await encryptFor(configs[type])
        const plainFake = createFakeFetch(rejectedResponders[type])
        const encryptedFake = createFakeFetch(rejectedResponders[type])
        const [plainResult, encryptedResult] = await Promise.all([
          sendNotificationWithConfig({
            type,
            config: configs[type],
            content: CONTENT,
            eventId: EVENT_ID,
            eventType: EVENT_TYPE,
            now: NOW,
            fetch: plainFake.fetch,
          }),
          sendNotification({
            db,
            type,
            configEncrypted: encrypted,
            content: CONTENT,
            eventId: EVENT_ID,
            eventType: EVENT_TYPE,
            now: NOW,
            fetch: encryptedFake.fetch,
          }),
        ])
        expect(plainResult, type).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
        expect(encryptedResult, type).toEqual({
          ok: false,
          error: 'rejected',
          retryable: false,
        })
        expect(encryptedFake.calls.map(requestView), type).toEqual(plainFake.calls.map(requestView))
      }
    })

    it('returns retryable unknown and leaves corrupted stored keys untouched', async () => {
      const db = requireDb()
      const encrypted = await encryptNotificationConfig(
        configs.telegram,
        crypto.getRandomValues(new Uint8Array(32)),
      )
      const corruptedValues = [
        'null',
        '42',
        '{}',
        JSON.stringify(''),
        JSON.stringify('not base64!'),
        JSON.stringify(bytesToBase64(new Uint8Array(31))),
      ]
      for (const corrupted of corruptedValues) {
        await appSettings(db).set(NOTIFICATION_CONFIG_KEY_SETTING, corrupted, NOW)
        const fake = createFakeFetch(successResponders.telegram)
        const result = await sendNotification({
          db,
          type: 'telegram',
          configEncrypted: encrypted,
          content: CONTENT,
          eventId: EVENT_ID,
          eventType: EVENT_TYPE,
          now: NOW,
          fetch: fake.fetch,
        })
        expect(result, corrupted).toEqual({ ok: false, error: 'unknown', retryable: true })
        expect(fake.calls, corrupted).toHaveLength(0)
        expect(await appSettings(db).get(NOTIFICATION_CONFIG_KEY_SETTING), corrupted).toBe(
          corrupted,
        )
      }
    })
  })
}
