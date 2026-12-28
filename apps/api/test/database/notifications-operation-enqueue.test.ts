import type { Context } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationChannelDto,
  type NotificationChannelListDto,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { emptyOperationLogClient, operationLogEventSchema } from '@loom/contracts/operation-logs'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
} from '@loom/database/notifications'
import { createApp } from '../../src/app.js'
import { createOperationLogNotifier } from '../../src/modules/notifications/enqueue.js'
import {
  NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import {
  OPERATION_LOG_ON_RECORDED_FAILURE_WARNING,
  type OperationLogCleanupController,
} from '../../src/modules/operation-logs/service.js'
import {
  applyFixtureMigrations,
  clearOperationLogs,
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
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const CHANNEL_CONFIGS: Record<NotificationChannelType, Record<string, unknown>> = {
  webhook: {
    url: 'https://hooks.example.com/notify?token=webhooktoken1234',
    secret: 'whsec-abcdef123456',
  },
  telegram: { botToken: '123456789:ABCdefGHI_jkl-MNO', chatId: '-1001234567890' },
  discord: { webhookUrl: 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop' },
  feishu: {
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890',
    secret: 'feishu-secret',
  },
  dingtalk: {
    webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890',
    secret: 'SECdingtalksecret',
  },
}

interface ChannelSeed {
  type: NotificationChannelType
  name: string
  enabled?: boolean
}

const DEFAULT_CHANNELS: readonly ChannelSeed[] = [
  { type: 'telegram', name: '机器人' },
  { type: 'webhook', name: '通用' },
  { type: 'discord', name: '关闭', enabled: false },
]

interface RequestOptions {
  cookie?: string
  body?: unknown
  headers?: Record<string, string>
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
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

const json = <T>(response: Response): Promise<T> => response.json()

const sabotagingDb = (
  base: Database,
  shouldFail: (sql: string, parameters: readonly SqlValue[] | undefined) => Error | null,
): Database => ({
  run(sql, parameters) {
    const error = shouldFail(sql, parameters)
    return error ? Promise.reject(error) : base.run(sql, parameters)
  },
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
    const error = shouldFail(sql, parameters)
    return error ? Promise.reject(error) : base.all<T>(sql, parameters)
  },
})

interface SetupOptions {
  channels?: readonly ChannelSeed[]
  settings?: Partial<Omit<NotificationSettings, 'categories'>> & {
    categories?: NotificationSettings['categories']
  }
  sabotage?: (sql: string, parameters: readonly SqlValue[] | undefined) => Error | null
  clientIdentity?: (c: Context) => string | undefined
}

const allCategories = (overrides: Partial<NotificationSettings['categories']> = {}) => ({
  ...DEFAULT_NOTIFICATION_SETTINGS.categories,
  ...overrides,
})

interface RecordRow {
  channel_id: number
  event_type: string
  event_key: string
  payload: string
  status: string
  attempts: number
  next_attempt_at: string
  last_error: string | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

interface LogRow {
  id: number
  module: string
  action: string
  result: string
}

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]
for (const [name, createFixture] of fixtures) {
  describe(`${name} operation notifications and channel change enqueue`, () => {
    let fixture: Fixture

    afterEach(async () => {
      vi.restoreAllMocks()
      if (fixture) await fixture.close()
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 60_000 } : {}

    const setup = async (options: SetupOptions = {}) => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const db = options.sabotage ? sabotagingDb(fixture.db, options.sabotage) : fixture.db
      const app = createApp({
        db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
        ...(options.clientIdentity ? { clientIdentity: options.clientIdentity } : {}),
      })
      const setupResponse = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setupResponse.status).toBe(201)
      const cookie = cookieOf(setupResponse)
      const channels: NotificationChannelDto[] = []
      for (const seed of options.channels ?? []) {
        const body = {
          type: seed.type,
          name: seed.name,
          config: CHANNEL_CONFIGS[seed.type],
          ...(seed.enabled === undefined ? {} : { enabled: seed.enabled }),
        }
        const response = await post(app, '/api/notification-channels', body, cookie)
        expect(response.status, seed.name).toBe(201)
        channels.push(await json<NotificationChannelDto>(response))
      }
      if (options.settings) {
        const settings: NotificationSettings = {
          ...DEFAULT_NOTIFICATION_SETTINGS,
          ...options.settings,
          categories: options.settings.categories ?? allCategories(),
        }
        const put = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: settings,
        })
        expect(put.status).toBe(200)
      }
      await clearOperationLogs(fixture.db)
      return { app, cookie, channels }
    }

    const putCategories = async (
      app: ReturnType<typeof createApp>,
      cookie: string,
      categories: NotificationSettings['categories'],
    ) => {
      const response = await request(app, 'PUT', '/api/notification-settings', {
        cookie,
        body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, categories },
      })
      expect(response.status).toBe(200)
    }

    const recordsForEvent = (db: Database, eventKey: string) =>
      db.all<RecordRow>(
        `SELECT channel_id, event_type, event_key, payload, status, attempts, next_attempt_at,
                last_error, created_at, updated_at, sent_at
         FROM notification_records WHERE event_key = ? ORDER BY channel_id ASC`,
        [eventKey],
      )

    const allRecords = (db: Database) =>
      db.all<RecordRow>(
        `SELECT channel_id, event_type, event_key, payload, status, attempts, next_attempt_at,
                last_error, created_at, updated_at, sent_at
         FROM notification_records ORDER BY id ASC`,
      )

    const countRows = async (
      db: Database,
      table: 'notification_records' | 'operation_log',
    ): Promise<number> => {
      const rows = await db.all<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
      return rows[0]?.count ?? 0
    }

    const latestLog = async (db: Database): Promise<LogRow> => {
      const rows = await db.all<LogRow>(
        'SELECT id, module, action, result FROM operation_log ORDER BY id DESC LIMIT 1',
      )
      const row = rows[0]
      if (!row) throw new Error('expected an operation log row')
      return row
    }

    const expectPendingRecord = (
      row: RecordRow,
      eventKey: string,
      content: NotificationContent,
    ) => {
      expect({
        event_type: row.event_type,
        event_key: row.event_key,
        status: row.status,
        attempts: row.attempts,
        next_attempt_at: row.next_attempt_at,
        last_error: row.last_error,
        created_at: row.created_at,
        updated_at: row.updated_at,
        sent_at: row.sent_at,
      }).toEqual({
        event_type: 'operation',
        event_key: eventKey,
        status: 'pending',
        attempts: 0,
        next_attempt_at: NOW_ISO,
        last_error: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
        sent_at: null,
      })
      const payload: unknown = JSON.parse(row.payload)
      expect(payload).toEqual(content)
    }

    const expectEventRecords = async (
      db: Database,
      eventKey: string,
      channelIds: readonly number[],
      content: NotificationContent,
    ) => {
      const rows = await recordsForEvent(db, eventKey)
      const sortedIds = [...channelIds].sort((left, right) => left - right)
      expect(rows.map((row) => row.channel_id)).toEqual(sortedIds)
      for (const row of rows) expectPendingRecord(row, eventKey, content)
    }

    const expectChannelChangeRecords = async (
      db: Database,
      action: 'create' | 'update' | 'delete',
      channelId: number,
      channelIds: readonly number[],
      content: NotificationContent,
    ) => {
      const prefix = `channel-change:${action}:${channelId}:${NOW_MS}-`
      const rows = await db.all<RecordRow>(
        `SELECT channel_id, event_type, event_key, payload, status, attempts, next_attempt_at,
                last_error, created_at, updated_at, sent_at
         FROM notification_records WHERE event_key LIKE ? ORDER BY channel_id ASC`,
        [`${prefix}%`],
      )
      const sortedIds = [...channelIds].sort((left, right) => left - right)
      expect(rows.map((row) => row.channel_id)).toEqual(sortedIds)
      for (const row of rows) {
        expect(row.event_key).toMatch(new RegExp(`^${prefix}[0-9a-f]{8}$`))
        expectPendingRecord(row, row.event_key, content)
      }
      return rows
    }

    const expectOperationNotification = async (
      db: Database,
      enabledIds: readonly number[],
      expected: { module: string; action: string; line: string; url?: string },
    ) => {
      const log = await latestLog(db)
      expect({ module: log.module, action: log.action, result: log.result }).toEqual({
        module: expected.module,
        action: expected.action,
        result: 'success',
      })
      await expectEventRecords(db, `op:${log.id}`, enabledIds, {
        title: 'Loom 关键操作',
        lines: [expected.line],
        ...(expected.url === undefined ? {} : { url: expected.url }),
      })
      return log
    }

    const expectNoOperationNotification = async (
      db: Database,
      expected: { module: string; action: string; result?: string },
    ) => {
      const log = await latestLog(db)
      expect({ module: log.module, action: log.action, result: log.result }).toEqual({
        module: expected.module,
        action: expected.action,
        result: expected.result ?? 'success',
      })
      const rows = await recordsForEvent(db, `op:${log.id}`)
      expect(rows).toEqual([])
      return log
    }

    it(
      'notifies for every notifiable key operation and stays silent for updates, logout and failures',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: DEFAULT_CHANNELS,
          settings: { enabled: true },
        })
        const enabledIds = channels
          .filter((channel) => channel.enabled)
          .map((channel) => channel.id)
        expect(enabledIds).toHaveLength(2)

        const createDomain = async (domainName: string, notes: string) => {
          const response = await post(
            app,
            '/api/domains',
            { name: domainName, expires_on: '2030-06-15', notes },
            cookie,
          )
          expect(response.status, domainName).toBe(201)
          return json<{ id: number; name: string }>(response)
        }

        const alpha = await createDomain('alpha.example', 'SECRET-DOMAIN-NOTE-ALPHA')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 alpha.example',
        })
        const beta = await createDomain('beta.example', 'SECRET-DOMAIN-NOTE-BETA')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 beta.example',
        })
        const gamma = await createDomain('gamma.example', 'SECRET-DOMAIN-NOTE-GAMMA')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 gamma.example',
        })

        const domainPatch = await request(app, 'PATCH', `/api/domains/${alpha.id}`, {
          cookie,
          body: { notes: 'SECRET-DOMAIN-NOTE-CHANGED' },
        })
        expect(domainPatch.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'domains', action: 'update' })

        const domainBatch = await post(
          app,
          '/api/domains/batch-delete',
          {
            domainIds: [
              { id: beta.id, name: beta.name },
              { id: gamma.id, name: gamma.name },
            ],
          },
          cookie,
        )
        expect(domainBatch.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'batch_delete',
          line: '批量删除 2 个域名',
        })

        const domainDelete = await request(app, 'DELETE', `/api/domains/${alpha.id}`, { cookie })
        expect(domainDelete.status).toBe(204)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'delete',
          line: '删除域名 alpha.example',
        })

        const createSite = async (siteName: string, url: string, notes: string) => {
          const response = await post(app, '/api/sites', { name: siteName, url, notes }, cookie)
          expect(response.status, siteName).toBe(201)
          return json<{ id: number; name: string; url: string }>(response)
        }

        const siteA = await createSite('站点甲', 'https://sites.example/a', '初始备注')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'create',
          line: '新建站点「站点甲」',
        })
        const siteB = await createSite('站点乙', 'https://sites.example/b', '初始备注')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'create',
          line: '新建站点「站点乙」',
        })
        const siteC = await createSite('站点丙', 'https://sites.example/c', '初始备注')
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'create',
          line: '新建站点「站点丙」',
        })

        const sitePatch = await request(app, 'PATCH', `/api/sites/${siteA.id}`, {
          cookie,
          body: { notes: 'SECRET-SITE-NOTE' },
        })
        expect(sitePatch.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'sites', action: 'update' })

        const siteDisable = await request(app, 'PATCH', `/api/sites/${siteA.id}`, {
          cookie,
          body: { is_active: false },
        })
        expect(siteDisable.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'toggle_active',
          line: '站点「站点甲」已停用',
        })
        const siteEnable = await request(app, 'PATCH', `/api/sites/${siteA.id}`, {
          cookie,
          body: { is_active: true },
        })
        expect(siteEnable.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'toggle_active',
          line: '站点「站点甲」已启用',
        })

        const siteBatch = await post(
          app,
          '/api/sites/batch-delete',
          {
            siteIds: [
              { id: siteB.id, name: siteB.name, url: siteB.url },
              { id: siteC.id, name: siteC.name, url: siteC.url },
            ],
          },
          cookie,
        )
        expect(siteBatch.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'batch_delete',
          line: '批量删除 2 个站点',
        })

        const accountResponse = await post(
          app,
          '/api/accounts',
          {
            identifier: 'alice-login',
            email: 'alice@example.com',
            password_location: 'secret-location',
            notes: 'SECRET-ACCOUNT-NOTE',
          },
          cookie,
        )
        expect(accountResponse.status).toBe(201)
        const account = await json<{ id: number }>(accountResponse)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'accounts',
          action: 'create',
          line: `新建账号 #${account.id}`,
        })

        const setAccountsAdd = await request(app, 'PUT', `/api/sites/${siteA.id}/accounts`, {
          cookie,
          body: { account_ids: [account.id] },
        })
        expect(setAccountsAdd.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'set_accounts',
          line: '站点「站点甲」账号名单变更（新增 1 个账号）',
        })

        const setAccountsRemove = await request(app, 'PUT', `/api/sites/${siteA.id}/accounts`, {
          cookie,
          body: { account_ids: [] },
        })
        expect(setAccountsRemove.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'set_accounts',
          line: '站点「站点甲」账号名单变更（移除 1 个账号）',
        })

        const accountPatch = await request(app, 'PATCH', `/api/accounts/${account.id}`, {
          cookie,
          body: { email: 'changed@example.com' },
        })
        expect(accountPatch.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'accounts', action: 'update' })

        const accountDisable = await request(app, 'PATCH', `/api/accounts/${account.id}`, {
          cookie,
          body: { is_active: false },
        })
        expect(accountDisable.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'accounts',
          action: 'toggle_active',
          line: `账号 #${account.id} 已停用`,
        })

        const accountEnable = await request(app, 'PATCH', `/api/accounts/${account.id}`, {
          cookie,
          body: { is_active: true },
        })
        expect(accountEnable.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'accounts',
          action: 'toggle_active',
          line: `账号 #${account.id} 已启用`,
        })

        const accountDelete = await request(app, 'DELETE', `/api/accounts/${account.id}`, {
          cookie,
        })
        expect(accountDelete.status).toBe(204)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'accounts',
          action: 'delete',
          line: `删除账号 #${account.id}`,
        })

        const siteDelete = await request(app, 'DELETE', `/api/sites/${siteA.id}`, { cookie })
        expect(siteDelete.status).toBe(204)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'delete',
          line: '删除站点「站点甲」',
        })

        const failedLogin = await post(app, '/api/auth/login', { password: 'wrong-password' })
        expect(failedLogin.status).toBe(401)
        await expectNoOperationNotification(fixture.db, {
          module: 'auth',
          action: 'login',
          result: 'failure',
        })

        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'auth',
          action: 'login',
          line: '登录成功',
        })

        const logout = await request(app, 'POST', '/api/auth/logout', { cookie })
        expect(logout.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'auth', action: 'logout' })

        const rows = await allRecords(fixture.db)
        expect(rows).toHaveLength(19 * 2)
        const payloads = rows.map((row) => row.payload).join('\n')
        const secrets = [
          'SECRET-DOMAIN-NOTE-ALPHA',
          'SECRET-DOMAIN-NOTE-BETA',
          'SECRET-DOMAIN-NOTE-GAMMA',
          'SECRET-DOMAIN-NOTE-CHANGED',
          'SECRET-SITE-NOTE',
          'SECRET-ACCOUNT-NOTE',
          'alice-login',
          'alice@example.com',
          'changed@example.com',
          'secret-location',
          PASSWORD,
          '2030-06-15',
        ]
        for (const secret of secrets) expect(payloads).not.toContain(secret)
      },
      slowTimeout.timeout,
    )

    it(
      'gates operation notifications by the matching category switch',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[2]],
          settings: { enabled: true },
        })
        const enabledIds = [channels[0].id]

        await putCategories(app, cookie, {
          auth: true,
          domains: false,
          sites: false,
          accounts: false,
        })
        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'auth',
          action: 'login',
          line: '登录成功',
        })
        const domainOff = await post(
          app,
          '/api/domains',
          { name: 'domain-off.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(domainOff.status).toBe(201)
        await expectNoOperationNotification(fixture.db, { module: 'domains', action: 'create' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(1)

        await putCategories(app, cookie, {
          auth: false,
          domains: true,
          sites: false,
          accounts: false,
        })
        const domainOn = await post(
          app,
          '/api/domains',
          { name: 'domain-on.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(domainOn.status).toBe(201)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 domain-on.example',
        })
        const siteOff = await post(
          app,
          '/api/sites',
          { name: '站点关闭', url: 'https://sites.example/off' },
          cookie,
        )
        expect(siteOff.status).toBe(201)
        await expectNoOperationNotification(fixture.db, { module: 'sites', action: 'create' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(2)

        await putCategories(app, cookie, {
          auth: false,
          domains: false,
          sites: true,
          accounts: false,
        })
        const siteOn = await post(
          app,
          '/api/sites',
          { name: '站点开启', url: 'https://sites.example/on' },
          cookie,
        )
        expect(siteOn.status).toBe(201)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'create',
          line: '新建站点「站点开启」',
        })
        const accountOff = await post(app, '/api/accounts', { identifier: 'off-login' }, cookie)
        expect(accountOff.status).toBe(201)
        await expectNoOperationNotification(fixture.db, { module: 'accounts', action: 'create' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(3)

        await putCategories(app, cookie, {
          auth: false,
          domains: false,
          sites: false,
          accounts: true,
        })
        const accountOnRes = await post(app, '/api/accounts', { identifier: 'on-login' }, cookie)
        expect(accountOnRes.status).toBe(201)
        const accountOn = await json<{ id: number }>(accountOnRes)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'accounts',
          action: 'create',
          line: `新建账号 #${accountOn.id}`,
        })
        const loginOff = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(loginOff.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'auth', action: 'login' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(4)
      },
      slowTimeout.timeout,
    )

    it(
      'does not enqueue when the master switch is off',
      async () => {
        const { app, cookie } = await setup({ channels: [DEFAULT_CHANNELS[0]] })
        const domain = await post(
          app,
          '/api/domains',
          { name: 'master-off.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(domain.status).toBe(201)
        await expectNoOperationNotification(fixture.db, { module: 'domains', action: 'create' })
        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'auth', action: 'login' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'does not enqueue when no channel is enabled',
      async () => {
        const { app, cookie } = await setup({
          channels: [DEFAULT_CHANNELS[2]],
          settings: { enabled: true },
        })
        const domain = await post(
          app,
          '/api/domains',
          { name: 'no-channels.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(domain.status).toBe(201)
        await expectNoOperationNotification(fixture.db, { module: 'domains', action: 'create' })
        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        await expectNoOperationNotification(fixture.db, { module: 'auth', action: 'login' })
        expect(await countRows(fixture.db, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'directly enqueues channel create, update and delete without writing operation logs',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: DEFAULT_CHANNELS,
          settings: {
            enabled: true,
            categories: allCategories({
              auth: false,
              domains: false,
              sites: false,
              accounts: false,
            }),
          },
        })
        const robot = channels[0]
        const generic = channels[1]
        const disabled = channels[2]
        expect(await countRows(fixture.db, 'operation_log')).toBe(0)

        const createdResponse = await post(
          app,
          '/api/notification-channels',
          { type: 'feishu', name: '新渠道', config: CHANNEL_CONFIGS.feishu },
          cookie,
        )
        expect(createdResponse.status).toBe(201)
        const newChannel = await json<NotificationChannelDto>(createdResponse)
        expect(newChannel.lastDelivery).toEqual({ status: 'pending', at: NOW_ISO, error: null })
        const listResponse = await request(app, 'GET', '/api/notification-channels', { cookie })
        expect(listResponse.status).toBe(200)
        const listed = await json<NotificationChannelListDto>(listResponse)
        expect(
          listed.channels.find((channel) => channel.id === newChannel.id)?.lastDelivery,
        ).toEqual(newChannel.lastDelivery)
        await expectChannelChangeRecords(
          fixture.db,
          'create',
          newChannel.id,
          [robot.id, generic.id, newChannel.id],
          { title: 'Loom 关键操作', lines: ['新建通知渠道「新渠道」(飞书)'] },
        )
        expect(await countRows(fixture.db, 'operation_log')).toBe(0)

        const createdDisabledResponse = await post(
          app,
          '/api/notification-channels',
          {
            type: 'webhook',
            name: '停用渠道',
            config: CHANNEL_CONFIGS.webhook,
            enabled: false,
          },
          cookie,
        )
        expect(createdDisabledResponse.status).toBe(201)
        const createdDisabled = await json<NotificationChannelDto>(createdDisabledResponse)
        expect(createdDisabled.lastDelivery).toBeNull()
        await expectChannelChangeRecords(
          fixture.db,
          'create',
          createdDisabled.id,
          [robot.id, generic.id, newChannel.id],
          { title: 'Loom 关键操作', lines: ['新建通知渠道「停用渠道」(Webhook)'] },
        )

        const updateRobotResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${robot.id}`,
          { cookie, body: { name: '新机器人', enabled: false } },
        )
        expect(updateRobotResponse.status).toBe(200)
        const updatedRobot = await json<NotificationChannelDto>(updateRobotResponse)
        expect(updatedRobot.name).toBe('新机器人')
        expect(updatedRobot.enabled).toBe(false)
        // 停用渠道自己的待发送记录先被作废，本次更新通知只给停用后仍启用的渠道。
        const robotRows = (await allRecords(fixture.db)).filter(
          (row) => row.channel_id === robot.id,
        )
        expect(robotRows.length).toBeGreaterThan(0)
        for (const row of robotRows) expect(row.status).toBe('cancelled')
        await expectChannelChangeRecords(
          fixture.db,
          'update',
          robot.id,
          [generic.id, newChannel.id],
          { title: 'Loom 关键操作', lines: ['通知渠道「新机器人」已更新（改名、停用）'] },
        )

        const newWebhookConfig = {
          url: 'https://hooks.example.com/notify?token=changedtoken9876',
          secret: 'whsec-changed9876',
        }
        const updateConfigResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${generic.id}`,
          { cookie, body: { config: newWebhookConfig } },
        )
        expect(updateConfigResponse.status).toBe(200)
        const updatedConfig = await json<NotificationChannelDto>(updateConfigResponse)
        expect(updatedConfig.hint).toBe('****9876')
        await expectChannelChangeRecords(
          fixture.db,
          'update',
          generic.id,
          [generic.id, newChannel.id],
          { title: 'Loom 关键操作', lines: ['通知渠道「通用」已更新（更换配置）'] },
        )

        const enableResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${disabled.id}`,
          { cookie, body: { enabled: true } },
        )
        expect(enableResponse.status).toBe(200)
        await expectChannelChangeRecords(
          fixture.db,
          'update',
          disabled.id,
          [generic.id, newChannel.id, disabled.id],
          { title: 'Loom 关键操作', lines: ['通知渠道「关闭」已更新（启用）'] },
        )

        const deleteResponse = await request(
          app,
          'DELETE',
          `/api/notification-channels/${newChannel.id}`,
          { cookie },
        )
        expect(deleteResponse.status).toBe(204)
        expect(await deleteResponse.text()).toBe('')
        await expectChannelChangeRecords(
          fixture.db,
          'delete',
          newChannel.id,
          [generic.id, disabled.id],
          { title: 'Loom 关键操作', lines: ['删除通知渠道「新渠道」'] },
        )
        const rowsAfterDelete = await allRecords(fixture.db)
        expect(rowsAfterDelete.some((row) => row.channel_id === newChannel.id)).toBe(false)
        expect(await countRows(fixture.db, 'operation_log')).toBe(0)

        const payloads = rowsAfterDelete.map((row) => row.payload).join('\n')
        const secrets = [
          'changedtoken9876',
          'changed9876',
          'webhooktoken1234',
          'whsec-abcdef123456',
          'hooks.example.com',
          'open.feishu.cn',
          'abcdef123456-7890',
          'feishu-secret',
          '123456789:ABCdefGHI_jkl-MNO',
          '-1001234567890',
          'discord.com',
        ]
        for (const secret of secrets) expect(payloads).not.toContain(secret)
      },
      slowTimeout.timeout,
    )

    it(
      'does not enqueue channel changes when the master switch is off',
      async () => {
        const { app, cookie, channels } = await setup({ channels: DEFAULT_CHANNELS })
        const created = await post(
          app,
          '/api/notification-channels',
          { type: 'feishu', name: '关闭时新建', config: CHANNEL_CONFIGS.feishu },
          cookie,
        )
        expect(created.status).toBe(201)
        const renamed = await request(
          app,
          'PATCH',
          `/api/notification-channels/${channels[0].id}`,
          { cookie, body: { name: '关闭时改名' } },
        )
        expect(renamed.status).toBe(200)
        const deleted = await request(
          app,
          'DELETE',
          `/api/notification-channels/${channels[1].id}`,
          { cookie },
        )
        expect(deleted.status).toBe(204)
        expect(await countRows(fixture.db, 'notification_records')).toBe(0)
        expect(await countRows(fixture.db, 'operation_log')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'keeps the request successful and keeps partial inserts when operation enqueue insertion fails',
      async () => {
        let insertAttempts = 0
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[1]],
          settings: { enabled: true },
          sabotage: (sql) => {
            if (!sql.includes('INSERT INTO notification_records')) return null
            insertAttempts += 1
            return insertAttempts === 2 ? new Error('SECRET-DB-INSERT-FAILURE') : null
          },
        })
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const response = await post(
          app,
          '/api/domains',
          { name: 'partial-insert.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(await response.json()).toMatchObject({ name: 'partial-insert.example' })
        expect(insertAttempts).toBe(2)
        expect(warnSpy.mock.calls).toEqual([[OPERATION_LOG_ON_RECORDED_FAILURE_WARNING]])
        expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('SECRET-DB-INSERT-FAILURE')

        const log = await latestLog(fixture.db)
        expect({ module: log.module, action: log.action, result: log.result }).toEqual({
          module: 'domains',
          action: 'create',
          result: 'success',
        })
        const rows = await recordsForEvent(fixture.db, `op:${log.id}`)
        expect(rows).toHaveLength(1)
        expect(rows[0]?.channel_id).toBe(channels[0].id)
        expect(rows[0]?.status).toBe('pending')
        expect(rows[0]?.payload).toBe(
          JSON.stringify({ title: 'Loom 关键操作', lines: ['新建域名 partial-insert.example'] }),
        )
      },
      slowTimeout.timeout,
    )

    it(
      'keeps channel create, update and delete successful when their enqueue fails',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[1]],
          settings: { enabled: true },
          sabotage: (sql) =>
            sql.includes('INSERT INTO notification_records')
              ? new Error('SECRET-CHANNEL-INSERT-FAILURE')
              : null,
        })
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        const created = await post(
          app,
          '/api/notification-channels',
          { type: 'feishu', name: '入队失败渠道', config: CHANNEL_CONFIGS.feishu },
          cookie,
        )
        expect(created.status).toBe(201)
        const newChannel = await json<NotificationChannelDto>(created)
        expect(newChannel.name).toBe('入队失败渠道')
        expect(newChannel.hint).toBe('****7890')

        const patched = await request(
          app,
          'PATCH',
          `/api/notification-channels/${channels[1].id}`,
          { cookie, body: { name: '入队失败改名' } },
        )
        expect(patched.status).toBe(200)
        const patchedBody = await json<NotificationChannelDto>(patched)
        expect(patchedBody.name).toBe('入队失败改名')

        const deleted = await request(
          app,
          'DELETE',
          `/api/notification-channels/${newChannel.id}`,
          { cookie },
        )
        expect(deleted.status).toBe(204)
        expect(await deleted.text()).toBe('')

        expect(warnSpy.mock.calls).toEqual([
          [NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING],
          [NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING],
          [NOTIFICATION_CHANNEL_CHANGE_ENQUEUE_FAILURE_WARNING],
        ])
        const warningText = JSON.stringify(warnSpy.mock.calls)
        for (const secret of [
          'SECRET-CHANNEL-INSERT-FAILURE',
          '入队失败渠道',
          'feishu-secret',
          'open.feishu.cn',
        ]) {
          expect(warningText).not.toContain(secret)
        }
        expect(await countRows(fixture.db, 'notification_records')).toBe(0)
        expect(await countRows(fixture.db, 'operation_log')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'enqueues first setup and login with client details and timestamps',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await appSettings(fixture.db).set(
          NOTIFICATION_SETTINGS_KEY,
          JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true }),
          NOW_ISO,
        )
        const robot = await notificationChannels(fixture.db).create(
          {
            type: 'telegram',
            name: '机器人',
            config_encrypted: 'unused',
            hint: '****',
            enabled: true,
          },
          NOW_ISO,
        )
        await notificationChannels(fixture.db).create(
          {
            type: 'telegram',
            name: '关闭',
            config_encrypted: 'unused',
            hint: '****',
            enabled: false,
          },
          NOW_ISO,
        )
        const app = createApp({
          db: fixture.db,
          secureCookies: false,
          setupToken: SETUP_TOKEN,
          passwordIterations: 1000,
          now: () => new Date(NOW_MS),
          operationLogCleanup: disabledCleanup,
          scheduleBackgroundTask: () => undefined,
          clientIdentity: (c) => c.req.header('x-test-ip') ?? undefined,
        })

        const setupResponse = await request(app, 'POST', '/api/auth/setup', {
          body: { setupToken: SETUP_TOKEN, password: PASSWORD },
        })
        expect(setupResponse.status).toBe(201)
        const setupLogs = await fixture.db.all<LogRow>(
          'SELECT id, module, action, result FROM operation_log ORDER BY id ASC',
        )
        expect(setupLogs).toEqual([{ id: 1, module: 'auth', action: 'setup', result: 'success' }])
        await expectEventRecords(fixture.db, 'op:1', [robot.id], {
          title: 'Loom 关键操作',
          lines: ['首次设置密码'],
        })

        const loginResponse = await request(app, 'POST', '/api/auth/login', {
          body: { password: PASSWORD },
          headers: { 'user-agent': DESKTOP_CHROME_UA, 'x-test-ip': '203.0.113.9' },
        })
        expect(loginResponse.status).toBe(200)
        const logsAfterLogin = await fixture.db.all<LogRow>(
          'SELECT id, module, action, result FROM operation_log ORDER BY id ASC',
        )
        expect(logsAfterLogin).toHaveLength(2)
        expect(logsAfterLogin[1]).toMatchObject({
          module: 'auth',
          action: 'login',
          result: 'success',
        })
        await expectEventRecords(fixture.db, 'op:2', [robot.id], {
          title: 'Loom 关键操作',
          lines: ['登录成功（IP 203.0.113.9，桌面 · Windows · Chrome）'],
        })
        expect(await allRecords(fixture.db)).toHaveLength(2)
      },
      slowTimeout.timeout,
    )

    it(
      'cancels all pending records when saving the master switch off and does not revive them',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[1], { type: 'discord', name: '第三' }],
          settings: { enabled: true },
        })
        const created = await post(
          app,
          '/api/domains',
          { name: 'pending-off.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(created.status).toBe(201)
        expect(await countRows(fixture.db, 'notification_records')).toBe(3)

        const off = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false },
        })
        expect(off.status).toBe(200)
        const cancelled = await allRecords(fixture.db)
        expect(cancelled).toHaveLength(3)
        expect(cancelled.map((row) => row.status)).toEqual(['cancelled', 'cancelled', 'cancelled'])
        for (const row of cancelled) {
          expect(row.updated_at).toBe(NOW_ISO)
          expect(row.attempts).toBe(0)
        }
        expect(await notificationRecords(fixture.db).listDue(NOW_ISO, 10)).toEqual([])

        const whileOff = await post(
          app,
          '/api/domains',
          { name: 'while-off.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(whileOff.status).toBe(201)
        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        expect(await countRows(fixture.db, 'notification_records')).toBe(3)

        for (const [index, channel] of channels.slice(0, 2).entries()) {
          await fixture.db.run(
            `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
             VALUES (?, 'operation', ?, '{"title":"Loom 关键操作","lines":["遗留通知"]}', 'pending', 0, ?, NULL, ?, ?, NULL)`,
            [channel.id, `manual-pending:${index}`, NOW_ISO, NOW_ISO, NOW_ISO],
          )
        }
        expect(await countRows(fixture.db, 'notification_records')).toBe(5)

        const offAgain = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false },
        })
        expect(offAgain.status).toBe(200)
        const afterOffAgain = await allRecords(fixture.db)
        expect(afterOffAgain).toHaveLength(5)
        expect(afterOffAgain.every((row) => row.status === 'cancelled')).toBe(true)
        expect(
          afterOffAgain.filter((row) => row.event_key.startsWith('manual-pending:')).length,
        ).toBe(2)
        expect(await notificationRecords(fixture.db).listDue(NOW_ISO, 10)).toEqual([])

        const on = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true },
        })
        expect(on.status).toBe(200)
        const afterOn = await allRecords(fixture.db)
        expect(afterOn).toHaveLength(5)
        expect(afterOn.every((row) => row.status === 'cancelled')).toBe(true)
        expect(await notificationRecords(fixture.db).listDue(NOW_ISO, 10)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'returns 500 after saving settings off when cancelling pending records fails, then cancels on retry',
      async () => {
        let failCancel = false
        const { app, cookie } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[1]],
          settings: { enabled: true },
          sabotage: (sql) =>
            failCancel &&
            sql.includes('UPDATE notification_records') &&
            sql.includes("WHERE status = 'pending'")
              ? new Error('SECRET-CANCEL-FAILURE')
              : null,
        })
        const created = await post(
          app,
          '/api/domains',
          { name: 'master-cancel-fail.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(created.status).toBe(201)
        expect(await countRows(fixture.db, 'notification_records')).toBe(2)

        failCancel = true
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const firstOff = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false },
        })
        expect(firstOff.status).toBe(500)
        errorSpy.mockRestore()

        const storedSettings = await request(app, 'GET', '/api/notification-settings', {
          cookie,
        })
        expect(storedSettings.status).toBe(200)
        expect((await json<NotificationSettings>(storedSettings)).enabled).toBe(false)
        const afterFailure = await allRecords(fixture.db)
        expect(afterFailure.map((row) => row.status)).toEqual(['pending', 'pending'])

        failCancel = false
        const retry = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false },
        })
        expect(retry.status).toBe(200)
        const cancelled = await allRecords(fixture.db)
        expect(cancelled.map((row) => row.status)).toEqual(['cancelled', 'cancelled'])
        expect(cancelled.every((row) => row.updated_at === NOW_ISO)).toBe(true)
        expect(await notificationRecords(fixture.db).listDue(NOW_ISO, 10)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'returns 500 without updating the channel when cancelling pending records fails on disable',
      async () => {
        let failCancel = false
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0], DEFAULT_CHANNELS[1]],
          settings: { enabled: true },
          sabotage: (sql) =>
            failCancel &&
            sql.includes('UPDATE notification_records') &&
            sql.includes('WHERE channel_id = ?')
              ? new Error('SECRET-CANCEL-FAILURE')
              : null,
        })
        const created = await post(
          app,
          '/api/domains',
          { name: 'cancel-fail.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(created.status).toBe(201)
        const before = await allRecords(fixture.db)
        expect(before.map((row) => row.status)).toEqual(['pending', 'pending'])

        failCancel = true
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const target = channels[0]
        const response = await request(app, 'PATCH', `/api/notification-channels/${target.id}`, {
          cookie,
          body: { enabled: false },
        })
        expect(response.status).toBe(500)
        errorSpy.mockRestore()

        const stored = await notificationChannels(fixture.db).get(target.id)
        expect(stored?.enabled).toBe(true)
        const after = await allRecords(fixture.db)
        expect(after.map((row) => row.status)).toEqual(['pending', 'pending'])
        expect(after.some((row) => row.event_key.startsWith('channel-change:'))).toBe(false)
      },
      slowTimeout.timeout,
    )

    it(
      'skips unchanged updates and gives same-millisecond updates distinct event keys',
      async () => {
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[1]],
          settings: { enabled: true },
        })
        const target = channels[0]
        const noOp = await request(app, 'PATCH', `/api/notification-channels/${target.id}`, {
          cookie,
          body: { name: target.name, enabled: true },
        })
        expect(noOp.status).toBe(200)
        expect(await countRows(fixture.db, 'notification_records')).toBe(0)

        const sameConfig = await request(app, 'PATCH', `/api/notification-channels/${target.id}`, {
          cookie,
          body: { config: CHANNEL_CONFIGS.webhook },
        })
        expect(sameConfig.status).toBe(200)
        expect(await countRows(fixture.db, 'notification_records')).toBe(1)

        for (const name of ['第一次改名', '第二次改名']) {
          const response = await request(app, 'PATCH', `/api/notification-channels/${target.id}`, {
            cookie,
            body: { name },
          })
          expect(response.status).toBe(200)
        }
        const rows = await allRecords(fixture.db)
        expect(rows).toHaveLength(3)
        expect(new Set(rows.map((row) => row.event_key)).size).toBe(3)
        const prefix = `channel-change:update:${target.id}:${NOW_MS}-`
        for (const row of rows) {
          expect(row.event_key).toMatch(new RegExp(`^${prefix}[0-9a-f]{8}$`))
          expect(row.status).toBe('pending')
        }
        expect(JSON.parse(rows[0].payload)).toEqual({
          title: 'Loom 关键操作',
          lines: ['通知渠道「通用」已更新（更换配置）'],
        })
        expect(JSON.parse(rows[1].payload)).toEqual({
          title: 'Loom 关键操作',
          lines: ['通知渠道「第一次改名」已更新（改名）'],
        })
        expect(JSON.parse(rows[2].payload)).toEqual({
          title: 'Loom 关键操作',
          lines: ['通知渠道「第二次改名」已更新（改名）'],
        })
      },
      slowTimeout.timeout,
    )

    it(
      'does not read settings for updates, logout and failed logins',
      async () => {
        let failSettingsRead = false
        let settingsReads = 0
        const { app, cookie } = await setup({
          channels: [DEFAULT_CHANNELS[0]],
          settings: { enabled: true },
          sabotage: (sql) => {
            if (failSettingsRead && sql.includes('FROM app_settings')) {
              settingsReads += 1
              return new Error('SECRET-SETTINGS-READ-FAILURE')
            }
            return null
          },
        })
        // 域名更新需要读取系统时区；用不依赖时区的站点更新验证「更新不读通知设置」。
        const created = await post(
          app,
          '/api/sites',
          { name: 'quiet-edit', url: 'https://quiet-edit.example' },
          cookie,
        )
        expect(created.status).toBe(201)
        const site = await json<{ id: number }>(created)

        failSettingsRead = true
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const patched = await request(app, 'PATCH', `/api/sites/${site.id}`, {
          cookie,
          body: { notes: 'quiet-note' },
        })
        expect(patched.status).toBe(200)
        const failedLogin = await post(app, '/api/auth/login', { password: 'wrong-password' })
        expect(failedLogin.status).toBe(401)
        const logout = await request(app, 'POST', '/api/auth/logout', { cookie })
        expect(logout.status).toBe(200)

        expect(settingsReads).toBe(0)
        expect(warnSpy).not.toHaveBeenCalled()
      },
      slowTimeout.timeout,
    )

    it(
      'notifies partial set_accounts for both partial reasons with a suffix and stays silent for failure',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const robot = await notificationChannels(fixture.db).create(
          {
            type: 'telegram',
            name: '机器人',
            config_encrypted: 'unused',
            hint: '****',
            enabled: true,
          },
          NOW_ISO,
        )
        const notifier = createOperationLogNotifier(fixture.db, {
          now: () => new Date(NOW_MS),
          readSettings: async () => ({
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            categories: allCategories(),
          }),
        })
        const event = (overrides: Record<string, unknown>) =>
          operationLogEventSchema.parse({
            module: 'sites',
            action: 'set_accounts',
            object_id: 7,
            object_name: '站点甲',
            changed_fields: null,
            ...emptyOperationLogClient(),
            ...overrides,
          })

        await notifier({
          id: 101,
          event: event({
            result: 'partial',
            reason_code: 'partial_completion',
            targets: [
              { type: 'account', id: 1, change: 'removed' },
              { type: 'account', id: 2, change: 'added' },
            ],
          }),
        })
        await notifier({
          id: 102,
          event: event({
            result: 'partial',
            reason_code: 'internal_error',
            targets: null,
          }),
        })
        await notifier({
          id: 103,
          event: event({ result: 'failure', reason_code: 'internal_error', targets: null }),
        })

        const rows = await allRecords(fixture.db)
        expect(rows).toHaveLength(2)
        expect(rows.map((row) => row.channel_id)).toEqual([robot.id, robot.id])
        expect(rows.map((row) => row.event_key)).toEqual(['op:101', 'op:102'])
        expect(rows.map((row) => row.status)).toEqual(['pending', 'pending'])
        expect(JSON.parse(rows[0].payload)).toEqual({
          title: 'Loom 关键操作',
          lines: ['站点「站点甲」账号名单变更（新增 1 个账号，移除 1 个账号）（部分完成）'],
        })
        expect(JSON.parse(rows[1].payload)).toEqual({
          title: 'Loom 关键操作',
          lines: ['站点「站点甲」账号名单变更（部分完成）'],
        })
      },
      slowTimeout.timeout,
    )

    it(
      'adds the normalized site home link to key operation notifications and omits it without siteUrl',
      async () => {
        const homeLink = 'https://loom.example/'
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0]],
          settings: { enabled: true, siteUrl: 'https://loom.example/app' },
        })
        const enabledIds = [channels[0].id]

        const login = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(login.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'auth',
          action: 'login',
          line: '登录成功',
          url: homeLink,
        })

        const domainResponse = await post(
          app,
          '/api/domains',
          { name: 'linked.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(domainResponse.status).toBe(201)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 linked.example',
          url: homeLink,
        })

        const siteResponse = await post(
          app,
          '/api/sites',
          { name: '链接站点', url: 'https://sites.example/a' },
          cookie,
        )
        expect(siteResponse.status).toBe(201)
        const site = await json<{ id: number }>(siteResponse)
        const accountResponse = await post(
          app,
          '/api/accounts',
          { identifier: 'linked-account' },
          cookie,
        )
        expect(accountResponse.status).toBe(201)
        const account = await json<{ id: number }>(accountResponse)
        const setAccounts = await request(app, 'PUT', `/api/sites/${site.id}/accounts`, {
          cookie,
          body: { account_ids: [account.id] },
        })
        expect(setAccounts.status).toBe(200)
        await expectOperationNotification(fixture.db, enabledIds, {
          module: 'sites',
          action: 'set_accounts',
          line: '站点「链接站点」账号名单变更（新增 1 个账号）',
          url: homeLink,
        })

        const notifier = createOperationLogNotifier(fixture.db, {
          now: () => new Date(NOW_MS),
          readSettings: async () => ({
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            categories: allCategories(),
            siteUrl: 'https://loom.example/app',
          }),
        })
        await notifier({
          id: 201,
          event: operationLogEventSchema.parse({
            module: 'sites',
            action: 'set_accounts',
            object_id: 7,
            object_name: '链接站点',
            changed_fields: null,
            ...emptyOperationLogClient(),
            result: 'partial',
            reason_code: 'partial_completion',
            targets: [
              { type: 'account', id: 1, change: 'removed' },
              { type: 'account', id: 2, change: 'added' },
            ],
          }),
        })
        const partialRows = await recordsForEvent(fixture.db, 'op:201')
        expect(partialRows).toHaveLength(1)
        const partialPayload: unknown = JSON.parse(partialRows[0]?.payload ?? 'null')
        expect(partialPayload).toEqual({
          title: 'Loom 关键操作',
          lines: ['站点「链接站点」账号名单变更（新增 1 个账号，移除 1 个账号）（部分完成）'],
          url: homeLink,
        })

        const cleared = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            categories: allCategories(),
            siteUrl: null,
          },
        })
        expect(cleared.status).toBe(200)
        const unlinkedResponse = await post(
          app,
          '/api/domains',
          { name: 'unlinked.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(unlinkedResponse.status).toBe(201)
        const unlinkedLog = await expectOperationNotification(fixture.db, enabledIds, {
          module: 'domains',
          action: 'create',
          line: '新建域名 unlinked.example',
        })
        const unlinkedRows = await recordsForEvent(fixture.db, `op:${unlinkedLog.id}`)
        expect(unlinkedRows).toHaveLength(1)
        const unlinkedPayload: unknown = JSON.parse(unlinkedRows[0]?.payload ?? 'null')
        expect(unlinkedPayload).not.toHaveProperty('url')
        expect(unlinkedPayload).toEqual({
          title: 'Loom 关键操作',
          lines: ['新建域名 unlinked.example'],
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps enqueueing critical operation notifications while the system timezone setting is corrupted',
      async () => {
        const { app, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0]],
          settings: { enabled: true },
        })
        const channel = channels[0]
        if (!channel) throw new Error('missing channel')
        await appSettings(fixture.db).set(
          SYSTEM_TIME_ZONE_KEY,
          JSON.stringify('Mars/Olympus'),
          NOW_ISO,
        )
        const response = await post(app, '/api/auth/login', { password: PASSWORD })
        expect(response.status).toBe(200)
        const log = await expectOperationNotification(fixture.db, [channel.id], {
          module: 'auth',
          action: 'login',
          line: '登录成功',
        })
        const rows = await recordsForEvent(fixture.db, `op:${log.id}`)
        expect(rows).toHaveLength(1)
        expect(rows.every((row) => row.event_type === 'operation')).toBe(true)
      },
      slowTimeout.timeout,
    )

    it(
      'adds the normalized site home link to channel change notifications only when siteUrl is set',
      async () => {
        const homeLink = 'https://loom.example/'
        const { app, cookie, channels } = await setup({
          channels: [DEFAULT_CHANNELS[0]],
          settings: { enabled: true, siteUrl: 'https://loom.example/app' },
        })
        const robot = channels[0]

        const createdResponse = await post(
          app,
          '/api/notification-channels',
          { type: 'feishu', name: '带链接渠道', config: CHANNEL_CONFIGS.feishu },
          cookie,
        )
        expect(createdResponse.status).toBe(201)
        const created = await json<NotificationChannelDto>(createdResponse)
        await expectChannelChangeRecords(fixture.db, 'create', created.id, [robot.id, created.id], {
          title: 'Loom 关键操作',
          lines: ['新建通知渠道「带链接渠道」(飞书)'],
          url: homeLink,
        })

        const renamedResponse = await request(
          app,
          'PATCH',
          `/api/notification-channels/${created.id}`,
          { cookie, body: { name: '带链接新名字' } },
        )
        expect(renamedResponse.status).toBe(200)
        await expectChannelChangeRecords(fixture.db, 'update', created.id, [robot.id, created.id], {
          title: 'Loom 关键操作',
          lines: ['通知渠道「带链接新名字」已更新（改名）'],
          url: homeLink,
        })

        const deletedResponse = await request(
          app,
          'DELETE',
          `/api/notification-channels/${created.id}`,
          { cookie },
        )
        expect(deletedResponse.status).toBe(204)
        await expectChannelChangeRecords(fixture.db, 'delete', created.id, [robot.id], {
          title: 'Loom 关键操作',
          lines: ['删除通知渠道「带链接新名字」'],
          url: homeLink,
        })

        const cleared = await request(app, 'PUT', '/api/notification-settings', {
          cookie,
          body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, siteUrl: null },
        })
        expect(cleared.status).toBe(200)

        const plainResponse = await post(
          app,
          '/api/notification-channels',
          { type: 'webhook', name: '无链接渠道', config: CHANNEL_CONFIGS.webhook },
          cookie,
        )
        expect(plainResponse.status).toBe(201)
        const plain = await json<NotificationChannelDto>(plainResponse)
        await expectChannelChangeRecords(fixture.db, 'create', plain.id, [robot.id, plain.id], {
          title: 'Loom 关键操作',
          lines: ['新建通知渠道「无链接渠道」(Webhook)'],
        })

        const plainRenamed = await request(app, 'PATCH', `/api/notification-channels/${plain.id}`, {
          cookie,
          body: { name: '无链接新名字' },
        })
        expect(plainRenamed.status).toBe(200)
        await expectChannelChangeRecords(fixture.db, 'update', plain.id, [robot.id, plain.id], {
          title: 'Loom 关键操作',
          lines: ['通知渠道「无链接新名字」已更新（改名）'],
        })

        const plainDeleted = await request(
          app,
          'DELETE',
          `/api/notification-channels/${plain.id}`,
          { cookie },
        )
        expect(plainDeleted.status).toBe(204)
        await expectChannelChangeRecords(fixture.db, 'delete', plain.id, [robot.id], {
          title: 'Loom 关键操作',
          lines: ['删除通知渠道「无链接新名字」'],
        })
      },
      slowTimeout.timeout,
    )
  })
}
