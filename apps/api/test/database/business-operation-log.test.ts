import type { Context } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountDto } from '@loom/contracts/accounts'
import type { DomainDto } from '@loom/contracts/domains'
import type { OperationLogDetailDto, OperationLogListDto } from '@loom/contracts/operation-logs'
import type { SiteListDto, SiteRecord } from '@loom/contracts/sites'
import type { Database, SqlValue } from '@loom/database/domains'
import { createApp } from '../../src/app.js'
import { OPERATION_LOG_ACCOUNT_DIFF_UNAVAILABLE_WARNING } from '../../src/modules/accounts/service.js'
import {
  OPERATION_LOG_RECORD_FAILURE_WARNING,
  type OperationLogCleanupController,
} from '../../src/modules/operation-logs/service.js'
import { SITE_BATCH_DELETE_MAX_JSON_BYTES } from '../../src/modules/sites/service.js'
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
const NOW_MS = Date.parse('2026-12-25T12:00:00.000Z')
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36'
const DESKTOP_FIREFOX_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const workerIdentity = (c: Context): string | undefined =>
  c.req.header('cf-connecting-ip') ?? undefined

const makeApp = (
  db: Database,
  options: { clientIdentity?: (c: Context) => string | undefined; now?: () => Date } = {},
) =>
  createApp({
    db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: options.now ?? (() => new Date(NOW_MS)),
    operationLogCleanup: disabledCleanup,
    clientIdentity: options.clientIdentity,
  })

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

const setupApp = async (
  createFixture: () => Promise<Fixture>,
  options: { clientIdentity?: (c: Context) => string | undefined; now?: () => Date } = {},
) => {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = makeApp(fixture.db, options)
  const setupResponse = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
  })
  expect(setupResponse.status).toBe(201)
  const cookie = cookieOf(setupResponse)
  await clearOperationLogs(fixture.db)
  return { fixture, app, cookie }
}

const listLogs = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  params: Record<string, string | number> = {},
) => {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  const suffix = query.toString()
  const response = await app.request(`/api/operation-logs${suffix ? `?${suffix}` : ''}`, {
    headers: { cookie },
  })
  expect(response.status).toBe(200)
  return (await response.json()) as OperationLogListDto
}

const detailLog = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  id: number,
): Promise<OperationLogDetailDto> => {
  const response = await app.request(`/api/operation-logs/${id}`, { headers: { cookie } })
  expect(response.status).toBe(200)
  return (await response.json()) as OperationLogDetailDto
}

const countLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
  return rows[0]?.count ?? 0
}

const logRowText = async (db: Database, module?: string) => {
  const rows = module
    ? await db.all<Record<string, unknown>>(
        'SELECT * FROM operation_log WHERE module = ? ORDER BY id',
        [module],
      )
    : await db.all<Record<string, unknown>>('SELECT * FROM operation_log ORDER BY id')
  return JSON.stringify(rows)
}

const createDomain = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) => {
  const response = await request(app, 'POST', '/api/domains', { cookie, body, headers })
  expect(response.status, JSON.stringify(body)).toBe(201)
  return (await response.json()) as DomainDto
}

const createSite = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) => {
  const response = await request(app, 'POST', '/api/sites', { cookie, body, headers })
  expect(response.status, JSON.stringify(body)).toBe(201)
  return (await response.json()) as SiteRecord
}

