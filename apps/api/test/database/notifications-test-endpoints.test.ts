import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationChannelDto,
  NotificationChannelListDto,
  NotificationChannelTestResultDto,
  NotificationChannelType,
} from '@loom/contracts/notifications'
import { createApp } from '../../src/app.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const PASSWORD = 'test-password-123'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')
const NOW_ISO = new Date(NOW_MS).toISOString()

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

interface ChannelCase {
  type: NotificationChannelType
  config: Record<string, unknown>
  label: string
}

const WEBHOOK_CONFIG = {
  url: 'https://hooks.example.com/notify?token=webhooktoken1234',
  secret: 'whsec-abcdef123456',
}

const CHANNEL_CASES: readonly ChannelCase[] = [
  { type: 'webhook', config: WEBHOOK_CONFIG, label: 'Webhook' },
  {
    type: 'telegram',
    config: { botToken: '123456789:ABCdefGHI_jkl-MNO', chatId: '-1001234567890' },
    label: 'Telegram',
  },
  {
    type: 'discord',
    config: { webhookUrl: 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop' },
    label: 'Discord',
  },
  {
    type: 'feishu',
    config: {
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890',
      secret: 'feishu-secret',
    },
    label: '飞书',
  },
  {
    type: 'dingtalk',
    config: {
      webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
      secret: 'SECdingtalksecret',
    },
    label: '钉钉',
  },
]

type Responder = (url: string, init: RequestInit) => Response | Promise<Response>

interface FetchCall {
  url: string
  init: RequestInit
}

const createFakeFetch = (responder: Responder) => {
  const calls: FetchCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const requestInit = init ?? {}
    calls.push({ url, init: requestInit })
    return responder(url, requestInit)
  }
  return { calls, fetch: fetchImpl }
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const defaultResponder: Responder = (url) => {
  if (url.startsWith('https://hooks.example.com')) return new Response(null, { status: 204 })
  if (url.includes('api.telegram.org')) return jsonResponse({ ok: true, result: { message_id: 1 } })
  if (url.includes('discord.com')) return jsonResponse({ id: '1' })
  if (url.includes('open.feishu.cn')) return jsonResponse({ code: 0, msg: 'success' })
  if (url.includes('oapi.dingtalk.com')) return jsonResponse({ errcode: 0, errmsg: 'ok' })
  throw new Error(`unexpected request url: ${url}`)
}

interface RequestOptions {
  cookie?: string
  body?: unknown
}

const request = (
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  options: RequestOptions = {},
) =>
  app.request(path, {
    method,
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

const json = async <T>(response: Response): Promise<T> => response.json()
const parseJson = <T>(text: string): T => JSON.parse(text)

const countRows = async (
  fixture: Fixture,
  table: 'notification_records' | 'notification_channels',
) => {
  const rows = await fixture.db.all<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
  return rows[0]?.count ?? 0
}

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]
for (const [name, createFixture] of fixtures) {
  describe(`${name} notification channel test endpoints`, () => {
    let fixture: Fixture

    afterEach(async () => {
      vi.restoreAllMocks()
      if (fixture) await fixture.close()
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    const setupApp = async (responder: Responder = defaultResponder) => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const fake = createFakeFetch(responder)
      const app = createApp({
        db: fixture.db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        notificationFetch: fake.fetch,
        scheduleBackgroundTask: () => undefined,
      })
      const setupResponse = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setupResponse.status).toBe(201)
      return { app, cookie: cookieOf(setupResponse), fake }
    }

    const createChannel = async (
      app: ReturnType<typeof createApp>,
      cookie: string,
      fixtureCase: ChannelCase,
    ) => {
      const response = await post(
        app,
        '/api/notification-channels',
        { type: fixtureCase.type, name: `${fixtureCase.label} 渠道`, config: fixtureCase.config },
        cookie,
      )
      expect(response.status).toBe(201)
      return json<NotificationChannelDto>(response)
    }

    it(
      'requires authentication for both test endpoints',
      async () => {
        const { app, fake } = await setupApp()
        const draft = await request(app, 'POST', '/api/notification-channels/test', {
          body: { type: 'webhook', config: WEBHOOK_CONFIG },
        })
        expect(draft.status).toBe(401)
        const saved = await request(app, 'POST', '/api/notification-channels/1/test')
        expect(saved.status).toBe(401)
        expect(fake.calls).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'sends a test message with every channel type and never persists channels or records',
      async () => {
        const { app, cookie, fake } = await setupApp()
        const siteUrl = 'https://loom.example/app'
        const put = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: {
            enabled: false,
            reminderTime: '09:00',
            tzOffset: 0,
            categories: { auth: true, domains: true, sites: true, accounts: true },
            siteUrl,
          },
        })
        expect(put.status).toBe(200)

        for (const channelCase of CHANNEL_CASES) {
          const response = await post(
            app,
            '/api/notification-channels/test',
            { type: channelCase.type, config: channelCase.config },
            cookie,
          )
          expect(response.status, channelCase.type).toBe(200)
          expect(await response.json()).toEqual({ ok: true })

          const call = fake.calls.at(-1)
          expect(call, channelCase.type).toBeDefined()
          const bodyText = typeof call?.init.body === 'string' ? call.init.body : ''
          expect(bodyText, channelCase.type).toContain('Loom 测试消息')
          expect(bodyText, channelCase.type).toContain(
            `收到这条消息，说明「${channelCase.label}」的通知配置可以正常工作`,
          )
          expect(bodyText, channelCase.type).toContain('https://loom.example/')
        }

        const webhookCall = fake.calls[0]
        expect(webhookCall.url).toBe(WEBHOOK_CONFIG.url)
        const webhookBody = parseJson<{
          id: string
          type: string
          created_at: string
          data: { title: string; lines: string[]; url?: string }
        }>(String(webhookCall.init.body))
        expect(webhookBody.id).toMatch(new RegExp(`^test-${NOW_MS}-[0-9a-f]{16}$`))
        expect(webhookBody.type).toBe('test')
        expect(webhookBody.created_at).toBe(NOW_ISO)
        expect(webhookBody.data).toEqual({
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
          url: 'https://loom.example/',
        })
        expect(webhookCall.init.body).toBe(
          JSON.stringify({
            id: webhookBody.id,
            type: 'test',
            created_at: NOW_ISO,
            data: {
              title: 'Loom 测试消息',
              lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
              url: 'https://loom.example/',
            },
          }),
        )
        expect(new Headers(webhookCall.init.headers).get('webhook-id')).toBe(webhookBody.id)

        // 清空站点地址后，测试消息不带链接。
        await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: {
            enabled: false,
            reminderTime: '09:00',
            tzOffset: 0,
            categories: { auth: true, domains: true, sites: true, accounts: true },
            siteUrl: null,
          },
        })
        const noLink = await post(
          app,
          '/api/notification-channels/test',
          { type: 'webhook', config: WEBHOOK_CONFIG },
          cookie,
        )
        expect(noLink.status).toBe(200)
        expect(await noLink.json()).toEqual({ ok: true })
        const noLinkCall = fake.calls.at(-1)
        const noLinkBody = parseJson<{
          id: string
          type: string
          created_at: string
          data: Record<string, unknown>
        }>(String(noLinkCall?.init.body))
        expect(noLinkBody.data).toEqual({
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
        })
        expect('url' in noLinkBody.data).toBe(false)
        expect(noLinkCall?.init.body).toBe(
          JSON.stringify({
            id: noLinkBody.id,
            type: 'test',
            created_at: NOW_ISO,
            data: {
              title: 'Loom 测试消息',
              lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
            },
          }),
        )

        expect(await countRows(fixture, 'notification_channels')).toBe(0)
        expect(await countRows(fixture, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'returns stripped send failures as 200 and validates draft bodies as 400 invalid_request',
      async () => {
        const { app, cookie, fake } = await setupApp((url) => {
          if (url.startsWith('https://hooks.example.com/reject'))
            return new Response(null, { status: 404 })
          if (url.startsWith('https://hooks.example.com/limit'))
            return new Response(null, { status: 429, headers: { 'retry-after': '5' } })
          return defaultResponder(url, {})
        })

        const rejected = await post(
          app,
          '/api/notification-channels/test',
          {
            type: 'webhook',
            config: { url: 'https://hooks.example.com/reject?token=secret-token' },
          },
          cookie,
        )
        expect(rejected.status).toBe(200)
        const rejectedBody = await json<Record<string, unknown>>(rejected)
        expect(rejectedBody).toEqual({ ok: false, error: 'rejected' })
        expect(Object.keys(rejectedBody).sort()).toEqual(['error', 'ok'])
        expect(rejectedBody).not.toHaveProperty('retryable')
        expect(rejectedBody).not.toHaveProperty('retryAfterMs')

        const limited = await post(
          app,
          '/api/notification-channels/test',
          {
            type: 'webhook',
            config: { url: 'https://hooks.example.com/limit?token=secret-token' },
          },
          cookie,
        )
        expect(limited.status).toBe(200)
        const limitedBody = await json<Record<string, unknown>>(limited)
        expect(limitedBody).toEqual({ ok: false, error: 'rate_limited' })
        expect(Object.keys(limitedBody).sort()).toEqual(['error', 'ok'])

        const callsBeforeInvalid = fake.calls.length
        const invalidUrl = await post(
          app,
          '/api/notification-channels/test',
          { type: 'webhook', config: { url: 'http://127.0.0.1/hook' } },
          cookie,
        )
        expect(invalidUrl.status).toBe(400)
        const invalidUrlBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(invalidUrl)
        expect(invalidUrlBody.error).toBe('invalid_request')
        expect(invalidUrlBody.details).toContainEqual({
          path: 'config.url',
          message: 'Webhook 地址不能指向本机、回环或链路本地主机',
        })

        const invalidTelegram = await post(
          app,
          '/api/notification-channels/test',
          { type: 'telegram', config: { botToken: 'bad', chatId: 'abc' } },
          cookie,
        )
        expect(invalidTelegram.status).toBe(400)
        const invalidTelegramBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(invalidTelegram)
        expect(invalidTelegramBody.error).toBe('invalid_request')
        expect(invalidTelegramBody.details).toContainEqual({
          path: 'config.botToken',
          message: 'Bot Token 格式无效',
        })
        expect(invalidTelegramBody.details).toContainEqual({
          path: 'config.chatId',
          message: 'Chat ID 只能包含数字，可带负号',
        })

        const unknownTelegram = await post(
          app,
          '/api/notification-channels/test',
          {
            type: 'telegram',
            config: {
              botToken: '123456789:ABCdefGHI_jkl-MNO',
              chatId: '-1001234567890',
              webhookUrl: 'https://discord.com/api/webhooks/1/token',
            },
          },
          cookie,
        )
        expect(unknownTelegram.status).toBe(400)
        const unknownTelegramBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(unknownTelegram)
        expect(unknownTelegramBody.error).toBe('invalid_request')
        expect(unknownTelegramBody.details).toEqual([
          { path: 'config.webhookUrl', message: 'Telegram 渠道不支持这个字段' },
        ])

        const missingType = await post(
          app,
          '/api/notification-channels/test',
          { config: WEBHOOK_CONFIG },
          cookie,
        )
        expect(missingType.status).toBe(400)
        const missingTypeBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(missingType)
        expect(missingTypeBody.error).toBe('invalid_request')
        expect(missingTypeBody.details.length).toBeGreaterThan(0)

        const emptyBody = await request(app, 'POST', '/api/notification-channels/test', {
          cookie,
        })
        expect(emptyBody.status).toBe(400)
        expect((await json<{ error: string }>(emptyBody)).error).toBe('invalid_request')

        expect(fake.calls).toHaveLength(callsBeforeInvalid)
        expect(await countRows(fixture, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'tests a saved channel, returns 404 for unknown ids and invalid_config for corrupted config',
      async () => {
        const { app, cookie, fake } = await setupApp()
        const webhookCase = CHANNEL_CASES[0]
        const channel = await createChannel(app, cookie, webhookCase)

        const success = await request(
          app,
          'POST',
          `/api/notification-channels/${channel.id}/test`,
          {
            cookie,
          },
        )
        expect(success.status).toBe(200)
        expect(await success.json()).toEqual({ ok: true })
        expect(fake.calls).toHaveLength(1)
        const sentBody = parseJson<{
          id: string
          type: string
          data: { title: string; lines: string[] }
        }>(String(fake.calls[0].init.body))
        expect(sentBody.type).toBe('test')
        expect(sentBody.id).toMatch(new RegExp(`^test-${NOW_MS}-[0-9a-f]{16}$`))
        expect(sentBody.data).toEqual({
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
        })
        expect(await countRows(fixture, 'notification_records')).toBe(0)

        for (const id of ['999', 'abc', '0', '-1', '1.5']) {
          const missing = await request(app, 'POST', `/api/notification-channels/${id}/test`, {
            cookie,
          })
          expect(missing.status, id).toBe(404)
          expect(await missing.json()).toEqual({ error: 'channel_not_found' })
        }
        expect(fake.calls).toHaveLength(1)

        await fixture.db.run('UPDATE notification_channels SET config_encrypted = ? WHERE id = ?', [
          'v1:AAAA',
          channel.id,
        ])
        const corrupted = await request(
          app,
          'POST',
          `/api/notification-channels/${channel.id}/test`,
          { cookie },
        )
        expect(corrupted.status).toBe(200)
        const corruptedBody = await json<NotificationChannelTestResultDto>(corrupted)
        expect(corruptedBody).toEqual({ ok: false, error: 'invalid_config' })
        expect(fake.calls).toHaveLength(1)

        const list = await json<NotificationChannelListDto>(
          await request(app, 'GET', '/api/notification-channels', { cookie }),
        )
        expect(list.channels).toHaveLength(1)
        expect(await countRows(fixture, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )
  })
}
