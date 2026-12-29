import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE,
  notificationChannelHint,
  type NotificationChannelDto,
  type NotificationChannelListDto,
  type NotificationChannelType,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import { appSettings, notificationChannels } from '@loom/database/notifications'
import { createApp } from '../../src/app.js'
import {
  NOTIFICATION_CONFIG_KEY_SETTING,
  decryptNotificationConfig,
  readNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import {
  NOTIFICATION_SETTINGS_CORRUPTED_WARNING,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  applyFixtureMigrations,
  cookieOf,
  createD1Miniflare,
  d1Fixture,
  post,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import { d1Database } from '../../src/platform/adapters.js'

const PASSWORD = 'test-password-123'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

interface ChannelFixture {
  type: NotificationChannelType
  config: Record<string, unknown>
  hint: string
  secrets: string[]
}

const CHANNEL_FIXTURES: readonly ChannelFixture[] = [
  {
    type: 'webhook',
    config: {
      url: 'https://hooks.example.com/notify?token=webhooktoken1234',
      secret: 'whsec-abcdef123456',
    },
    hint: '****1234',
    secrets: ['webhooktoken1234', 'whsec-abcdef123456', 'https://hooks.example.com'],
  },
  {
    type: 'telegram',
    config: { botToken: '123456789:ABCdefGHI_jkl-MNO', chatId: '-1001234567890' },
    hint: '****-MNO',
    secrets: ['123456789:ABCdefGHI_jkl-MNO', '-1001234567890'],
  },
  {
    type: 'discord',
    config: { webhookUrl: 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop' },
    hint: '****mnop',
    secrets: ['https://discord.com/api/webhooks/123456789/abcdefghijklmnop'],
  },
  {
    type: 'feishu',
    config: {
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890',
      secret: 'feishu-secret',
    },
    hint: '****7890',
    secrets: ['https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890', 'feishu-secret'],
  },
  {
    type: 'dingtalk',
    config: {
      webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
      secret: 'SECdingtalksecret',
    },
    hint: '****7890',
    secrets: [
      'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
      'SECdingtalksecret',
    ],
  },
]

const fixtureOf = (type: NotificationChannelType): ChannelFixture => {
  const found = CHANNEL_FIXTURES.find((item) => item.type === type)
  if (!found) throw new Error(`missing fixture for ${type}`)
  return found
}

const createChannelBody = (item: ChannelFixture, name: string, enabled?: boolean) => ({
  type: item.type,
  name,
  ...(enabled === undefined ? {} : { enabled }),
  config: item.config,
})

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

const setupApp = async (createFixture: () => Promise<Fixture>) => {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = createApp({
    db: fixture.db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: () => new Date(NOW_MS),
    operationLogCleanup: disabledCleanup,
    scheduleBackgroundTask: () => undefined,
  })
  const setupResponse = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
  })
  expect(setupResponse.status).toBe(201)
  const cookie = cookieOf(setupResponse)
  return { fixture, app, cookie }
}

const createChannel = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  item: ChannelFixture,
  name: string,
  enabled?: boolean,
) => {
  const response = await post(
    app,
    '/api/notification-channels',
    createChannelBody(item, name, enabled),
    cookie,
  )
  expect(response.status).toBe(201)
  return json<NotificationChannelDto>(response)
}