const createAccount = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) => {
  const response = await request(app, 'POST', '/api/accounts', { cookie, body, headers })
  expect(response.status, JSON.stringify(body)).toBe(201)
  return (await response.json()) as AccountDto
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`${name} business operation logs`, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('domains: records create, normalized update, delete history and batch delete; skips non-events', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const chromeHeaders = {
        'cf-connecting-ip': '203.0.113.7',
        'user-agent': DESKTOP_CHROME_UA,
        'x-forwarded-for': '198.51.100.66',
        'x-real-ip': '198.51.100.67',
      }

      // 未认证、跨站 Origin 与读取都不写日志。
      expect(
        (
          await request(app, 'POST', '/api/domains', {
            body: { name: 'denied.example', expires_on: '2030-01-01' },
          })
        ).status,
      ).toBe(401)
      expect(
        (
          await request(app, 'POST', '/api/domains', {
            cookie,
            body: { name: 'denied.example', expires_on: '2030-01-01' },
            headers: { origin: 'https://evil.example' },
          })
        ).status,
      ).toBe(403)
      expect((await request(app, 'GET', '/api/domains', { cookie })).status).toBe(200)
      expect(await countLogs(fixture.db)).toBe(0)

      const created = await createDomain(
        app,
        cookie,
        {
          name: '  Example.COM ',
          expires_on: '2030-01-01',
          notes: 'secret-domain-note',
          tags: ['SecretTagOne', 'secrettagone'],
          purchase_amount: 1200,
          purchase_currency: 'USD',
        },
        chromeHeaders,
      )
      expect(created.name).toBe('example.com')

      let logs = await listLogs(app, cookie, { module: 'domains', pageSize: 100 })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        module: 'domains',
        action: 'create',
        result: 'success',
        reason_code: null,
        client_ip: '203.0.113.7',
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
        os: 'windows',
        os_version: '10.0',
        object_id: created.id,
        object_name: 'example.com',
        changed_fields: [
          'name',
          'expires_on',
          'notes',
          'tags',
          'purchase_amount',
          'purchase_currency',
        ],
        target_count: null,
      })
      const createDetail = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(createDetail.targets).toBeNull()
      expect(createDetail.changed_fields).toEqual(logs.logs[0]!.changed_fields)

      // 同值 PATCH（含规范化后相同）、非法输入、重复、未找到与无效 ID 都不写日志。
      const beforeNoops = await countLogs(fixture.db)
      expect(
        (
          await request(app, 'PATCH', `/api/domains/${created.id}`, {
            cookie,
            body: {
              name: 'EXAMPLE.com ',
              expires_on: '2030-01-01',
              notes: 'secret-domain-note',
              tags: ['SecretTagOne'],
              purchase_amount: 1200,
              purchase_currency: 'USD',
            },
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await request(app, 'PATCH', `/api/domains/${created.id}`, {
            cookie,
            body: {},
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(app, 'PATCH', `/api/domains/${created.id}`, {
            cookie,
            body: { expires_on: 'not-a-date' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(app, 'POST', '/api/domains', {
            cookie,
            body: { name: 'EXAMPLE.com', expires_on: '2030-01-01' },
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await request(app, 'PATCH', '/api/domains/99999', {
            cookie,
            body: { notes: 'x' },
          })
        ).status,
      ).toBe(404)
      expect(
        (await request(app, 'PATCH', '/api/domains/abc', { cookie, body: { notes: 'x' } })).status,
      ).toBe(400)
      expect((await request(app, 'DELETE', '/api/domains/99999', { cookie })).status).toBe(404)
      expect(await countLogs(fixture.db)).toBe(beforeNoops)

      // 规范化后的实际变更：名称小写、标签折叠去重、改免费后金额与币种归一清空。
      const updateResponse = await request(app, 'PATCH', `/api/domains/${created.id}`, {
        cookie,
        body: {
          name: '  Renamed.Example ',
          notes: null,
          tags: ['SecretTagB', 'SecretTagA', 'SecretTagB'],
          is_free: true,
          purchase_amount: 5000,
          purchase_currency: 'CNY',
        },
        headers: {
          'cf-connecting-ip': '2001:db8::9',
          'user-agent': DESKTOP_FIREFOX_UA,
        },
      })
      expect(updateResponse.status).toBe(200)
      const updated = (await updateResponse.json()) as DomainDto
      expect(updated).toMatchObject({
        name: 'renamed.example',
        notes: null,
        tags: ['secrettagb', 'secrettaga'],
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
      })
      logs = await listLogs(app, cookie, { module: 'domains', action: 'update', range: '7d' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: created.id,
        object_name: 'renamed.example',
        changed_fields: [
          'name',
          'notes',
          'tags',
          'is_free',
          'purchase_amount',
          'purchase_currency',
        ],
        client_ip: '2001:db8::9',
        device_type: 'desktop',
        browser: 'firefox',
        browser_version: '133.0',
        os: 'windows',
        os_version: '10.0',
      })

      // 删除后历史仍可读，名称取删除时实际对象名。
      expect((await request(app, 'DELETE', `/api/domains/${created.id}`, { cookie })).status).toBe(
        204,
      )
      expect((await request(app, 'GET', `/api/domains/${created.id}`, { cookie })).status).toBe(404)
      logs = await listLogs(app, cookie, { module: 'domains', action: 'delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: created.id,
        object_name: 'renamed.example',
        changed_fields: null,
        target_count: null,
      })
      const deleteDetail = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(deleteDetail).toMatchObject({
        object_name: 'renamed.example',
        targets: null,
      })

      // 批量删除：只记一条，完整目标快照取自实际删除结果且保持请求顺序。
      const alpha = await createDomain(app, cookie, {
        name: 'alpha.example',
        expires_on: '2030-01-01',
      })
      const beta = await createDomain(app, cookie, {
        name: 'beta.example',
        expires_on: '2030-01-01',
      })
      const createLogs = await listLogs(app, cookie, {
        module: 'domains',
        action: 'create',
        pageSize: 100,
      })
      expect(createLogs.total).toBe(3)
      expect(createLogs.logs[0]?.changed_fields).toEqual(['name', 'expires_on'])
      const beforeBatch = await countLogs(fixture.db)
      const batchBody = {
        domainIds: [
          { id: beta.id, name: 'beta.example' },
          { id: alpha.id, name: 'alpha.example' },
        ],
      }
      const batchResponse = await request(app, 'POST', '/api/domains/batch-delete', {
        cookie,
        body: batchBody,
      })
      expect(batchResponse.status).toBe(200)
      expect(await batchResponse.json()).toEqual({ deletedCount: 2 })
      expect(await countLogs(fixture.db)).toBe(beforeBatch + 1)
      logs = await listLogs(app, cookie, { module: 'domains', action: 'batch_delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'success',
        object_id: null,
        object_name: null,
        changed_fields: null,
        target_count: 2,
      })
      const batchDetail = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(batchDetail.targets).toEqual([
        { type: 'domain', id: beta.id, name: 'beta.example' },
        { type: 'domain', id: alpha.id, name: 'alpha.example' },
      ])

      // 重放同一批量请求（快照冲突）与非法批量请求不写日志。
      expect(
        (
          await request(app, 'POST', '/api/domains/batch-delete', {
            cookie,
            body: batchBody,
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await request(app, 'POST', '/api/domains/batch-delete', {
            cookie,
            body: { domainIds: [] },
          })
        ).status,
      ).toBe(400)
      expect(await countLogs(fixture.db)).toBe(beforeBatch + 1)

      const rawText = await logRowText(fixture.db, 'domains')
      for (const secret of [
        'secret-domain-note',
        'secrettagone',
        'secrettagb',
        '1200',
        '5000',
        'USD',
        'CNY',
      ]) {
        expect(rawText).not.toContain(secret)
      }
    }, 30000)

    it('sites: records create, mixed update, toggle_active, delete history and batch delete; skips non-events', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const headers = {
        'cf-connecting-ip': '203.0.113.21',
        'user-agent': MOBILE_SAFARI_UA,
      }

      expect(
        (
          await request(app, 'POST', '/api/sites', {
            body: { name: '未授权', url: 'https://denied.example' },
          })
        ).status,
      ).toBe(401)
      expect(await countLogs(fixture.db)).toBe(0)

      const site = await createSite(
        app,
        cookie,
        {
          name: ' 我的站点 ',
          url: 'https://site.example/secret-path',
          category: ' 工具 ',
          icon_url: '',
          notes: 'secret-site-note',
        },
        headers,
      )
      expect(site).toMatchObject({
        name: '我的站点',
        category: '工具',
        icon_url: null,
        is_active: true,
      })
      let logs = await listLogs(app, cookie, { module: 'sites', pageSize: 100 })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        action: 'create',
        result: 'success',
        client_ip: '203.0.113.21',
        device_type: 'mobile',
        browser: 'safari',
        browser_version: '17.5',
        os: 'ios',
        os_version: '17.5',
        object_id: site.id,
        object_name: '我的站点',
        changed_fields: ['name', 'url', 'category', 'notes'],
        target_count: null,
      })

      const beforeNoops = await countLogs(fixture.db)
      // 同值 PATCH 不记。
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: {
              name: '我的站点',
              url: 'https://site.example/secret-path',
              category: '工具',
              icon_url: null,
              notes: 'secret-site-note',
            },
          })
        ).status,
      ).toBe(200)
      // 校验失败、重复名、未找到、无效 ID 不记。
      expect(
        (await request(app, 'PATCH', `/api/sites/${site.id}`, { cookie, body: {} })).status,
      ).toBe(400)
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: { url: 'ftp://bad.example' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(app, 'POST', '/api/sites', {
            cookie,
            body: { name: '我的站点', url: 'https://other.example' },
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await request(app, 'PATCH', '/api/sites/99999', {
            cookie,
            body: { name: 'x' },
          })
        ).status,
      ).toBe(404)
      expect((await request(app, 'DELETE', '/api/sites/99999', { cookie })).status).toBe(404)
      expect(await countLogs(fixture.db)).toBe(beforeNoops)

      // 混合编辑（含启停开关）：只记一条 update 并列变化字段，不再额外记启停。
      const mixedResponse = await request(app, 'PATCH', `/api/sites/${site.id}`, {
        cookie,
        body: { name: ' 新站点 ', is_active: false },
      })
      expect(mixedResponse.status).toBe(200)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'update' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: site.id,
        object_name: '新站点',
        changed_fields: ['name', 'is_active'],
      })

      // 仅启停：记 toggle_active；重复同值或无实际变化的混合请求不记。
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: { is_active: true },
          })
        ).status,
      ).toBe(200)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'toggle_active' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: site.id,
        object_name: '新站点',
        changed_fields: ['is_active', 'is_active:enabled'],
      })
      const afterToggle = await countLogs(fixture.db)
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: { is_active: true },
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: { is_active: true, name: '新站点' },
          })
        ).status,
      ).toBe(200)
      expect(await countLogs(fixture.db)).toBe(afterToggle)
      // 反方向启停记停用方向标识。
      expect(
        (
          await request(app, 'PATCH', `/api/sites/${site.id}`, {
            cookie,
            body: { is_active: false },
          })
        ).status,
      ).toBe(200)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'toggle_active' })
      expect(logs.total).toBe(2)
      expect(logs.logs[0]).toMatchObject({
        object_id: site.id,
        object_name: '新站点',
        changed_fields: ['is_active', 'is_active:disabled'],
      })

      // 收藏与重排不记日志。
      const second = await createSite(app, cookie, {
        name: 'favorite-target',
        url: 'https://favorite.example',
      })
      const beforeFavorites = await countLogs(fixture.db)
      expect((await request(app, 'PUT', `/api/sites/${site.id}/favorite`, { cookie })).status).toBe(
        200,
      )
      expect(
        (await request(app, 'PUT', `/api/sites/${second.id}/favorite`, { cookie })).status,
      ).toBe(200)
      expect(
        (
          await request(app, 'PUT', '/api/site-favorites/order', {
            cookie,
            body: {
              siteIds: [second.id, site.id],
              expectedSiteIds: [site.id, second.id],
            },
          })
        ).status,
      ).toBe(200)
      expect(await countLogs(fixture.db)).toBe(beforeFavorites)

      // 单删：名称快照保留，删除后历史仍可读。
      expect((await request(app, 'DELETE', `/api/sites/${site.id}`, { cookie })).status).toBe(204)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'success',
        object_id: site.id,
        object_name: '新站点',
        changed_fields: null,
        target_count: null,
      })
      expect((await detailLog(app, cookie, logs.logs[0]!.id)).targets).toBeNull()

      // 批量删除：一条事件完整快照，重放冲突不记。
      const first = await createSite(app, cookie, {
        name: 'batch-one',
        url: 'https://one.example',
      })
      const secondBatch = await createSite(app, cookie, {
        name: 'batch-two',
        url: 'https://two.example',
      })
      const beforeBatch = await countLogs(fixture.db)
      const batchBody = {
        siteIds: [
          { id: secondBatch.id, name: 'batch-two', url: 'https://two.example' },
          { id: first.id, name: 'batch-one', url: 'https://one.example' },
        ],
      }
      const batchResponse = await request(app, 'POST', '/api/sites/batch-delete', {
        cookie,
        body: batchBody,
      })
      expect(batchResponse.status).toBe(200)
      expect(await batchResponse.json()).toEqual({ deletedCount: 2 })
      expect(await countLogs(fixture.db)).toBe(beforeBatch + 1)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'batch_delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({ target_count: 2, result: 'success' })
      expect((await detailLog(app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'site', id: secondBatch.id, name: 'batch-two' },
        { type: 'site', id: first.id, name: 'batch-one' },
      ])
      expect(
        (
          await request(app, 'POST', '/api/sites/batch-delete', {
            cookie,
            body: batchBody,
          })
        ).status,
      ).toBe(409)
      expect(await countLogs(fixture.db)).toBe(beforeBatch + 1)

      const rawText = await logRowText(fixture.db, 'sites')
      for (const secret of ['secret-path', 'secret-site-note', 'https://site.example']) {
        expect(rawText).not.toContain(secret)
      }
    }, 30000)

    it('sites set_accounts: logs actual additions, removals and clearing; skips invalid and no-change requests', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const site = await createSite(app, cookie, {
        name: '名单站点',
        url: 'https://roster.example',
      })
      const a1 = await createAccount(app, cookie, { identifier: 'secret-login-1' })
      const a2 = await createAccount(app, cookie, { identifier: 'secret-login-2' })
      const a3 = await createAccount(app, cookie, { identifier: 'secret-login-3' })
      await clearOperationLogs(fixture.db)

      const putRoster = (accountIds: unknown[], headers: Record<string, string> = {}) =>
        request(app, 'PUT', `/api/sites/${site.id}/accounts`, {
          cookie,
          body: { account_ids: accountIds },
          headers,
        })

      const addedResponse = await putRoster([a1.id, a2.id], {
        'cf-connecting-ip': '203.0.113.31',
        'user-agent': DESKTOP_FIREFOX_UA,
      })
      expect(addedResponse.status).toBe(200)
      let logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'success',
        reason_code: null,
        client_ip: '203.0.113.31',
        browser: 'firefox',
        object_id: site.id,
        object_name: '名单站点',
        changed_fields: null,
        target_count: 2,
      })
      expect((await detailLog(app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'account', id: a1.id, change: 'added' },
        { type: 'account', id: a2.id, change: 'added' },
      ])

      // 重复设置同一名单不写日志。
      expect((await putRoster([a1.id, a2.id])).status).toBe(200)
      expect(await countLogs(fixture.db)).toBe(1)

      // 增删混合：先列移除再列新增。
      expect((await putRoster([a2.id, a3.id])).status).toBe(200)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(2)
      const mixed = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(mixed.targets).toEqual([
        { type: 'account', id: a1.id, change: 'removed' },
        { type: 'account', id: a3.id, change: 'added' },
      ])

      // 清空名单：全部记为 removed。
      expect((await putRoster([])).status).toBe(200)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(3)
      const cleared = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(cleared.targets).toEqual([
        { type: 'account', id: a2.id, change: 'removed' },
        { type: 'account', id: a3.id, change: 'removed' },
      ])

      // 校验失败、账号/站点不存在、非法 ID 与超出名单上限都不写日志。
      const beforeFailures = await countLogs(fixture.db)
      expect((await putRoster([a1.id, 99999])).status).toBe(400)
      expect((await putRoster([0])).status).toBe(400)
      expect(
        (
          await request(app, 'PUT', '/api/sites/99999/accounts', {
            cookie,
            body: { account_ids: [a1.id] },
          })
        ).status,
      ).toBe(404)
      expect(
        (
          await request(app, 'PUT', '/api/sites/not-an-id/accounts', {
            cookie,
            body: { account_ids: [a1.id] },
          })
        ).status,
      ).toBe(400)
      expect((await putRoster(Array.from({ length: 1001 }, (_, index) => index + 1))).status).toBe(
        400,
      )
      expect(await countLogs(fixture.db)).toBe(beforeFailures)
      const rawText = await logRowText(fixture.db, 'sites')
      expect(rawText).not.toContain('secret-login')
    }, 30000)

    it('sites set_accounts: records partial completion for readback conflict and failed add, and writes nothing for no-op failures', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const site = await createSite(app, cookie, {
        name: '部分站点',
        url: 'https://partial.example',
      })
      const b1 = await createAccount(app, cookie, { identifier: 'partial-b1' })
      const b2 = await createAccount(app, cookie, { identifier: 'partial-b2' })
      expect(
        (
          await request(app, 'PUT', `/api/sites/${site.id}/accounts`, {
            cookie,
            body: { account_ids: [b1.id] },
          })
        ).status,
      ).toBe(200)
      await clearOperationLogs(fixture.db)

      // 写完回读冲突：两次写入都实际生效，回读前另一路改动使名单偏离预期。
      let armedReadback = true
      let interceptedReadback = false
      const readbackProxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (
            armedReadback &&
            sql.includes('SELECT id FROM accounts') &&
            sql.includes('ORDER BY id')
          ) {
            armedReadback = false
            interceptedReadback = true
            await fixture!.db.run('UPDATE accounts SET site_ids = ? WHERE id = ?', ['[]', b2.id])
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const readbackApp = makeApp(readbackProxy)
      const conflictResponse = await request(readbackApp, 'PUT', `/api/sites/${site.id}/accounts`, {
        cookie,
        body: { account_ids: [b2.id] },
      })
      expect(interceptedReadback).toBe(true)
      expect(conflictResponse.status).toBe(400)
      expect(await conflictResponse.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'account_ids', message: '部分账号未能按名单设置，请重试' }],
      })
      let logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: site.id,
        object_name: '部分站点',
        target_count: 2,
      })
      expect((await detailLog(app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'account', id: b1.id, change: 'removed' },
        { type: 'account', id: b2.id, change: 'added' },
      ])

      // 先移除成功后添加失败：保留 500 响应，记录已确认的移除明细。
      const secondSite = await createSite(app, cookie, {
        name: '失败站点',
        url: 'https://partial-fail.example',
      })
      const c1 = await createAccount(app, cookie, { identifier: 'partial-c1' })
      const c2 = await createAccount(app, cookie, { identifier: 'partial-c2' })
      const c3 = await createAccount(app, cookie, { identifier: 'partial-c3' })
      expect(
        (
          await request(app, 'PUT', `/api/sites/${secondSite.id}/accounts`, {
            cookie,
            body: { account_ids: [c1.id, c2.id] },
          })
        ).status,
      ).toBe(200)
      await clearOperationLogs(fixture.db)

      let armedAdd = true
      let interceptedAdd = false
      const addProxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (armedAdd && sql.includes('json_insert')) {
            armedAdd = false
            interceptedAdd = true
            throw new Error('simulated partial failure')
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const addApp = makeApp(addProxy)
      const failedResponse = await request(addApp, 'PUT', `/api/sites/${secondSite.id}/accounts`, {
        cookie,
        body: { account_ids: [c3.id] },
      })
      expect(interceptedAdd).toBe(true)
      expect(failedResponse.status).toBe(500)
      logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'partial',
        reason_code: 'internal_error',
        object_id: secondSite.id,
        object_name: '失败站点',
        target_count: 2,
      })
      expect((await detailLog(app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'account', id: c1.id, change: 'removed' },
        { type: 'account', id: c2.id, change: 'removed' },
      ])

      // 写入前站点被并发删除：触发器的被动变化不算本次写入，不记成功或部分完成。
      const thirdSite = await createSite(app, cookie, {
        name: '消失站点',
        url: 'https://deleted-before-write.example',
      })
      const d1 = await createAccount(app, cookie, { identifier: 'partial-d1' })
      expect(
        (
          await request(app, 'PUT', `/api/sites/${thirdSite.id}/accounts`, {
            cookie,
            body: { account_ids: [d1.id] },
          })
        ).status,
      ).toBe(200)
      await clearOperationLogs(fixture.db)
      let armedDelete = true
      let interceptedDelete = false
      const deleteProxy: Database = {
        run: async (sql, parameters) => {
          if (armedDelete && sql.includes('UPDATE accounts')) {
            armedDelete = false
            interceptedDelete = true
            await fixture!.db.run('DELETE FROM sites WHERE id = ?', [thirdSite.id])
          }
          return fixture!.db.run(sql, parameters)
        },
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (armedDelete && sql.includes('UPDATE accounts')) {
            armedDelete = false
            interceptedDelete = true
            await fixture!.db.run('DELETE FROM sites WHERE id = ?', [thirdSite.id])
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const deleteApp = makeApp(deleteProxy)
      const goneResponse = await request(deleteApp, 'PUT', `/api/sites/${thirdSite.id}/accounts`, {
        cookie,
        body: { account_ids: [d1.id] },
      })
      expect(interceptedDelete).toBe(true)
      expect(goneResponse.status).toBe(400)
      expect(await countLogs(fixture.db)).toBe(0)
    }, 30000)

    it('sites set_accounts: records a large replacement of 1000 removed and 1000 added accounts in one event', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const siteResult = await fixture.db.run(
        'INSERT INTO sites (name, url, is_active) VALUES (?, ?, 1)',
        ['大批量站点', 'https://large-roster.example'],
      )
      const siteId = Number(siteResult.lastRowId)
      const timestamp = new Date(NOW_MS).toISOString()
      const chunkSize = 19
      for (let start = 1; start <= 2000; start += chunkSize) {
        const identifiers = Array.from(
          { length: Math.min(chunkSize, 2000 - start + 1) },
          (_, index) => `bulk-${start + index}`,
        )
        const placeholders = identifiers.map(() => '(?, ?, ?, ?, ?)').join(', ')
        const parameters = identifiers.flatMap((identifier, index) => [
          identifier,
          start + index <= 1000 ? JSON.stringify([siteId]) : '[]',
          timestamp,
          timestamp,
          '[]',
        ])
        // accounts 的列顺序：identifier, site_ids, created_at, updated_at, tags。
        await fixture.db.run(
          `INSERT INTO accounts (identifier, site_ids, created_at, updated_at, tags) VALUES ${placeholders}`,
          parameters,
        )
      }
      const accountIds = (
        await fixture.db.all<{ id: number }>('SELECT id FROM accounts ORDER BY id')
      ).map((row) => row.id)
      expect(accountIds).toHaveLength(2000)
      const oldIds = accountIds.slice(0, 1000)
      const newIds = accountIds.slice(1000)
      await clearOperationLogs(fixture.db)

      const response = await request(app, 'PUT', `/api/sites/${siteId}/accounts`, {
        cookie,
        body: { account_ids: newIds },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ accountIds: newIds })
      const logs = await listLogs(app, cookie, { module: 'sites', action: 'set_accounts' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'success',
        reason_code: null,
        object_id: siteId,
        object_name: '大批量站点',
        target_count: 2000,
      })
      const detail = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(detail.targets).not.toBeNull()
      const targets = detail.targets ?? []
      expect(targets).toHaveLength(2000)
      expect(targets.slice(0, 1000)).toEqual(
        oldIds.map((id) => ({ type: 'account', id, change: 'removed' })),
      )
      expect(targets.slice(1000)).toEqual(
        newIds.map((id) => ({ type: 'account', id, change: 'added' })),
      )
    }, 60000)

    it('accounts: records create, update/toggle, site link changes and delete; skips non-events and passive triggers', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      let clockMs = NOW_MS
      const clockApp = makeApp(fixture.db, {
        clientIdentity: workerIdentity,
        now: () => new Date(clockMs),
      })
      const site1 = await createSite(app, cookie, {
        name: '账号站点一',
        url: 'https://account-site-1.example',
      })
      const site2 = await createSite(app, cookie, {
        name: '账号站点二',
        url: 'https://account-site-2.example',
      })
      await clearOperationLogs(fixture.db)
      const headers = {
        'cf-connecting-ip': '203.0.113.41',
        'user-agent': DESKTOP_CHROME_UA,
      }

      const account = await createAccount(
        clockApp,
        cookie,
        {
          name: 'Secret Account Name',
          identifier: 'secret-login@example.com',
          email: 'secret-mail@example.com',
          tags: ['SecretTag'],
          site_ids: [site1.id, site2.id],
          password_location: 'SecretVault/slot-1',
          notes: 'secret-account-note',
        },
        headers,
      )
      let logs = await listLogs(clockApp, cookie, { module: 'accounts', pageSize: 100 })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        action: 'create',
        result: 'success',
        client_ip: '203.0.113.41',
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
        os: 'windows',
        os_version: '10.0',
        object_id: account.id,
        object_name: null,
        changed_fields: [
          'name',
          'identifier',
          'email',
          'tags',
          'site_ids',
          'password_location',
          'notes',
        ],
        target_count: null,
      })
      expect((await detailLog(clockApp, cookie, logs.logs[0]!.id)).targets).toBeNull()

      // 同值 PATCH：只改了 updated_at，不写日志。
      const beforeNoop = await countLogs(fixture.db)
      clockMs = NOW_MS + 60_000
      const sameResponse = await request(clockApp, 'PATCH', `/api/accounts/${account.id}`, {
        cookie,
        body: {
          name: 'Secret Account Name',
          identifier: 'secret-login@example.com',
          email: 'secret-mail@example.com',
          tags: ['secrettag'],
          site_ids: [site1.id, site2.id],
          password_location: 'SecretVault/slot-1',
          notes: 'secret-account-note',
          is_active: true,
        },
      })
      expect(sameResponse.status).toBe(200)
      const sameBody = (await sameResponse.json()) as AccountDto
      expect(sameBody.updated_at).toBe(new Date(clockMs).toISOString())
      expect(await countLogs(fixture.db)).toBe(beforeNoop)

      // 仅启停：toggle_active；再次同值不记。
      clockMs += 60_000
      expect(
        (
          await request(clockApp, 'PATCH', `/api/accounts/${account.id}`, {
            cookie,
            body: { is_active: false },
          })
        ).status,
      ).toBe(200)
      logs = await listLogs(clockApp, cookie, { module: 'accounts', action: 'toggle_active' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: account.id,
        object_name: null,
        changed_fields: ['is_active', 'is_active:disabled'],
      })
      const afterToggle = await countLogs(fixture.db)
      expect(
        (
          await request(clockApp, 'PATCH', `/api/accounts/${account.id}`, {
            cookie,
            body: { is_active: false },
          })
        ).status,
      ).toBe(200)
      expect(await countLogs(fixture.db)).toBe(afterToggle)

      // 预先建立「域名 → 账号 + 站点」关联，稍后由账号触发器的被动清空不得另记域名日志。
      const linkedDomain = await createDomain(clockApp, cookie, {
        name: 'trigger.example',
        expires_on: '2030-01-01',
        registrar_site_id: site1.id,
        registrar_account_id: account.id,
      })
      logs = await listLogs(clockApp, cookie, { module: 'domains' })
      expect(logs.total).toBe(1)

      // 混合编辑：改名称、改关联站点（触发清空域名账号列）、开启账号，只记一条 accounts update。
      clockMs += 60_000
      const mixedResponse = await request(clockApp, 'PATCH', `/api/accounts/${account.id}`, {
        cookie,
        body: { name: 'New Secret Name', site_ids: [site2.id], is_active: true },
      })
      expect(mixedResponse.status).toBe(200)
      logs = await listLogs(clockApp, cookie, { module: 'accounts', action: 'update' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        object_id: account.id,
        object_name: null,
        changed_fields: ['name', 'site_ids', 'is_active'],
        target_count: 1,
      })
      expect((await detailLog(clockApp, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'site', id: site1.id, change: 'removed' },
      ])
      const domainAfter = (await (
        await request(clockApp, 'GET', `/api/domains/${linkedDomain.id}`, { cookie })
      ).json()) as DomainDto
      expect(domainAfter.registrar_account_id).toBeNull()
      expect((await listLogs(clockApp, cookie, { module: 'domains' })).total).toBe(1)

      // 校验失败、未找到、无效 ID 与非法输入都不写日志。
      const beforeFailures = await countLogs(fixture.db)
      expect(
        (
          await request(clockApp, 'PATCH', `/api/accounts/${account.id}`, {
            cookie,
            body: { site_ids: [99999] },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(clockApp, 'PATCH', '/api/accounts/abc', {
            cookie,
            body: { name: 'x' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(clockApp, 'PATCH', '/api/accounts/99999', {
            cookie,
            body: { name: 'x' },
          })
        ).status,
      ).toBe(404)
      expect(
        (
          await request(clockApp, 'POST', '/api/accounts', {
            cookie,
            body: { identifier: '' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await request(clockApp, 'POST', '/api/accounts', {
            cookie,
            body: { identifier: 'invalid-site', site_ids: [99999] },
          })
        ).status,
      ).toBe(400)
      expect((await request(clockApp, 'DELETE', '/api/accounts/99999', { cookie })).status).toBe(
        404,
      )
      expect(await countLogs(fixture.db)).toBe(beforeFailures)

      // 删除：只记编号与删除动作，删除后历史仍可读。
      clockMs += 60_000
      expect(
        (await request(clockApp, 'DELETE', `/api/accounts/${account.id}`, { cookie })).status,
      ).toBe(204)
      logs = await listLogs(clockApp, cookie, { module: 'accounts', action: 'delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'success',
        object_id: account.id,
        object_name: null,
        changed_fields: null,
        target_count: null,
      })
      const deleteDetail = await detailLog(clockApp, cookie, logs.logs[0]!.id)
      expect(deleteDetail.targets).toBeNull()
      expect(deleteDetail.object_id).toBe(account.id)

      const rawText = await logRowText(fixture.db, 'accounts')
      for (const secret of [
        'Secret Account Name',
        'New Secret Name',
        'secret-login@example.com',
        'secret-mail@example.com',
        'SecretTag',
        'secrettag',
        'SecretVault',
        'secret-account-note',
      ]) {
        expect(rawText).not.toContain(secret)
      }
    }, 30000)

    it('batch delete: records one complete 1000-target snapshot and rejects oversized payloads without logging', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const chunkSize = 45
      for (let start = 1; start <= 1000; start += chunkSize) {
        const indexes = Array.from(
          { length: Math.min(chunkSize, 1000 - start + 1) },
          (_, offset) => start + offset,
        )
        const placeholders = indexes.map(() => '(?, ?)').join(', ')
        const parameters = indexes.flatMap((index) => [
          `domain-${String(index).padStart(4, '0')}.example`,
          '2030-01-01',
        ])
        await fixture.db.run(
          `INSERT INTO domains (name, expires_on) VALUES ${placeholders}`,
          parameters,
        )
      }
      const domainTargets = Array.from({ length: 1000 }, (_, index) => {
        const id = 1000 - index
        return { id, name: `domain-${String(id).padStart(4, '0')}.example` }
      })
      const batchResponse = await request(app, 'POST', '/api/domains/batch-delete', {
        cookie,
        body: { domainIds: domainTargets },
      })
      expect(batchResponse.status).toBe(200)
      expect(await batchResponse.json()).toEqual({ deletedCount: 1000 })
      expect(await countLogs(fixture.db)).toBe(1)
      const logs = await listLogs(app, cookie, { module: 'domains', action: 'batch_delete' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({ result: 'success', target_count: 1000 })
      const detail = await detailLog(app, cookie, logs.logs[0]!.id)
      expect(detail.targets).toHaveLength(1000)
      expect(detail.targets?.[0]).toEqual({
        type: 'domain',
        id: 1000,
        name: 'domain-1000.example',
      })
      expect(detail.targets?.[999]).toEqual({
        type: 'domain',
        id: 1,
        name: 'domain-0001.example',
      })

      // 站点批量删除 1000 条同样只记一条完整快照。
      for (let start = 1; start <= 1000; start += chunkSize) {
        const indexes = Array.from(
          { length: Math.min(chunkSize, 1000 - start + 1) },
          (_, offset) => start + offset,
        )
        const placeholders = indexes.map(() => '(?, ?)').join(', ')
        const parameters = indexes.flatMap((index) => [
          `site-${String(index).padStart(4, '0')}`,
          `https://site-${String(index).padStart(4, '0')}.example`,
        ])
        await fixture.db.run(`INSERT INTO sites (name, url) VALUES ${placeholders}`, parameters)
      }
      const siteTargets = Array.from({ length: 1000 }, (_, index) => {
        const id = 1000 - index
        const padded = String(id).padStart(4, '0')
        return { id, name: `site-${padded}`, url: `https://site-${padded}.example` }
      })
      const siteBatchResponse = await request(app, 'POST', '/api/sites/batch-delete', {
        cookie,
        body: { siteIds: siteTargets },
      })
      expect(siteBatchResponse.status).toBe(200)
      expect(await siteBatchResponse.json()).toEqual({ deletedCount: 1000 })
      expect(await countLogs(fixture.db)).toBe(2)
      const siteLogs = await listLogs(app, cookie, {
        module: 'sites',
        action: 'batch_delete',
      })
      expect(siteLogs.total).toBe(1)
      expect(siteLogs.logs[0]).toMatchObject({ result: 'success', target_count: 1000 })
      const siteDetail = await detailLog(app, cookie, siteLogs.logs[0]!.id)
      expect(siteDetail.targets).toHaveLength(1000)
      expect(siteDetail.targets?.[0]).toEqual({
        type: 'site',
        id: 1000,
        name: 'site-1000',
      })
      expect(siteDetail.targets?.[999]).toEqual({
        type: 'site',
        id: 1,
        name: 'site-0001',
      })

      // 站点批量删除：超字节预算与超过 1000 条都在写入前拒绝，不写日志。
      const oversizedUrl = `https://${'a'.repeat(1980)}.example`
      const oversizedSites = Array.from({ length: 1000 }, (_, index) => ({
        id: index + 1,
        name: `site-${String(index + 1).padStart(4, '0')}`,
        url: oversizedUrl,
      }))
      expect(
        new TextEncoder().encode(JSON.stringify({ siteIds: oversizedSites })).length,
      ).toBeGreaterThan(SITE_BATCH_DELETE_MAX_JSON_BYTES)
      const tooLarge = await request(app, 'POST', '/api/sites/batch-delete', {
        cookie,
        body: { siteIds: oversizedSites },
      })
      expect(tooLarge.status).toBe(400)
      expect(await tooLarge.json()).toEqual({ error: 'batch_too_large' })
      const overLimit = await request(app, 'POST', '/api/sites/batch-delete', {
        cookie,
        body: {
          siteIds: Array.from({ length: 1001 }, (_, index) => ({
            id: index + 1,
            name: 'x',
            url: 'https://x.example',
          })),
        },
      })
      expect(overLimit.status).toBe(400)
      expect(await countLogs(fixture.db)).toBe(2)
    }, 60000)

    it('keeps business results when log writes fail and warns once per attempted event', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const existingSite = await createSite(app, cookie, {
        name: '已存在站点',
        url: 'https://existing.example',
      })
      const existingAccount = await createAccount(app, cookie, {
        identifier: 'existing-login',
      })
      await clearOperationLogs(fixture.db)

      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const secretFailure =
        'SQLITE_IOERR secret@example.com password=secret body=secret-body token=secret-token ua=SecretUA marker'
      const failingDb: Database = {
        run: async (sql, parameters) => {
          if (sql.startsWith('INSERT INTO operation_log')) throw new Error(secretFailure)
          return fixture!.db.run(sql, parameters)
        },
        all: <T>(sql: string, parameters?: SqlValue[]) => fixture!.db.all<T>(sql, parameters),
      }
      const failingApp = makeApp(failingDb, { clientIdentity: workerIdentity })
      const headers = {
        'cf-connecting-ip': '203.0.113.51',
        'user-agent': `${DESKTOP_CHROME_UA} SecretUA-FAIL`,
      }

      const createdDomain = await request(failingApp, 'POST', '/api/domains', {
        cookie,
        body: {
          name: 'resilient.example',
          expires_on: '2030-01-01',
          notes: 'secret-domain-body',
        },
        headers,
      })
      expect(createdDomain.status).toBe(201)
      const createdDomainText = await createdDomain.text()
      const domainBody = JSON.parse(createdDomainText) as DomainDto
      expect(domainBody.name).toBe('resilient.example')
      const patchedDomain = await request(failingApp, 'PATCH', `/api/domains/${domainBody.id}`, {
        cookie,
        body: { notes: 'changed-notes-value' },
        headers,
      })
      expect(patchedDomain.status).toBe(200)
      expect(((await patchedDomain.json()) as DomainDto).notes).toBe('changed-notes-value')

      const createdSite = await request(failingApp, 'POST', '/api/sites', {
        cookie,
        body: { name: '恢复站点', url: 'https://resilient-site.example' },
        headers,
      })
      expect(createdSite.status).toBe(201)
      const siteBody = (await createdSite.json()) as SiteRecord
      const toggled = await request(failingApp, 'PATCH', `/api/sites/${siteBody.id}`, {
        cookie,
        body: { is_active: false },
        headers,
      })
      expect(toggled.status).toBe(200)
      expect(((await toggled.json()) as SiteRecord).is_active).toBe(false)

      const createdAccount = await request(failingApp, 'POST', '/api/accounts', {
        cookie,
        body: { identifier: 'resilient-login@example.com', notes: 'secret-account-body' },
        headers,
      })
      expect(createdAccount.status).toBe(201)
      const accountBody = (await createdAccount.json()) as AccountDto
      const deletedAccount = await request(
        failingApp,
        'DELETE',
        `/api/accounts/${accountBody.id}`,
        {
          cookie,
          headers,
        },
      )
      expect(deletedAccount.status).toBe(204)
      expect(
        (await request(failingApp, 'GET', `/api/accounts/${accountBody.id}`, { cookie })).status,
      ).toBe(404)
      const rosterResponse = await request(
        failingApp,
        'PUT',
        `/api/sites/${existingSite.id}/accounts`,
        {
          cookie,
          body: { account_ids: [existingAccount.id] },
          headers,
        },
      )
      expect(rosterResponse.status).toBe(200)
      expect(await rosterResponse.json()).toEqual({ accountIds: [existingAccount.id] })

      // 校验失败不会尝试写日志，也不额外告警。
      expect(
        (
          await request(failingApp, 'PATCH', `/api/sites/${existingSite.id}`, {
            cookie,
            body: { url: 'not-a-url' },
          })
        ).status,
      ).toBe(400)
      expect(warn).toHaveBeenCalledTimes(7)
      for (const call of warn.mock.calls) {
        expect(call).toEqual([OPERATION_LOG_RECORD_FAILURE_WARNING])
      }
      const warningOutput = JSON.stringify(warn.mock.calls)
      for (const secret of [
        'SQLITE_IOERR',
        'secret@example.com',
        'secret-domain-body',
        'changed-notes-value',
        'secret-account-body',
        'SecretUA-FAIL',
        '203.0.113.51',
        secretFailure,
      ]) {
        expect(warningOutput).not.toContain(secret)
      }
      expect(createdDomainText).not.toContain('SQLITE_IOERR')
      expect(await countLogs(fixture.db)).toBe(0)

      const siteListResponse = await request(failingApp, 'GET', '/api/sites?pageSize=100', {
        cookie,
      })
      const siteList = (await siteListResponse.json()) as SiteListDto
      expect(siteList.sites.some((item) => item.name === '恢复站点')).toBe(true)
      const domainListResponse = await request(failingApp, 'GET', '/api/domains?pageSize=100', {
        cookie,
      })
      const domainList = (await domainListResponse.json()) as { total: number }
      expect(domainList.total).toBe(1)
    }, 30000)

    it('keeps client device and trusted IP isolated across concurrent business requests', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { app, cookie } = setup
      const sources = [
        {
          name: 'single-a.example',
          ip: '203.0.113.61',
          ua: DESKTOP_CHROME_UA,
          expected: {
            client_ip: '203.0.113.61',
            device_type: 'desktop',
            browser: 'chrome',
            browser_version: '131.0.6778.86',
            os: 'windows',
            os_version: '10.0',
          },
        },
        {
          name: 'single-b.example',
          ip: '2001:db8::62',
          ua: MOBILE_SAFARI_UA,
          expected: {
            client_ip: '2001:db8::62',
            device_type: 'mobile',
            browser: 'safari',
            browser_version: '17.5',
            os: 'ios',
            os_version: '17.5',
          },
        },
      ] as const
      const responses = await Promise.all(
        sources.flatMap((source) =>
          [1, 2].map((attempt) =>
            request(app, 'POST', '/api/domains', {
              cookie,
              body: {
                name: source.name.replace('.example', `${attempt}.example`),
                expires_on: '2030-01-01',
              },
              headers: {
                'cf-connecting-ip': source.ip,
                'user-agent': source.ua,
                'x-forwarded-for': '198.51.100.99',
              },
            }),
          ),
        ),
      )
      for (const response of responses) expect(response.status).toBe(201)
      const logs = await listLogs(app, cookie, { module: 'domains', pageSize: 100 })
      expect(logs.total).toBe(4)
      for (const log of logs.logs) {
        const source = sources.find((item) =>
          log.object_name?.startsWith(item.name.replace('.example', '')),
        )
        expect(source, log.object_name ?? '').toBeDefined()
        expect(log).toMatchObject(source!.expected)
      }

      // 未配置可信来源适配器时，转发头不会成为 client_ip，设备仍按 UA 记录。
      await clearOperationLogs(fixture.db)
      const plainApp = makeApp(fixture.db)
      const withoutAdapter = await request(plainApp, 'POST', '/api/domains', {
        cookie,
        body: { name: 'no-adapter.example', expires_on: '2030-01-01' },
        headers: {
          'cf-connecting-ip': '203.0.113.63',
          'x-forwarded-for': '203.0.113.64',
          'user-agent': DESKTOP_FIREFOX_UA,
        },
      })
      expect(withoutAdapter.status).toBe(201)
      const plainLogs = await listLogs(plainApp, cookie, { module: 'domains' })
      expect(plainLogs.logs[0]).toMatchObject({
        client_ip: null,
        device_type: 'desktop',
        browser: 'firefox',
        browser_version: '133.0',
        os: 'windows',
        os_version: '10.0',
      })

      // 可信来源适配器抛错时只把 client_ip 降级为 null，业务与其余来源字段照常记录。
      await clearOperationLogs(fixture.db)
      const throwingApp = makeApp(fixture.db, {
        clientIdentity: () => {
          throw new Error('identity adapter unavailable')
        },
      })
      const withThrowingAdapter = await request(throwingApp, 'POST', '/api/domains', {
        cookie,
        body: { name: 'adapter-failure.example', expires_on: '2030-01-01' },
        headers: {
          'cf-connecting-ip': '203.0.113.65',
          'user-agent': DESKTOP_CHROME_UA,
        },
      })
      expect(withThrowingAdapter.status).toBe(201)
      const collectedLogs = await listLogs(app, cookie, { module: 'domains' })
      expect(collectedLogs.total).toBe(1)
      expect(collectedLogs.logs[0]).toMatchObject({
        object_name: 'adapter-failure.example',
        client_ip: null,
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
      })
    }, 30000)

    it('domains create: logs the inserted snapshot under concurrent rename and notes', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      let armed = true
      let intercepted = false
      const proxy: Database = {
        run: async (sql, parameters) => {
          const result = await fixture!.db.run(sql, parameters)
          if (armed && sql.startsWith('INSERT INTO domains')) {
            armed = false
            intercepted = true
            await fixture!.db.run('UPDATE domains SET name = ?, notes = ? WHERE name = ?', [
              'concurrent-create.example',
              'concurrent-note',
              'create-race.example',
            ])
          }
          return result
        },
        all: <T>(sql: string, parameters?: SqlValue[]) => fixture!.db.all<T>(sql, parameters),
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'POST', '/api/domains', {
        cookie,
        body: { name: '  Create-Race.Example ', expires_on: '2030-01-01' },
        headers: {
          'cf-connecting-ip': '203.0.113.71',
          'user-agent': DESKTOP_CHROME_UA,
        },
      })
      expect(intercepted).toBe(true)
      expect(response.status).toBe(201)
      const created = (await response.json()) as DomainDto
      expect(created).toMatchObject({
        name: 'concurrent-create.example',
        notes: 'concurrent-note',
      })
      const logs = await listLogs(setup.app, cookie, { module: 'domains', action: 'create' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        module: 'domains',
        action: 'create',
        result: 'success',
        client_ip: '203.0.113.71',
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
        os: 'windows',
        os_version: '10.0',
        object_id: created.id,
        object_name: 'create-race.example',
        changed_fields: ['name', 'expires_on'],
        target_count: null,
      })
      expect((await detailLog(setup.app, cookie, logs.logs[0]!.id)).targets).toBeNull()
      expect(await countLogs(fixture.db)).toBe(1)
      const rawText = await logRowText(fixture.db, 'domains')
      expect(rawText).not.toContain('concurrent-create.example')
      expect(rawText).not.toContain('concurrent-note')
    }, 30000)

    it('sites create: logs the inserted snapshot under concurrent rename, category and notes', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      let armed = true
      let intercepted = false
      const proxy: Database = {
        run: async (sql, parameters) => {
          const result = await fixture!.db.run(sql, parameters)
          if (armed && sql.startsWith('INSERT INTO sites')) {
            armed = false
            intercepted = true
            await fixture!.db.run(
              'UPDATE sites SET name = ?, category = ?, notes = ? WHERE name = ?',
              ['并发改名站点', '并发分类', '并发备注', '创建竞态站点'],
            )
          }
          return result
        },
        all: <T>(sql: string, parameters?: SqlValue[]) => fixture!.db.all<T>(sql, parameters),
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'POST', '/api/sites', {
        cookie,
        body: { name: ' 创建竞态站点 ', url: ' https://create-race.example ' },
        headers: {
          'cf-connecting-ip': '203.0.113.72',
          'user-agent': MOBILE_SAFARI_UA,
        },
      })
      expect(intercepted).toBe(true)
      expect(response.status).toBe(201)
      const created = (await response.json()) as SiteRecord
      expect(created).toMatchObject({
        name: '并发改名站点',
        url: 'https://create-race.example',
        category: '并发分类',
        notes: '并发备注',
        is_active: true,
      })
      const logs = await listLogs(setup.app, cookie, { module: 'sites', action: 'create' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        module: 'sites',
        action: 'create',
        result: 'success',
        client_ip: '203.0.113.72',
        device_type: 'mobile',
        browser: 'safari',
        browser_version: '17.5',
        os: 'ios',
        os_version: '17.5',
        object_id: created.id,
        object_name: '创建竞态站点',
        changed_fields: ['name', 'url'],
        target_count: null,
      })
      expect((await detailLog(setup.app, cookie, logs.logs[0]!.id)).targets).toBeNull()
      expect(await countLogs(fixture.db)).toBe(1)
      const rawText = await logRowText(fixture.db, 'sites')
      expect(rawText).not.toContain('并发改名站点')
      expect(rawText).not.toContain('并发分类')
      expect(rawText).not.toContain('并发备注')
    }, 30000)

    it('accounts create: logs only the inserted snapshot under concurrent name, email and notes', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      let armed = true
      let intercepted = false
      const proxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          const rows = await fixture!.db.all<T>(sql, parameters)
          if (armed && sql.startsWith('INSERT INTO accounts')) {
            armed = false
            intercepted = true
            await fixture!.db.run(
              'UPDATE accounts SET name = ?, email = ?, notes = ? WHERE identifier = ?',
              ['并发名称', 'concurrent@example.com', '并发备注', 'Race-Login'],
            )
          }
          return rows
        },
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'POST', '/api/accounts', {
        cookie,
        body: { identifier: '  Race-Login  ' },
        headers: {
          'cf-connecting-ip': '203.0.113.73',
          'user-agent': DESKTOP_FIREFOX_UA,
        },
      })
      expect(intercepted).toBe(true)
      expect(response.status).toBe(201)
      const created = (await response.json()) as AccountDto
      expect(created).toMatchObject({
        identifier: 'Race-Login',
        name: '并发名称',
        email: 'concurrent@example.com',
        notes: '并发备注',
      })
      const logs = await listLogs(setup.app, cookie, { module: 'accounts', action: 'create' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        module: 'accounts',
        action: 'create',
        result: 'success',
        client_ip: '203.0.113.73',
        device_type: 'desktop',
        browser: 'firefox',
        browser_version: '133.0',
        os: 'windows',
        os_version: '10.0',
        object_id: created.id,
        object_name: null,
        changed_fields: ['identifier'],
        target_count: null,
      })
      expect((await detailLog(setup.app, cookie, logs.logs[0]!.id)).targets).toBeNull()
      expect(await countLogs(fixture.db)).toBe(1)
      const rawText = await logRowText(fixture.db, 'accounts')
      for (const secret of ['并发名称', 'concurrent@example.com', '并发备注', 'Race-Login']) {
        expect(rawText).not.toContain(secret)
      }
    }, 30000)

    it('accounts update: attributes only fields written by this request under concurrent changes', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      const site1 = await createSite(setup.app, cookie, {
        name: '归因站点一',
        url: 'https://attribution-1.example',
      })
      const site2 = await createSite(setup.app, cookie, {
        name: '归因站点二',
        url: 'https://attribution-2.example',
      })
      const site3 = await createSite(setup.app, cookie, {
        name: '归因站点三',
        url: 'https://attribution-3.example',
      })
      const site4 = await createSite(setup.app, cookie, {
        name: '归因站点四',
        url: 'https://attribution-4.example',
      })
      const account = await createAccount(setup.app, cookie, {
        identifier: 'attribution-login',
        name: 'Original Name',
        notes: 'original-note',
        site_ids: [site1.id, site2.id],
      })
      await clearOperationLogs(fixture.db)

      const isAccountGet = (sql: string) =>
        sql.startsWith('SELECT a.*,') && sql.includes('FROM accounts AS a WHERE a.id = ?')
      const appAfterPreRead = (concurrentSql: string, concurrentParameters: SqlValue[]) => {
        let armed = true
        let intercepted = false
        const proxy: Database = {
          run: (sql, parameters) => fixture!.db.run(sql, parameters),
          all: async <T>(sql: string, parameters?: SqlValue[]) => {
            if (armed && isAccountGet(sql)) {
              armed = false
              intercepted = true
              const rows = await fixture!.db.all<T>(sql, parameters)
              await fixture!.db.run(concurrentSql, concurrentParameters)
              return rows
            }
            return fixture!.db.all<T>(sql, parameters)
          },
        }
        return {
          app: makeApp(proxy, { clientIdentity: workerIdentity }),
          wasIntercepted: () => intercepted,
        }
      }

      // 同值请求：更新前另一请求改了 notes，不应把并发 notes 记到本次请求。
      const sameRequest = appAfterPreRead('UPDATE accounts SET notes = ? WHERE id = ?', [
        'concurrent-notes',
        account.id,
      ])
      const sameResponse = await request(sameRequest.app, 'PATCH', `/api/accounts/${account.id}`, {
        cookie,
        body: { name: 'Original Name' },
      })
      expect(sameRequest.wasIntercepted()).toBe(true)
      expect(sameResponse.status).toBe(200)
      expect(((await sameResponse.json()) as AccountDto).notes).toBe('concurrent-notes')
      expect(await countLogs(fixture.db)).toBe(0)

      // 仅启停：并发改名不应混入本次启停日志，也不应产生 update 事件。
      const toggleRequest = appAfterPreRead('UPDATE accounts SET name = ? WHERE id = ?', [
        'Concurrent Name',
        account.id,
      ])
      const toggleResponse = await request(
        toggleRequest.app,
        'PATCH',
        `/api/accounts/${account.id}`,
        { cookie, body: { is_active: false } },
      )
      expect(toggleRequest.wasIntercepted()).toBe(true)
      expect(toggleResponse.status).toBe(200)
      expect(((await toggleResponse.json()) as AccountDto).name).toBe('Concurrent Name')
      let logs = await listLogs(setup.app, cookie, { module: 'accounts', action: 'toggle_active' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        action: 'toggle_active',
        object_id: account.id,
        object_name: null,
        changed_fields: ['is_active', 'is_active:disabled'],
        target_count: null,
      })
      expect(await countLogs(fixture.db)).toBe(1)

      // 显式清空 notes：省略的 name 同时被并发修改，不应把 name 记到本次请求。
      const clearRequest = appAfterPreRead('UPDATE accounts SET name = ? WHERE id = ?', [
        'Concurrent Again',
        account.id,
      ])
      const clearResponse = await request(
        clearRequest.app,
        'PATCH',
        `/api/accounts/${account.id}`,
        { cookie, body: { notes: null } },
      )
      expect(clearRequest.wasIntercepted()).toBe(true)
      expect(clearResponse.status).toBe(200)
      expect(((await clearResponse.json()) as AccountDto).notes).toBeNull()
      logs = await listLogs(setup.app, cookie, { module: 'accounts', action: 'update' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        action: 'update',
        object_id: account.id,
        object_name: null,
        changed_fields: ['notes'],
        target_count: null,
      })
      expect(await countLogs(fixture.db)).toBe(2)

      // 账号侧修改关联站点：记录实际移除与新增的站点编号（各升序），不记站点名称。
      const siteChangeResponse = await request(setup.app, 'PATCH', `/api/accounts/${account.id}`, {
        cookie,
        body: { site_ids: [site4.id, site3.id] },
      })
      expect(siteChangeResponse.status).toBe(200)
      logs = await listLogs(setup.app, cookie, { module: 'accounts', action: 'update' })
      expect(logs.total).toBe(2)
      expect(logs.logs[0]).toMatchObject({
        action: 'update',
        object_id: account.id,
        object_name: null,
        changed_fields: ['site_ids'],
        target_count: 4,
      })
      expect((await detailLog(setup.app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'site', id: site1.id, change: 'removed' },
        { type: 'site', id: site2.id, change: 'removed' },
        { type: 'site', id: site3.id, change: 'added' },
        { type: 'site', id: site4.id, change: 'added' },
      ])
      const rawText = await logRowText(fixture.db, 'accounts')
      for (const secret of [
        'Original Name',
        'Concurrent Name',
        'Concurrent Again',
        'concurrent-notes',
      ]) {
        expect(rawText).not.toContain(secret)
      }
    }, 30000)

    it('domains update: logs the normalized request snapshot, not a later readback', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      const first = await createDomain(setup.app, cookie, {
        name: 'snapshot-a.example',
        expires_on: '2030-01-01',
        notes: 'note-a',
      })
      const second = await createDomain(setup.app, cookie, {
        name: 'snapshot-b.example',
        expires_on: '2030-01-01',
        notes: 'note-b',
      })
      await clearOperationLogs(fixture.db)

      const appWithWriteAfterUpdate = (concurrentSql: string, concurrentParameters: SqlValue[]) => {
        let armed = true
        let intercepted = false
        const proxy: Database = {
          run: async (sql, parameters) => {
            const result = await fixture!.db.run(sql, parameters)
            if (armed && sql.startsWith('UPDATE domains SET')) {
              armed = false
              intercepted = true
              await fixture!.db.run(concurrentSql, concurrentParameters)
            }
            return result
          },
          all: <T>(sql: string, parameters?: SqlValue[]) => fixture!.db.all<T>(sql, parameters),
        }
        return {
          app: makeApp(proxy, { clientIdentity: workerIdentity }),
          wasIntercepted: () => intercepted,
        }
      }

      // 本次改名 + 改备注：写入后另一请求再改名与改到期日，日志仍绑定本次写入的名称与字段。
      const renamed = appWithWriteAfterUpdate(
        'UPDATE domains SET name = ?, expires_on = ? WHERE id = ?',
        ['concurrent-c.example', '2031-01-01', first.id],
      )
      const renamedResponse = await request(renamed.app, 'PATCH', `/api/domains/${first.id}`, {
        cookie,
        body: { name: '  Snapshot-A2.Example ', notes: 'new-a' },
      })
      expect(renamed.wasIntercepted()).toBe(true)
      expect(renamedResponse.status).toBe(200)
      expect(await renamedResponse.json()).toMatchObject({
        name: 'concurrent-c.example',
        expires_on: '2031-01-01',
        notes: 'new-a',
      })
      let logs = await listLogs(setup.app, cookie, { module: 'domains', action: 'update' })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        action: 'update',
        object_id: first.id,
        object_name: 'snapshot-a2.example',
        changed_fields: ['name', 'notes'],
        target_count: null,
      })

      // 本次只改备注：并发改名与改到期日不得被归到本次请求，名称快照取本次写入的名称。
      const notesOnly = appWithWriteAfterUpdate(
        'UPDATE domains SET name = ?, expires_on = ? WHERE id = ?',
        ['concurrent-d.example', '2032-01-01', second.id],
      )
      const notesResponse = await request(notesOnly.app, 'PATCH', `/api/domains/${second.id}`, {
        cookie,
        body: { notes: 'new-b' },
      })
      expect(notesOnly.wasIntercepted()).toBe(true)
      expect(notesResponse.status).toBe(200)
      expect(await notesResponse.json()).toMatchObject({
        name: 'concurrent-d.example',
        expires_on: '2032-01-01',
        notes: 'new-b',
      })
      logs = await listLogs(setup.app, cookie, { module: 'domains', action: 'update' })
      expect(logs.total).toBe(2)
      expect(logs.logs[0]).toMatchObject({
        action: 'update',
        object_id: second.id,
        object_name: 'snapshot-b.example',
        changed_fields: ['notes'],
        target_count: null,
      })
    }, 30000)

    it('accounts update: keeps business result and warns once when the pre-read fails', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      const account = await createAccount(setup.app, cookie, {
        identifier: 'pre-read-login',
        name: 'Pre Read Name',
        notes: 'secret-pre-note',
      })
      await clearOperationLogs(fixture.db)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const secretError = 'SQLITE_IOERR secret@example.com body=secret-body token=secret-token'
      let armed = true
      const proxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (
            sql.startsWith('SELECT a.*,') &&
            sql.includes('FROM accounts AS a WHERE a.id = ?') &&
            (armed || parameters?.[0] === 99999)
          ) {
            armed = false
            throw new Error(secretError)
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'PATCH', `/api/accounts/${account.id}`, {
        cookie,
        body: { name: 'Pre Read Updated', notes: 'secret-new-note' },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        id: account.id,
        name: 'Pre Read Updated',
        notes: 'secret-new-note',
      })
      expect(await countLogs(fixture.db)).toBe(0)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls).toEqual([[OPERATION_LOG_ACCOUNT_DIFF_UNAVAILABLE_WARNING]])
      const output = JSON.stringify(warn.mock.calls)
      for (const secret of [
        secretError,
        'secret@example.com',
        'secret-body',
        'secret-token',
        'secret-new-note',
        'Pre Read Updated',
        account.identifier,
        String(account.id),
      ]) {
        expect(output).not.toContain(secret)
      }
      // 预读失败但更新未成功（账号不存在）：返回原有 404，不告警、不写事件。
      const missing = await request(app, 'PATCH', '/api/accounts/99999', {
        cookie,
        body: { name: 'Missing' },
      })
      expect(missing.status).toBe(404)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(await countLogs(fixture.db)).toBe(0)
      expect(
        await fixture.db.all<{ name: string; notes: string | null }>(
          'SELECT name, notes FROM accounts WHERE id = ?',
          [account.id],
        ),
      ).toEqual([{ name: 'Pre Read Updated', notes: 'secret-new-note' }])
    }, 30000)

    it('sites set_accounts: readback failure after writes records partial/internal_error and returns 500', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      const site = await createSite(setup.app, cookie, {
        name: '回读失败站点',
        url: 'https://readback-failure.example',
      })
      const b1 = await createAccount(setup.app, cookie, { identifier: 'readback-b1' })
      const b2 = await createAccount(setup.app, cookie, { identifier: 'readback-b2' })
      expect(
        (
          await request(setup.app, 'PUT', `/api/sites/${site.id}/accounts`, {
            cookie,
            body: { account_ids: [b1.id] },
          })
        ).status,
      ).toBe(200)
      await clearOperationLogs(fixture.db)

      let armed = true
      let intercepted = false
      const proxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (
            armed &&
            sql.includes('SELECT id FROM accounts') &&
            sql.includes('json_each(accounts.site_ids)') &&
            sql.includes('ORDER BY id')
          ) {
            armed = false
            intercepted = true
            throw new Error('simulated readback failure')
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'PUT', `/api/sites/${site.id}/accounts`, {
        cookie,
        body: { account_ids: [b2.id] },
      })
      expect(intercepted).toBe(true)
      expect(response.status).toBe(500)
      expect(await response.text()).toBe('Internal Server Error')
      const logs = await listLogs(setup.app, cookie, {
        module: 'sites',
        action: 'set_accounts',
      })
      expect(logs.total).toBe(1)
      expect(logs.logs[0]).toMatchObject({
        result: 'partial',
        reason_code: 'internal_error',
        object_id: site.id,
        object_name: '回读失败站点',
        target_count: 2,
      })
      expect((await detailLog(setup.app, cookie, logs.logs[0]!.id)).targets).toEqual([
        { type: 'account', id: b1.id, change: 'removed' },
        { type: 'account', id: b2.id, change: 'added' },
      ])
      expect(
        (
          await fixture.db.all<{ site_ids: string }>('SELECT site_ids FROM accounts WHERE id = ?', [
            b1.id,
          ])
        )[0]?.site_ids,
      ).toBe('[]')
      expect(
        (
          await fixture.db.all<{ site_ids: string }>('SELECT site_ids FROM accounts WHERE id = ?', [
            b2.id,
          ])
        )[0]?.site_ids,
      ).toBe(JSON.stringify([site.id]))
    }, 30000)

    it('sites set_accounts: remove failure before writing returns 500 and records no event', async () => {
      const setup = await setupApp(createFixture, { clientIdentity: workerIdentity })
      fixture = setup.fixture
      const { cookie } = setup
      const site = await createSite(setup.app, cookie, {
        name: '移除失败站点',
        url: 'https://remove-failure.example',
      })
      const b1 = await createAccount(setup.app, cookie, { identifier: 'remove-b1' })
      const b2 = await createAccount(setup.app, cookie, { identifier: 'remove-b2' })
      expect(
        (
          await request(setup.app, 'PUT', `/api/sites/${site.id}/accounts`, {
            cookie,
            body: { account_ids: [b1.id] },
          })
        ).status,
      ).toBe(200)
      await clearOperationLogs(fixture.db)

      let armed = true
      let intercepted = false
      const proxy: Database = {
        run: (sql, parameters) => fixture!.db.run(sql, parameters),
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          if (armed && sql.includes('UPDATE accounts') && sql.includes('json_group_array')) {
            armed = false
            intercepted = true
            throw new Error('simulated remove failure before write')
          }
          return fixture!.db.all<T>(sql, parameters)
        },
      }
      const app = makeApp(proxy, { clientIdentity: workerIdentity })
      const response = await request(app, 'PUT', `/api/sites/${site.id}/accounts`, {
        cookie,
        body: { account_ids: [b2.id] },
      })
      expect(intercepted).toBe(true)
      expect(response.status).toBe(500)
      expect(await response.text()).toBe('Internal Server Error')
      expect(await countLogs(fixture.db)).toBe(0)
      expect(
        (
          await fixture.db.all<{ site_ids: string }>('SELECT site_ids FROM accounts WHERE id = ?', [
            b1.id,
          ])
        )[0]?.site_ids,
      ).toBe(JSON.stringify([site.id]))
      expect(
        (
          await fixture.db.all<{ site_ids: string }>('SELECT site_ids FROM accounts WHERE id = ?', [
            b2.id,
          ])
        )[0]?.site_ids,
      ).toBe('[]')
    }, 30000)
  })
}
