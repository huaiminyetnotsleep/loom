import { afterEach, describe, expect, it } from 'vitest'
import { addDays, todayUtc, type DomainListDto } from '@loom/contracts/domains'
import { createApp } from '../../src/app.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const today = todayUtc()
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

const setupApp = async (createFixture: () => Promise<Fixture>) => {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = createApp({ db: fixture.db, secureCookies: false, setupToken: SETUP_TOKEN })
  const setupResponse = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: 'test-password-123',
  })
  expect(setupResponse.status).toBe(201)
  const cookie = setupResponse.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error('setup did not return a session cookie')
  return { fixture, app, cookie }
}

/** 新建域名并断言成功；测试数据都通过真实接口写入。 */
const createDomain = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  name: string,
  expiresOn: string,
  notes?: string,
) => {
  const created = await post(app, '/api/domains', { name, expires_on: expiresOn, notes }, cookie)
  expect(created.status).toBe(201)
  return (await created.json()) as { id: number; name: string }
}

/** 请求域名列表并断言 200；查询参数统一交给 URLSearchParams 编码。 */
const listDomains = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  params: Record<string, string | number> = {},
) => {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  const queryString = query.toString()
  const response = await send(
    app,
    `/api/domains${queryString ? `?${queryString}` : ''}`,
    {},
    cookie,
  )
  expect(response.status).toBe(200)
  return (await response.json()) as DomainListDto
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(name, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      await fixture?.close()
      fixture = undefined
    })

    it('reports database health and returns JSON for unknown API routes', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({ db: fixture.db, secureCookies: false })

      const health = await app.request('/api/health')
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({ status: 'ok', database: 'ok' })

      const missing = await app.request('/api/not-found')
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({ error: 'not_found' })
    })

    it('creates, reads, updates and deletes domains through the API', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await post(
        app,
        '/api/domains',
        { name: '  EXAMPLE.COM  ', expires_on: '2030-01-01' },
        cookie,
      )
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as { id: number; name: string; status: string }
      expect(createdBody).toEqual({
        id: 1,
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
        status: 'active',
      })

      const unauthorized = await post(app, '/api/domains', {
        name: 'no-auth.example',
        expires_on: '2030-01-01',
      })
      expect(unauthorized.status).toBe(401)

      const duplicate = await post(
        app,
        '/api/domains',
        { name: 'example.com', expires_on: '2030-01-01' },
        cookie,
      )
      expect(duplicate.status).toBe(409)

      const invalid = await post(
        app,
        '/api/domains',
        { name: 'not a domain', expires_on: '2030-01-01' },
        cookie,
      )
      expect(invalid.status).toBe(400)

      const listed = await send(app, '/api/domains', {}, cookie)
      expect(listed.status).toBe(200)
      expect(((await listed.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      const fetched = await send(app, '/api/domains/1', {}, cookie)
      expect(fetched.status).toBe(200)
      expect(await fetched.json()).toEqual(createdBody)
      expect((await send(app, '/api/domains/99', {}, cookie)).status).toBe(404)
      expect((await send(app, '/api/domains/abc', {}, cookie)).status).toBe(400)

      const patched = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { expires_on: '2031-06-15' } },
        cookie,
      )
      expect(patched.status).toBe(200)
      expect(((await patched.json()) as { expires_on: string }).expires_on).toBe('2031-06-15')

      const renamed = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { name: 'renamed.example' } },
        cookie,
      )
      expect(renamed.status).toBe(200)
      expect(((await renamed.json()) as { name: string }).name).toBe('renamed.example')

      const deleted = await send(app, '/api/domains/1', { method: 'DELETE' }, cookie)
      expect(deleted.status).toBe(204)
      expect((await send(app, '/api/domains/1', {}, cookie)).status).toBe(404)
      expect((await send(app, '/api/domains/1', { method: 'DELETE' }, cookie)).status).toBe(404)
    })

    it('clears notes only on explicit null and keeps them when the field is absent', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(app, '/api/domains', { name: 'notes.example', expires_on: '2030-01-01' }, cookie)

      // a. 显式设置备注
      const setNotes = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { notes: '备注A' } },
        cookie,
      )
      expect(setNotes.status).toBe(200)
      expect(((await setNotes.json()) as { notes: string | null }).notes).toBe('备注A')

      // b. 显式 null 清空备注（此前 ?? 会把 null 当成未提供而沿用旧值）
      const clearNotes = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { notes: null } },
        cookie,
      )
      expect(clearNotes.status).toBe(200)
      expect(((await clearNotes.json()) as { notes: string | null }).notes).toBeNull()

      // c. 不带 notes 的请求沿用旧值
      const setAgain = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { notes: '备注B' } },
        cookie,
      )
      expect(setAgain.status).toBe(200)
      expect(((await setAgain.json()) as { notes: string | null }).notes).toBe('备注B')

      const patchOtherField = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { expires_on: '2031-02-02' } },
        cookie,
      )
      expect(patchOtherField.status).toBe(200)
      expect(((await patchOtherField.json()) as { notes: string | null }).notes).toBe('备注B')

      // d. 读回确认与上面一致
      const fetched = await send(app, '/api/domains/1', {}, cookie)
      expect(fetched.status).toBe(200)
      expect(await fetched.json()).toEqual({
        id: 1,
        name: 'notes.example',
        expires_on: '2031-02-02',
        notes: '备注B',
        status: 'active',
      })
    })

    it('derives domain status from the expiry date', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(
        app,
        '/api/domains',
        { name: 'expired.example', expires_on: addDays(today, -1) },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'soon.example', expires_on: addDays(today, 30) },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'active.example', expires_on: addDays(today, 31) },
        cookie,
      )

      const listed = await send(app, '/api/domains', {}, cookie)
      const statuses = Object.fromEntries(
        ((await listed.json()) as { domains: { name: string; status: string }[] }).domains.map(
          (domain) => [domain.name, domain.status],
        ),
      )
      expect(statuses).toEqual({
        'expired.example': 'expired',
        'soon.example': 'expiring_soon',
        'active.example': 'active',
      })
    })

    it('returns the default pagination shape', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const expiresOn = addDays(today, 60)
      await createDomain(app, cookie, 'default.example', expiresOn)

      const response = await send(app, '/api/domains', {}, cookie)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        domains: [
          { id: 1, name: 'default.example', expires_on: expiresOn, notes: null, status: 'active' },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      })
    })

    it('filters by status using the UTC boundaries shared with status derivation', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createDomain(app, cookie, 'expired.example', addDays(today, -1))
      await createDomain(app, cookie, 'today.example', today)
      await createDomain(app, cookie, 'boundary.example', addDays(today, 30))
      await createDomain(app, cookie, 'later.example', addDays(today, 31))

      const namesFor = async (status: string) =>
        (await listDomains(app, cookie, { status })).domains.map((domain) => domain.name)

      expect(await namesFor('expired')).toEqual(['expired.example'])
      expect(await namesFor('expiring_soon')).toEqual(['today.example', 'boundary.example'])
      expect(await namesFor('active')).toEqual(['later.example'])

      const soon = await listDomains(app, cookie, { status: 'expiring_soon' })
      expect(soon.total).toBe(2)
      expect(soon.domains.map((domain) => domain.status)).toEqual([
        'expiring_soon',
        'expiring_soon',
      ])
    })

    it('searches name and notes with ASCII case folding and LIKE escaping', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createDomain(app, cookie, 'alpha.example', addDays(today, 60), 'Team Alpha')
      await createDomain(app, cookie, 'needle.example', addDays(today, 60), 'only in notes')
      await createDomain(app, cookie, 'percent.example', addDays(today, 60), '100% uptime')
      await createDomain(app, cookie, 'percent-control.example', addDays(today, 60), '100x uptime')
      await createDomain(app, cookie, 'under.example', addDays(today, 60), 'foo_bar')
      await createDomain(app, cookie, 'wildcard-control.example', addDays(today, 60), 'fooXbar')
      await createDomain(app, cookie, 'path.example', addDays(today, 60), 'path\\to')
      await createDomain(app, cookie, 'path-control.example', addDays(today, 60), 'pathto')

      const namesFor = async (q: string) =>
        (await listDomains(app, cookie, { q })).domains.map((domain) => domain.name)

      // 域名和备注都参与匹配，ASCII 大小写不敏感。
      expect(await namesFor('ALPHA')).toEqual(['alpha.example'])
      expect(await namesFor('only')).toEqual(['needle.example'])

      // %、_ 与 \ 都按字面量匹配，不会当作 LIKE 通配符或转义符。
      expect(await namesFor('100%')).toEqual(['percent.example'])
      expect(await namesFor('foo_bar')).toEqual(['under.example'])
      expect(await namesFor('path\\to')).toEqual(['path.example'])

      // 全空白关键词视为未提供。
      const whitespace = await listDomains(app, cookie, { q: '   ' })
      expect(whitespace.total).toBe(8)
      expect(whitespace.domains).toHaveLength(8)
    })

    it('sorts by whitelisted fields with id as the stable tiebreaker', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createDomain(app, cookie, 'b.example', addDays(today, 50))
      await createDomain(app, cookie, 'a.example', addDays(today, 10))
      await createDomain(app, cookie, 'c.example', addDays(today, 10))

      const names = async (params: Record<string, string>) =>
        (await listDomains(app, cookie, params)).domains.map((domain) => domain.name)

      expect(await names({ sort: 'name' })).toEqual(['a.example', 'b.example', 'c.example'])
      expect(await names({ sort: 'name', order: 'desc' })).toEqual([
        'c.example',
        'b.example',
        'a.example',
      ])
      // 到期日相同时按 id 升序，分页次序稳定。
      expect(await names({ sort: 'expires_on' })).toEqual(['a.example', 'c.example', 'b.example'])
      expect(await names({ sort: 'expires_on', order: 'desc' })).toEqual([
        'b.example',
        'a.example',
        'c.example',
      ])
      expect(await names({ sort: 'id', order: 'desc' })).toEqual([
        'c.example',
        'a.example',
        'b.example',
      ])
      // 默认按 id 升序。
      expect(await names({})).toEqual(['b.example', 'a.example', 'c.example'])
    })

    it('paginates results and keeps the filtered total', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const expiresOn = addDays(today, 60)
      for (const name of ['p1.example', 'p2.example', 'p3.example', 'p4.example', 'p5.example'])
        await createDomain(app, cookie, name, expiresOn)
      await createDomain(app, cookie, 'old1.example', addDays(today, -2))
      await createDomain(app, cookie, 'old2.example', addDays(today, -1))

      const first = await listDomains(app, cookie, { page: 1, pageSize: 2 })
      expect(first).toMatchObject({ total: 7, page: 1, pageSize: 2 })
      expect(first.domains.map((domain) => domain.name)).toEqual(['p1.example', 'p2.example'])

      const third = await listDomains(app, cookie, { page: 3, pageSize: 2 })
      expect(third).toMatchObject({ total: 7, page: 3, pageSize: 2 })
      expect(third.domains.map((domain) => domain.name)).toEqual(['p5.example', 'old1.example'])

      const last = await listDomains(app, cookie, { page: 4, pageSize: 2 })
      expect(last.domains.map((domain) => domain.name)).toEqual(['old2.example'])

      // 超出最后一页返回空数组，total 保持不变。
      const beyond = await listDomains(app, cookie, { page: 5, pageSize: 2 })
      expect(beyond).toMatchObject({ total: 7, page: 5, pageSize: 2 })
      expect(beyond.domains).toEqual([])

      // total 与列表使用同一套筛选条件。
      const expiredSecond = await listDomains(app, cookie, {
        status: 'expired',
        page: 2,
        pageSize: 1,
      })
      expect(expiredSecond).toMatchObject({ total: 2, page: 2, pageSize: 1 })
      expect(expiredSecond.domains.map((domain) => domain.name)).toEqual(['old2.example'])

      const expiredBeyond = await listDomains(app, cookie, {
        status: 'expired',
        page: 3,
        pageSize: 1,
      })
      expect(expiredBeyond).toMatchObject({ total: 2, page: 3, pageSize: 1 })
      expect(expiredBeyond.domains).toEqual([])
    })

    it('rejects invalid list query parameters with 400 and details', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const cases: [Record<string, string>, string][] = [
        [{ status: 'unknown' }, 'status'],
        [{ sort: 'notes' }, 'sort'],
        [{ order: 'up' }, 'order'],
        [{ page: '0' }, 'page'],
        [{ page: '1.5' }, 'page'],
        [{ page: 'abc' }, 'page'],
        [{ pageSize: '0' }, 'pageSize'],
        [{ pageSize: '101' }, 'pageSize'],
        [{ q: 'x'.repeat(101) }, 'q'],
      ]

      for (const [params, field] of cases) {
        const query = new URLSearchParams(params)
        const response = await send(app, `/api/domains?${query.toString()}`, {}, cookie)
        expect(response.status).toBe(400)
        const body = (await response.json()) as {
          error: string
          details: { path: string; message: string }[]
        }
        expect(body.error).toBe('invalid_input')
        expect(body.details.length).toBeGreaterThan(0)
        expect(body.details[0]?.path).toBe(field)
      }
    })
  })
}