const insertRecords = async (
  db: Database,
  channelId: number,
  entries: readonly {
    key: string
    status?: string
    createdAt: string
    updatedAt: string
    error?: string
  }[],
) => {
  for (const entry of entries) {
    await db.run(
      `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
       VALUES (?, 'operation', ?, '{"title":"t","lines":["l"]}', ?, 0, ?, ?, ?, ?, NULL)`,
      [
        channelId,
        entry.key,
        entry.status ?? 'pending',
        entry.createdAt,
        entry.error ?? null,
        entry.createdAt,
        entry.updatedAt,
      ],
    )
  }
}

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]
for (const [name, createFixture] of fixtures) {
  describe(`${name} notification settings and channels API`, () => {
    let fixture: Fixture

    afterEach(async () => {
      vi.restoreAllMocks()
      if (fixture) await fixture.close()
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    it(
      'requires authentication for every settings and channel endpoint',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app } = setup
        const calls: [string, string, RequestOptions][] = [
          ['GET', '/api/notification-settings', {}],
          ['PUT', '/api/notification-settings', { body: DEFAULT_NOTIFICATION_SETTINGS }],
          ['GET', '/api/notification-channels', {}],
          [
            'POST',
            '/api/notification-channels',
            { body: createChannelBody(CHANNEL_FIXTURES[0], 'x') },
          ],
          ['PATCH', '/api/notification-channels/1', { body: { name: 'x' } }],
          ['DELETE', '/api/notification-channels/1', {}],
          [
            'POST',
            '/api/notification-channels/test',
            { body: { type: 'webhook', config: fixtureOf('webhook').config } },
          ],
          ['POST', '/api/notification-channels/1/test', {}],
        ]
        for (const [method, path, options] of calls) {
          const response = await request(app, method, path, options)
          expect(response.status, `${method} ${path}`).toBe(401)
        }
      },
      slowTimeout.timeout,
    )

    it(
      'returns default settings, saves the full object and reads it back',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const defaults = await json<NotificationSettings>(
          await request(app, 'GET', '/api/notification-settings', { cookie }),
        )
        expect(defaults).toEqual(DEFAULT_NOTIFICATION_SETTINGS)

        const saved: NotificationSettings = {
          enabled: true,
          reminderTime: '08:30',
          tzOffset: 480,
          categories: { auth: false, domains: true, sites: false, accounts: true },
          siteUrl: 'https://loom.example',
        }
        const put = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: saved,
        })
        expect(put.status).toBe(200)
        expect(await put.json()).toEqual(saved)

        const readBack = await request(app, 'GET', '/api/notification-settings', { cookie })
        expect(readBack.status).toBe(200)
        expect(await readBack.json()).toEqual(saved)
      },
      slowTimeout.timeout,
    )

    it(
      'keeps a stored legacy minute-level reminder time on read and category-only save',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const db = fixture.db
        const stored: NotificationSettings = {
          enabled: true,
          reminderTime: '09:15',
          tzOffset: 480,
          categories: { auth: true, domains: true, sites: true, accounts: true },
          siteUrl: null,
        }
        await appSettings(db).set(
          NOTIFICATION_SETTINGS_KEY,
          JSON.stringify(stored),
          new Date(NOW_MS).toISOString(),
        )

        const read = await request(app, 'GET', '/api/notification-settings', { cookie })
        expect(read.status).toBe(200)
        expect(await read.json()).toEqual(stored)

        const categories = { ...stored.categories, domains: false }
        const put = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...stored, categories },
        })
        expect(put.status).toBe(200)
        expect(await put.json()).toEqual({ ...stored, categories })

        const readBack = await request(app, 'GET', '/api/notification-settings', { cookie })
        expect(readBack.status).toBe(200)
        expect(await readBack.json()).toEqual({ ...stored, categories })
      },
      slowTimeout.timeout,
    )

    it(
      'accepts positive, negative and boundary tz offsets and normalizes empty site urls',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        for (const tzOffset of [0, 480, -300, 840, -840]) {
          const response = await request(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, tzOffset, siteUrl: '   ' },
          })
          expect(response.status, String(tzOffset)).toBe(200)
          const body = await json<NotificationSettings>(response)
          expect(body.tzOffset).toBe(tzOffset)
          expect(body.siteUrl).toBeNull()
        }

        const cleared = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, siteUrl: null },
        })
        expect((await json<NotificationSettings>(cleared)).siteUrl).toBeNull()
      },
      slowTimeout.timeout,
    )

    it(
      'rejects invalid settings bodies with field details under invalid_request',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const cases: { body: unknown; path: string; message: string }[] = [
          {
            body: { reminderTime: '9:00' },
            path: 'reminderTime',
            message: '提醒时间必须是 HH:mm 格式',
          },
          { body: { tzOffset: 841 }, path: 'tzOffset', message: '时区偏移超出范围' },
          { body: { tzOffset: -841 }, path: 'tzOffset', message: '时区偏移超出范围' },
          { body: { tzOffset: 1.5 }, path: 'tzOffset', message: '时区偏移必须是整数' },
          {
            body: { enabled: 'yes' },
            path: 'enabled',
            message: 'Invalid input: expected boolean, received string',
          },
          {
            body: { categories: { auth: 'no' } },
            path: 'categories.auth',
            message: 'Invalid input: expected boolean, received string',
          },
          {
            body: { siteUrl: 'ftp://loom.example' },
            path: 'siteUrl',
            message: '站点地址必须是 http:// 或 https:// 开头的完整网址，且不能包含用户名或密码',
          },
        ]
        for (const item of cases) {
          const response = await request(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: item.body,
          })
          expect(response.status, JSON.stringify(item.body)).toBe(400)
          const body = await json<{ error: string; details: { path: string; message: string }[] }>(
            response,
          )
          expect(body.error).toBe('invalid_request')
          expect(body.details).toContainEqual({ path: item.path, message: item.message })
        }

        const notObject = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: null,
        })
        expect(notObject.status).toBe(400)
        expect((await json<{ error: string }>(notObject)).error).toBe('invalid_request')
      },
      slowTimeout.timeout,
    )

    it(
      'warns and fails reading corrupted stored settings instead of silently defaulting',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        await appSettings(fixture.db).set(
          NOTIFICATION_SETTINGS_KEY,
          JSON.stringify({ enabled: 'yes', categories: 3 }),
          new Date(NOW_MS).toISOString(),
        )
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

        const response = await request(app, 'GET', '/api/notification-settings', { cookie })
        expect(response.status).toBe(500)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_SETTINGS_CORRUPTED_WARNING)
        expect(warn.mock.calls.flat().join(' ')).not.toContain('"enabled"')
        errorSpy.mockRestore()
      },
      slowTimeout.timeout,
    )

    it(
      'treats stored settings that are null, arrays or primitives as corrupted',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        for (const raw of ['null', '[]', '42']) {
          await appSettings(fixture.db).set(
            NOTIFICATION_SETTINGS_KEY,
            raw,
            new Date(NOW_MS).toISOString(),
          )
          warn.mockClear()
          const response = await request(app, 'GET', '/api/notification-settings', { cookie })
          expect(response.status, raw).toBe(500)
          expect(warn, raw).toHaveBeenCalledWith(NOTIFICATION_SETTINGS_CORRUPTED_WARNING)
          expect(warn.mock.calls.flat().join(' ')).not.toContain(raw)
        }
        errorSpy.mockRestore()
      },
      slowTimeout.timeout,
    )

    it(
      'treats an unavailable config key as an unexpected server error rather than invalid input',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        await appSettings(fixture.db).set(
          NOTIFICATION_CONFIG_KEY_SETTING,
          JSON.stringify('not-a-32-byte-key'),
          new Date(NOW_MS).toISOString(),
        )
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const response = await post(
          app,
          '/api/notification-channels',
          createChannelBody(CHANNEL_FIXTURES[0], '取不到密钥'),
          cookie,
        )
        expect(response.status).toBe(500)
        errorSpy.mockRestore()
        expect(await notificationChannels(fixture.db).list()).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'creates all five channel types without exposing credentials in responses',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const created: NotificationChannelDto[] = []
        for (const [index, item] of CHANNEL_FIXTURES.entries()) {
          const response = await post(
            app,
            '/api/notification-channels',
            createChannelBody(item, `渠道 ${index + 1}`),
            cookie,
          )
          expect(response.status, item.type).toBe(201)
          const raw = await response.text()
          for (const secret of item.secrets) {
            expect(raw, `${item.type} response leaks ${secret}`).not.toContain(secret)
          }
          expect(raw).not.toContain('config')
          const body = parseJson<NotificationChannelDto>(raw)
          expect(body).toMatchObject({
            type: item.type,
            name: `渠道 ${index + 1}`,
            enabled: true,
            hint: item.hint,
            lastDelivery: null,
          })
          expect(body.id).toBeGreaterThan(0)
          expect(body.createdAt).toBe(new Date(NOW_MS).toISOString())
          expect(body.updatedAt).toBe(new Date(NOW_MS).toISOString())
          created.push(body)
        }

        // 每个夹具预置的掩码与契约函数结果一致，避免测试自写掩码规则。
        expect(
          notificationChannelHint({
            type: 'webhook',
            config: {
              url: 'https://hooks.example.com/notify?token=webhooktoken1234',
              secret: 'whsec-abcdef123456',
            },
          }),
        ).toBe(fixtureOf('webhook').hint)

        const listResponse = await request(app, 'GET', '/api/notification-channels', { cookie })
        expect(listResponse.status).toBe(200)
        const listRaw = await listResponse.text()
        for (const item of CHANNEL_FIXTURES) {
          for (const secret of item.secrets) expect(listRaw).not.toContain(secret)
        }
        const list = parseJson<NotificationChannelListDto>(listRaw)
        expect(list.channels).toEqual(created)
      },
      slowTimeout.timeout,
    )

    it(
      'rejects invalid create payloads with path and message details',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const cases: { body: unknown; path: string }[] = [
          {
            body: { ...createChannelBody(fixtureOf('webhook'), 'ok'), name: '   ' },
            path: 'name',
          },
          {
            body: { type: 'webhook', name: 'x', config: { url: 'http://localhost/hook' } },
            path: 'config.url',
          },
          {
            body: { type: 'telegram', name: 'x', config: { botToken: 'bad', chatId: '1' } },
            path: 'config.botToken',
          },
          {
            body: { type: 'telegram', name: 'x', config: { botToken: '123456:abc', chatId: 'x' } },
            path: 'config.chatId',
          },
          {
            body: {
              type: 'discord',
              name: 'x',
              config: { webhookUrl: 'https://example.com/hook' },
            },
            path: 'config.webhookUrl',
          },
          { body: { type: 'unknown', name: 'x', config: {} }, path: 'type' },
          { body: null, path: '' },
        ]
        for (const item of cases) {
          const response = await post(app, '/api/notification-channels', item.body, cookie)
          expect(response.status, JSON.stringify(item.body)).toBe(400)
          const body = await json<{ error: string; details: { path: string; message: string }[] }>(
            response,
          )
          expect(body.error).toBe('invalid_request')
          if (item.path !== '') {
            expect(body.details.some((detail) => detail.path === item.path)).toBe(true)
            for (const detail of body.details) {
              expect(detail.message.length).toBeGreaterThan(0)
            }
          }
        }
      },
      slowTimeout.timeout,
    )

    it(
      'rejects malformed whsec_ secrets before creating a channel or enqueueing notifications',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        await createChannel(app, cookie, fixtureOf('webhook'), '已有渠道')
        const enabled = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true },
        })
        expect(enabled.status).toBe(200)

        for (const secret of ['whsec_', 'whsec_abc', 'whsec_not!base64']) {
          const webhook = fixtureOf('webhook')
          const response = await post(
            app,
            '/api/notification-channels',
            {
              ...createChannelBody(webhook, '非法密钥'),
              config: { ...webhook.config, secret },
            },
            cookie,
          )
          expect(response.status, secret).toBe(400)
          const body = await json<{
            error: string
            details: { path: string; message: string }[]
          }>(response)
          expect(body.error).toBe('invalid_request')
          expect(body.details).toContainEqual({
            path: 'config.secret',
            message: INVALID_STANDARD_WEBHOOK_SECRET_MESSAGE,
          })
          expect(await fixture.db.all('SELECT id FROM notification_channels'), secret).toHaveLength(
            1,
          )
          expect(await fixture.db.all('SELECT id FROM notification_records'), secret).toEqual([])
        }
      },
      slowTimeout.timeout,
    )

    it(
      'returns channels with a corrupted latest payload in list, create and update responses',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const channel = await createChannel(app, cookie, fixtureOf('webhook'), '内容损坏')
        const updatedAt = '2026-12-27T08:05:00.000Z'
        await insertRecords(fixture.db, channel.id, [
          {
            key: 'corrupted-content',
            status: 'failed',
            createdAt: '2026-12-27T08:00:00.000Z',
            updatedAt,
            error: 'timeout',
          },
        ])
        const row = (
          await fixture.db.all<{ id: number }>(
            'SELECT id FROM notification_records WHERE channel_id = ? AND event_key = ?',
            [channel.id, 'corrupted-content'],
          )
        )[0]
        expect(row).toBeDefined()
        await expect(
          fixture.db.run('UPDATE notification_records SET payload = ? WHERE id = ?', [
            'not json',
            row?.id ?? 0,
          ]),
        ).rejects.toThrow()
        await fixture.db.run('UPDATE notification_records SET payload = ? WHERE id = ?', [
          JSON.stringify({ title: '', lines: [] }),
          row?.id ?? 0,
        ])

        const listResponse = await request(app, 'GET', '/api/notification-channels', { cookie })
        expect(listResponse.status).toBe(200)
        const list = await json<NotificationChannelListDto>(listResponse)
        expect(list.channels).toHaveLength(1)
        const expectedDelivery = { status: 'failed', at: updatedAt, error: 'timeout' }
        expect(list.channels[0]).toMatchObject({
          id: channel.id,
          lastDelivery: expectedDelivery,
        })

        const created = await createChannel(app, cookie, fixtureOf('telegram'), '另一个渠道')
        expect(created.lastDelivery).toBeNull()

        const patchedResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${channel.id}`,
          { cookie, body: { name: '内容损坏改名' } },
        )
        expect(patchedResponse.status).toBe(200)
        const patched = await json<NotificationChannelDto>(patchedResponse)
        expect(patched.lastDelivery).toEqual(expectedDelivery)
      },
      slowTimeout.timeout,
    )

    it(
      'patches name, replaces config as a whole with a new hint, and keeps credentials out of the response',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const webhook = fixtureOf('webhook')
        const created = await createChannel(app, cookie, webhook, '原始名称')

        const renamedResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${created.id}`,
          { cookie, body: { name: '新名称' } },
        )
        expect(renamedResponse.status).toBe(200)
        const renamed = await json<NotificationChannelDto>(renamedResponse)
        expect(renamed).toMatchObject({ id: created.id, name: '新名称', hint: created.hint })

        const replacement = {
          url: 'https://hooks.example.com/v2/other-endpoint?x=ZZZZ9876',
          secret: 'whsec-newsecret9876',
        }
        const replacedResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${created.id}`,
          { cookie, body: { name: '再改名', config: replacement } },
        )
        expect(replacedResponse.status).toBe(200)
        const raw = await replacedResponse.text()
        expect(raw).not.toContain('other-endpoint')
        expect(raw).not.toContain('ZZZZ9876')
        expect(raw).not.toContain('whsec-newsecret9876')
        expect(raw).not.toContain('whsec-abcdef123456')
        const replaced = parseJson<NotificationChannelDto>(raw)
        expect(replaced.name).toBe('再改名')
        expect(replaced.hint).toBe(
          notificationChannelHint({ type: 'webhook', config: replacement }),
        )
        expect(replaced.hint).not.toBe(created.hint)

        const stored = await notificationChannels(fixture.db).get(created.id)
        expect(stored).not.toBeNull()
        if (!stored) return
        const keyResult = await readNotificationConfigKey(fixture.db)
        expect(keyResult.ok).toBe(true)
        if (!keyResult.ok) return
        const decrypted = await decryptNotificationConfig(stored.config_encrypted, keyResult.key)
        expect(decrypted.ok).toBe(true)
        if (!decrypted.ok) return
        expect(decrypted.value).toEqual(replacement)
        expect(JSON.stringify(decrypted.value)).not.toContain('webhooktoken')

        const emptyPatch = await request(app, 'PATCH', `/api/notification-channels/${created.id}`, {
          cookie,
          body: {},
        })
        expect(emptyPatch.status).toBe(400)
        expect(
          await json<{ error: string; details: { path: string; message: string }[] }>(emptyPatch),
        ).toMatchObject({
          error: 'invalid_request',
          details: [{ path: '', message: '至少提供一个字段' }],
        })

        const badConfig = await request(app, 'PATCH', `/api/notification-channels/${created.id}`, {
          cookie,
          body: { config: { url: 'not-a-url' } },
        })
        expect(badConfig.status).toBe(400)
        const badBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(badConfig)
        expect(badBody.error).toBe('invalid_request')
        expect(badBody.details).toContainEqual({
          path: 'config.url',
          message: 'Webhook 地址必须是 http:// 或 https:// 开头的完整网址',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'validates patch config against the original channel type with config prefixes',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const telegram = fixtureOf('telegram')
        const channel = await createChannel(app, cookie, telegram, '机器人')
        expect(channel.hint).toBe(telegram.hint)

        const response = await request(app, 'PATCH', `/api/notification-channels/${channel.id}`, {
          cookie,
          body: { config: { botToken: 'invalid', chatId: '1' } },
        })
        expect(response.status).toBe(400)
        const body = await json<{ error: string; details: { path: string; message: string }[] }>(
          response,
        )
        expect(body.error).toBe('invalid_request')
        expect(body.details).toContainEqual({
          path: 'config.botToken',
          message: 'Bot Token 格式无效',
        })

        const notObject = await request(app, 'PATCH', `/api/notification-channels/${channel.id}`, {
          cookie,
          body: { config: null },
        })
        expect(notObject.status).toBe(400)
        const notObjectBody = await json<{ error: string; details: { path: string }[] }>(notObject)
        expect(notObjectBody.error).toBe('invalid_request')
        expect(notObjectBody.details.some((detail) => detail.path === 'config')).toBe(true)

        const telegramConfig = fixtureOf('telegram').config
        const extraKey = { webhookUrl: 'https://discord.com/api/webhooks/1/token' }
        const unknownPatch = await request(
          app,
          'PATCH',
          `/api/notification-channels/${channel.id}`,
          { cookie, body: { config: { ...telegramConfig, ...extraKey } } },
        )
        expect(unknownPatch.status).toBe(400)
        const unknownPatchBody = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(unknownPatch)
        expect(unknownPatchBody.error).toBe('invalid_request')
        expect(unknownPatchBody.details).toEqual([
          { path: 'config.webhookUrl', message: 'Telegram 渠道不支持这个字段' },
        ])
      },
      slowTimeout.timeout,
    )

    it(
      'expands unsupported config keys on create into per-field details',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const response = await post(
          app,
          '/api/notification-channels',
          {
            type: 'telegram',
            name: '未知字段',
            config: {
              ...fixtureOf('telegram').config,
              webhookUrl: 'https://discord.com/api/webhooks/1/token',
            },
          },
          cookie,
        )
        expect(response.status).toBe(400)
        const body = await json<{
          error: string
          details: { path: string; message: string }[]
        }>(response)
        expect(body.error).toBe('invalid_request')
        expect(body.details).toEqual([
          { path: 'config.webhookUrl', message: 'Telegram 渠道不支持这个字段' },
        ])
        expect(await notificationChannels(fixture.db).list()).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'cancels pending notifications when a channel is disabled and leaves other channels alone',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const first = await createChannel(app, cookie, fixtureOf('webhook'), '第一个')
        const second = await createChannel(app, cookie, fixtureOf('telegram'), '第二个')
        const t0 = '2026-12-27T09:00:00.000Z'
        await insertRecords(fixture.db, first.id, [
          { key: 'op:1', createdAt: t0, updatedAt: t0 },
          { key: 'op:2', createdAt: t0, updatedAt: t0 },
          {
            key: 'op:3',
            status: 'sent',
            createdAt: '2026-12-27T08:00:00.000Z',
            updatedAt: '2026-12-27T08:05:00.000Z',
          },
        ])
        await insertRecords(fixture.db, second.id, [{ key: 'op:1', createdAt: t0, updatedAt: t0 }])

        const disabled = await request(app, 'PATCH', `/api/notification-channels/${first.id}`, {
          cookie,
          body: { enabled: false },
        })
        expect(disabled.status).toBe(200)
        const dto = await json<NotificationChannelDto>(disabled)
        expect(dto.enabled).toBe(false)
        expect(dto.updatedAt).toBe(new Date(NOW_MS).toISOString())
        expect(dto.lastDelivery).toEqual({
          status: 'cancelled',
          at: new Date(NOW_MS).toISOString(),
          error: null,
        })

        const firstRecords = await fixture.db.all<{ event_key: string; status: string }>(
          'SELECT event_key, status FROM notification_records WHERE channel_id = ? ORDER BY id',
          [first.id],
        )
        expect(firstRecords).toEqual([
          { event_key: 'op:1', status: 'cancelled' },
          { event_key: 'op:2', status: 'cancelled' },
          { event_key: 'op:3', status: 'sent' },
        ])
        const secondRecords = await fixture.db.all<{ status: string }>(
          'SELECT status FROM notification_records WHERE channel_id = ?',
          [second.id],
        )
        expect(secondRecords).toEqual([{ status: 'pending' }])

        // 停用后再次读取列表：lastDelivery 取最近一条记录，状态与时间跟着作废更新。
        const list = await json<NotificationChannelListDto>(
          await request(app, 'GET', '/api/notification-channels', { cookie }),
        )
        expect(list.channels[0].lastDelivery).toEqual({
          status: 'cancelled',
          at: new Date(NOW_MS).toISOString(),
          error: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'deletes a channel with 204 and cascades its notification records',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const channel = await createChannel(app, cookie, fixtureOf('webhook'), '待删除')
        await insertRecords(fixture.db, channel.id, [
          {
            key: 'op:1',
            createdAt: '2026-12-27T09:00:00.000Z',
            updatedAt: '2026-12-27T09:00:00.000Z',
          },
        ])

        const response = await request(app, 'DELETE', `/api/notification-channels/${channel.id}`, {
          cookie,
        })
        expect(response.status).toBe(204)
        expect(await response.text()).toBe('')

        expect(await notificationChannels(fixture.db).get(channel.id)).toBeNull()
        const records = await fixture.db.all<{ id: number }>(
          'SELECT id FROM notification_records WHERE channel_id = ?',
          [channel.id],
        )
        expect(records).toEqual([])

        const list = await json<NotificationChannelListDto>(
          await request(app, 'GET', '/api/notification-channels', { cookie }),
        )
        expect(list.channels).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'returns 404 channel_not_found for unknown and non-numeric channel ids',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        for (const id of ['999', 'abc', '0', '-1', '1.5']) {
          const patch = await request(app, 'PATCH', `/api/notification-channels/${id}`, {
            cookie,
            body: { name: 'x' },
          })
          expect(patch.status, `PATCH ${id}`).toBe(404)
          expect(await json<{ error: string }>(patch)).toEqual({ error: 'channel_not_found' })

          const remove = await request(app, 'DELETE', `/api/notification-channels/${id}`, {
            cookie,
          })
          expect(remove.status, `DELETE ${id}`).toBe(404)
          expect(await json<{ error: string }>(remove)).toEqual({ error: 'channel_not_found' })
        }
      },
      slowTimeout.timeout,
    )

    it(
      'lists channels oldest created first with each latest delivery summary',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        const repo = notificationChannels(fixture.db)
        const base = Date.parse('2026-12-27T08:00:00.000Z')
        const late = await repo.create(
          {
            type: 'telegram',
            name: '晚建',
            config_encrypted: 'enc-late',
            hint: '****late',
            enabled: true,
          },
          new Date(base + 2000).toISOString(),
        )
        const early = await repo.create(
          {
            type: 'webhook',
            name: '早建',
            config_encrypted: 'enc-early',
            hint: '****earl',
            enabled: true,
          },
          new Date(base + 1000).toISOString(),
        )
        const other = await repo.create(
          {
            type: 'discord',
            name: '无记录',
            config_encrypted: 'enc-other',
            hint: '****othe',
            enabled: false,
          },
          new Date(base + 3000).toISOString(),
        )
        await insertRecords(fixture.db, early.id, [
          {
            key: 'op:1',
            status: 'failed',
            createdAt: '2026-12-27T08:10:00.000Z',
            updatedAt: '2026-12-27T08:11:00.000Z',
            error: 'rejected',
          },
          {
            key: 'op:2',
            status: 'sent',
            createdAt: '2026-12-27T08:20:00.000Z',
            updatedAt: '2026-12-27T08:21:00.000Z',
          },
        ])
        await insertRecords(fixture.db, late.id, [
          {
            key: 'op:3',
            status: 'pending',
            createdAt: '2026-12-27T08:30:00.000Z',
            updatedAt: '2026-12-27T08:30:00.000Z',
          },
          {
            key: 'op:4',
            status: 'failed',
            createdAt: '2026-12-27T08:40:00.000Z',
            updatedAt: '2026-12-27T08:41:00.000Z',
            error: 'rate_limited',
          },
        ])

        const response = await request(app, 'GET', '/api/notification-channels', { cookie })
        expect(response.status).toBe(200)
        const list = await json<NotificationChannelListDto>(response)
        expect(list.channels.map((item) => item.id)).toEqual([early.id, late.id, other.id])
        expect(list.channels.map((item) => item.name)).toEqual(['早建', '晚建', '无记录'])
        expect(list.channels[0].lastDelivery).toEqual({
          status: 'sent',
          at: '2026-12-27T08:21:00.000Z',
          error: null,
        })
        expect(list.channels[1].lastDelivery).toEqual({
          status: 'failed',
          at: '2026-12-27T08:41:00.000Z',
          error: 'rate_limited',
        })
        expect(list.channels[2].lastDelivery).toBeNull()
      },
      slowTimeout.timeout,
    )

    it(
      'rejects the 21st channel with 409 channel_limit_reached',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup
        for (let index = 0; index < 20; index += 1) {
          const response = await post(
            app,
            '/api/notification-channels',
            createChannelBody(
              CHANNEL_FIXTURES[index % CHANNEL_FIXTURES.length],
              `渠道 ${index + 1}`,
            ),
            cookie,
          )
          expect(response.status, `channel ${index + 1}`).toBe(201)
        }
        const overflow = await post(
          app,
          '/api/notification-channels',
          createChannelBody(fixtureOf('webhook'), '第 21 个'),
          cookie,
        )
        expect(overflow.status).toBe(409)
        expect(await overflow.json()).toEqual({ error: 'channel_limit_reached' })

        const list = await json<NotificationChannelListDto>(
          await request(app, 'GET', '/api/notification-channels', { cookie }),
        )
        expect(list.channels).toHaveLength(20)
      },
      createFixture === d1Fixture ? 60_000 : undefined,
    )

    it(
      'allows only one of two concurrent creates at 19 channels and returns 409 for the loser',
      async () => {
        const appOptions = (db: Database) => ({
          db,
          secureCookies: false,
          setupToken: SETUP_TOKEN,
          passwordIterations: 1000,
          now: () => new Date(NOW_MS),
          operationLogCleanup: disabledCleanup,
          scheduleBackgroundTask: () => undefined,
        })
        let app: ReturnType<typeof createApp>
        let secondApp: ReturnType<typeof createApp>
        let cookie: string
        let miniflare: ReturnType<typeof createD1Miniflare> | undefined
        if (createFixture === d1Fixture) {
          miniflare = createD1Miniflare()
          const d1 = await miniflare.getD1Database('DB')
          const firstDb = d1Database(d1)
          const secondDb = d1Database(d1)
          fixture = { db: firstDb, close: async () => {} }
          await applyFixtureMigrations(firstDb)
          app = createApp(appOptions(firstDb))
          secondApp = createApp(appOptions(secondDb))
          const setupResponse = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
          })
          expect(setupResponse.status).toBe(201)
          cookie = cookieOf(setupResponse)
        } else {
          const setup = await setupApp(createFixture)
          fixture = setup.fixture
          app = setup.app
          secondApp = createApp(appOptions(fixture.db))
          cookie = setup.cookie
        }
        try {
          for (let index = 0; index < 19; index += 1) {
            const response = await post(
              app,
              '/api/notification-channels',
              createChannelBody(
                CHANNEL_FIXTURES[index % CHANNEL_FIXTURES.length],
                `并发 ${index + 1}`,
              ),
              cookie,
            )
            expect(response.status, `channel ${index + 1}`).toBe(201)
          }
          const responses = await Promise.all([
            post(
              app,
              '/api/notification-channels',
              createChannelBody(fixtureOf('webhook'), '并发甲'),
              cookie,
            ),
            post(
              secondApp,
              '/api/notification-channels',
              createChannelBody(fixtureOf('telegram'), '并发乙'),
              cookie,
            ),
          ])
          expect(responses.map((response) => response.status).sort()).toEqual([201, 409])
          const conflict = responses.find((response) => response.status === 409)
          expect(conflict).toBeDefined()
          if (conflict) expect(await conflict.json()).toEqual({ error: 'channel_limit_reached' })
          const list = await json<NotificationChannelListDto>(
            await request(app, 'GET', '/api/notification-channels', { cookie }),
          )
          expect(list.channels).toHaveLength(20)
        } finally {
          if (miniflare) await miniflare.dispose()
        }
      },
      createFixture === d1Fixture ? 60_000 : undefined,
    )
  })
}
