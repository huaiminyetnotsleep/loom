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

    // 本地 D1 的每个请求有约 20ms 的固定开销，机器负载高时整体成倍变慢；
    // 给历史上贴近 5 秒默认限时的用例留出余量，SQLite 仍走默认限时。
    const slowTestTimeout = createFixture === d1Fixture ? 15_000 : undefined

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
        tags: [],
        registered_on: null,
        registrar_site_id: null,
        registrar_account_id: null,
        dns_site_id: null,
        dns_account_id: null,
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
        registrar_site: null,
        registrar_account: null,
        dns_site: null,
        dns_account: null,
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
        tags: [],
        registered_on: null,
        registrar_site_id: null,
        registrar_account_id: null,
        dns_site_id: null,
        dns_account_id: null,
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
        registrar_site: null,
        registrar_account: null,
        dns_site: null,
        dns_account: null,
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
          {
            id: 1,
            name: 'default.example',
            expires_on: expiresOn,
            notes: null,
            tags: [],
            registered_on: null,
            registrar_site_id: null,
            registrar_account_id: null,
            dns_site_id: null,
            dns_account_id: null,
            is_free: false,
            purchase_amount: null,
            purchase_currency: null,
            renewal_amount: null,
            renewal_currency: null,
            registrar_site: null,
            registrar_account: null,
            dns_site: null,
            dns_account: null,
            status: 'active',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
        today,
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

    it('searches name and notes with ASCII case folding and literal substring matching', async () => {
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

      // 按字面子串匹配：%、_ 与 \ 都按字面量匹配，不会当作通配符或转义符。
      expect(await namesFor('100%')).toEqual(['percent.example'])
      expect(await namesFor('foo_bar')).toEqual(['under.example'])
      expect(await namesFor('path\\to')).toEqual(['path.example'])

      // 全空白关键词视为未提供。
      const whitespace = await listDomains(app, cookie, { q: '   ' })
      expect(whitespace.total).toBe(8)
      expect(whitespace.domains).toHaveLength(8)
    })

    it(
      'searches long terms and wildcard characters as literal substrings',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const a48 = 'a'.repeat(48)
        const a49 = 'a'.repeat(49)
        const a50 = 'a'.repeat(50)
        const c100 = 'c'.repeat(100)
        const percent25 = '%'.repeat(25)
        const activeExpiry = addDays(today, 60)

        await createDomain(app, cookie, `${a48}.example`, activeExpiry)
        await createDomain(app, cookie, `${a49}.example`, activeExpiry)
        await createDomain(app, cookie, `${a50}.example`, addDays(today, -1))
        await createDomain(app, cookie, 'notes100.example', activeExpiry, c100)
        await createDomain(app, cookie, 'percent.example', activeExpiry, percent25)
        await createDomain(app, cookie, 'percent-control.example', activeExpiry, 'x'.repeat(25))
        await createDomain(app, cookie, 'under.example', activeExpiry, 'Foo_Bar')
        await createDomain(app, cookie, 'under-control.example', activeExpiry, 'FooXBar')
        await createDomain(app, cookie, 'path.example', activeExpiry, 'path\\to')
        await createDomain(app, cookie, 'path-control.example', activeExpiry, 'pathto')

        const search = async (params: Record<string, string | number>) => {
          const query = new URLSearchParams()
          for (const [key, value] of Object.entries(params)) query.set(key, String(value))
          const response = await send(app, `/api/domains?${query.toString()}`, {}, cookie)
          const body = await response.text()
          expect(response.status, `params=${JSON.stringify(params)} body=${body}`).toBe(200)
          return JSON.parse(body) as DomainListDto
        }
        const namesFor = async (params: Record<string, string | number>) =>
          (await search(params)).domains.map((domain) => domain.name)

        expect(await namesFor({ q: a48 })).toEqual([
          `${a48}.example`,
          `${a49}.example`,
          `${a50}.example`,
        ])
        expect(await namesFor({ q: a49 })).toEqual([`${a49}.example`, `${a50}.example`])
        expect(await namesFor({ q: a50 })).toEqual([`${a50}.example`])
        expect(await namesFor({ q: c100 })).toEqual(['notes100.example'])
        expect(await namesFor({ q: a48.toUpperCase() })).toEqual([
          `${a48}.example`,
          `${a49}.example`,
          `${a50}.example`,
        ])
        expect(await namesFor({ q: 'missing.example' })).toEqual([])

        expect(await namesFor({ q: percent25 })).toEqual(['percent.example'])
        expect(await namesFor({ q: '_' })).toEqual(['under.example'])
        expect(await namesFor({ q: '\\' })).toEqual(['path.example'])
        expect(await namesFor({ q: 'foo_bar' })).toEqual(['under.example'])
        expect(await namesFor({ q: 'FOO_BAR' })).toEqual(['under.example'])
        expect(await namesFor({ q: 'path\\to' })).toEqual(['path.example'])
        expect(await namesFor({ q: 'PATH\\TO' })).toEqual(['path.example'])

        const paged = await search({ q: a48, pageSize: 2, page: 2 })
        expect(paged.total).toBe(3)
        expect(paged.domains.map((domain) => domain.name)).toEqual([`${a50}.example`])
        const filtered = await search({ q: a48, status: 'active', pageSize: 1, page: 2 })
        expect(filtered.total).toBe(2)
        expect(filtered.domains.map((domain) => domain.name)).toEqual([`${a49}.example`])
        expect(await namesFor({ q: a49, status: 'expired' })).toEqual([`${a50}.example`])

        const tooLong = await send(app, `/api/domains?q=${'a'.repeat(101)}`, {}, cookie)
        expect(tooLong.status).toBe(400)
      },
      slowTestTimeout,
    )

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
        [{ tag: 'x'.repeat(21) }, 'tag'],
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

    it('creates domains with normalized tags and defaults tags to an empty list', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const tagged = await post(
        app,
        '/api/domains',
        {
          name: 'tagged.example',
          expires_on: addDays(today, 60),
          tags: ['  主站 ', 'BETA', 'Beta', '待 出 售'],
        },
        cookie,
      )
      expect(tagged.status).toBe(201)
      // 去首尾空格、英文转小写、去重并保持首次出现顺序；非 ASCII 大小写原样保留。
      expect(((await tagged.json()) as { tags: string[] }).tags).toEqual([
        '主站',
        'beta',
        '待 出 售',
      ])

      // 不带 tags 创建得到空列表。
      const plain = await createDomain(app, cookie, 'plain.example', addDays(today, 60))
      expect(plain).toMatchObject({ name: 'plain.example' })
      const fetched = await send(app, `/api/domains/${plain.id}`, {}, cookie)
      expect(((await fetched.json()) as { tags: string[] }).tags).toEqual([])
    })

    it('rejects invalid tags with 400 and details pointing at tags', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const cases: unknown[] = [
        { name: 'empty.example', expires_on: '2030-01-01', tags: ['   '] },
        { name: 'long.example', expires_on: '2030-01-01', tags: ['x'.repeat(21)] },
        {
          name: 'many.example',
          expires_on: '2030-01-01',
          tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'],
        },
        { name: 'non-array.example', expires_on: '2030-01-01', tags: 'main' },
        { name: 'non-string.example', expires_on: '2030-01-01', tags: [1] },
      ]
      for (const body of cases) {
        const response = await post(app, '/api/domains', body, cookie)
        expect(response.status).toBe(400)
        const result = (await response.json()) as {
          error: string
          details: { path: string; message: string }[]
        }
        expect(result.error).toBe('invalid_input')
        expect(result.details.length).toBeGreaterThan(0)
        expect(result.details[0]?.path).toBe('tags')
      }

      // 重复项规范化去重后不超过 10 个时接受。
      const deduped = await post(
        app,
        '/api/domains',
        {
          name: 'dedup.example',
          expires_on: '2030-01-01',
          tags: ['a', 'A', 'b', 'B', 'c', 'C', 'd', 'D', 'e', 'E', 'f', 'F', 'g', 'G'],
        },
        cookie,
      )
      expect(deduped.status).toBe(201)
      expect(((await deduped.json()) as { tags: string[] }).tags).toEqual([
        'a',
        'b',
        'c',
        'd',
        'e',
        'f',
        'g',
      ])
    })

    it('patches tags: absent keeps, empty clears, a new list replaces', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(
        app,
        '/api/domains',
        { name: 'tags.example', expires_on: addDays(today, 60), tags: ['alpha', 'beta'] },
        cookie,
      )

      // a. 不带 tags：保持不变。
      const keep = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { notes: 'untouched' } },
        cookie,
      )
      expect(keep.status).toBe(200)
      expect(((await keep.json()) as { tags: string[] }).tags).toEqual(['alpha', 'beta'])

      // b. tags: [] 清空。
      const clear = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { tags: [] } },
        cookie,
      )
      expect(clear.status).toBe(200)
      expect(((await clear.json()) as { tags: string[] }).tags).toEqual([])

      // c. 替换成新集合（含规范化）。
      const replace = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { tags: ['Gamma', '  delta  ', 'gamma'] } },
        cookie,
      )
      expect(replace.status).toBe(200)
      expect(((await replace.json()) as { tags: string[] }).tags).toEqual(['gamma', 'delta'])

      // 空请求体仍然拒绝（至少提供一个字段）。
      const empty = await send(app, '/api/domains/1', { method: 'PATCH', body: {} }, cookie)
      expect(empty.status).toBe(400)

      // d. 按 ID 查询与列表都反映最终状态。
      const fetched = await send(app, '/api/domains/1', {}, cookie)
      expect(((await fetched.json()) as { tags: string[] }).tags).toEqual(['gamma', 'delta'])
      const listed = await listDomains(app, cookie, { tag: 'delta' })
      expect(listed.total).toBe(1)
      expect(listed.domains[0]?.tags).toEqual(['gamma', 'delta'])
    })

    it('filters the list by tag and keeps the filtered total', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(
        app,
        '/api/domains',
        { name: 'one.example', expires_on: addDays(today, -1), tags: ['Alpha', 'news'] },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'two.example', expires_on: addDays(today, 60), tags: ['alpha'] },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'three.example', expires_on: addDays(today, 60), tags: ['news'] },
        cookie,
      )
      await createDomain(app, cookie, 'four.example', addDays(today, 60))
      await post(
        app,
        '/api/domains',
        { name: 'five.example', expires_on: addDays(today, 60), tags: ['betamax'] },
        cookie,
      )

      const names = (list: DomainListDto) => list.domains.map((domain) => domain.name)

      // 精确匹配且不区分大小写（规范化后等值比较）；betamax 不算 alpha 的前缀匹配。
      expect(names(await listDomains(app, cookie, { tag: 'ALPHA' }))).toEqual([
        'one.example',
        'two.example',
      ])
      expect(await listDomains(app, cookie, { tag: 'alpha' }).then((list) => list.total)).toBe(2)

      // 与状态筛选组合：total 为筛选后的数量。
      const active = await listDomains(app, cookie, { tag: 'alpha', status: 'active' })
      expect(active.total).toBe(1)
      expect(names(active)).toEqual(['two.example'])

      // 与搜索组合。
      const searched = await listDomains(app, cookie, { tag: 'news', q: 'three' })
      expect(searched.total).toBe(1)
      expect(names(searched)).toEqual(['three.example'])

      // 与排序、分页组合。
      const paged = await listDomains(app, cookie, {
        tag: 'news',
        order: 'desc',
        pageSize: 1,
        page: 2,
      })
      expect(paged).toMatchObject({ total: 2, page: 2, pageSize: 1 })
      expect(names(paged)).toEqual(['one.example'])

      // 不存在的标签：200 与空列表（自由文本不算非法参数）。
      const missing = await listDomains(app, cookie, { tag: 'missing' })
      expect(missing.total).toBe(0)
      expect(missing.domains).toEqual([])

      // 纯空白等同于未提供。
      const whitespace = await listDomains(app, cookie, { tag: '   ' })
      expect(whitespace.total).toBe(5)
    })

    it('lists tag counts through /api/tags and guards the route', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 未登录先于任何业务逻辑。
      const unauthorized = await send(app, '/api/tags')
      expect(unauthorized.status).toBe(401)
      expect(await unauthorized.json()).toEqual({ error: 'unauthorized' })

      await post(
        app,
        '/api/domains',
        { name: 'a.example', expires_on: addDays(today, 60), tags: ['beta', 'alpha'] },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'b.example', expires_on: addDays(today, 60), tags: ['alpha'] },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'c.example', expires_on: addDays(today, 60), tags: [] },
        cookie,
      )
      await createDomain(app, cookie, 'd.example', addDays(today, 60))

      // 按名称排序；没有标签的域名不计入。
      const listed = await send(app, '/api/tags', {}, cookie)
      expect(listed.status).toBe(200)
      expect(await listed.json()).toEqual({
        tags: [
          { name: 'alpha', count: 2 },
          { name: 'beta', count: 1 },
        ],
      })

      // 修改标签后计数随之变化。
      const retagged = await send(
        app,
        '/api/domains/2',
        { method: 'PATCH', body: { tags: ['gamma'] } },
        cookie,
      )
      expect(retagged.status).toBe(200)
      const afterPatch = await send(app, '/api/tags', {}, cookie)
      expect(await afterPatch.json()).toEqual({
        tags: [
          { name: 'alpha', count: 1 },
          { name: 'beta', count: 1 },
          { name: 'gamma', count: 1 },
        ],
      })

      // 删除域名后计数随之变化。
      const removed = await send(app, '/api/domains/1', { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      const afterDelete = await send(app, '/api/tags', {}, cookie)
      expect(await afterDelete.json()).toEqual({ tags: [{ name: 'gamma', count: 1 }] })
    })

    it('stores registered_on with create and patch semantics identical to notes', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 新建带注册日期；响应与按 ID 查询都返回该字段。
      const dated = await post(
        app,
        '/api/domains',
        { name: 'dated.example', expires_on: '2030-01-01', registered_on: '2020-05-01' },
        cookie,
      )
      expect(dated.status).toBe(201)
      expect(((await dated.json()) as { registered_on: string | null }).registered_on).toBe(
        '2020-05-01',
      )

      // 新建不带或显式 null 都保存为 null。
      const plain = await createDomain(app, cookie, 'plain.example', '2030-01-01')
      const plainFetched = await send(app, `/api/domains/${plain.id}`, {}, cookie)
      expect(
        ((await plainFetched.json()) as { registered_on: string | null }).registered_on,
      ).toBeNull()
      const explicitNull = await post(
        app,
        '/api/domains',
        { name: 'null-dated.example', expires_on: '2030-01-01', registered_on: null },
        cookie,
      )
      expect(explicitNull.status).toBe(201)
      expect(
        ((await explicitNull.json()) as { registered_on: string | null }).registered_on,
      ).toBeNull()

      // 格式错误与不存在的日期都返回 400，details[].path 指向 registered_on。
      const invalidCases = ['2020/05/01', '2026-02-30']
      for (const registeredOn of invalidCases) {
        const invalid = await post(
          app,
          '/api/domains',
          { name: 'invalid.example', expires_on: '2030-01-01', registered_on: registeredOn },
          cookie,
        )
        expect(invalid.status).toBe(400)
        const body = (await invalid.json()) as {
          error: string
          details: { path: string; message: string }[]
        }
        expect(body.error).toBe('invalid_input')
        expect(body.details[0]?.path).toBe('registered_on')
      }

      // 编辑：不带保持不变，null 清空，新值生效；按 ID 查询与列表都反映。
      const kept = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { notes: 'keep date' } },
        cookie,
      )
      expect(kept.status).toBe(200)
      expect(((await kept.json()) as { registered_on: string | null }).registered_on).toBe(
        '2020-05-01',
      )

      const cleared = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { registered_on: null } },
        cookie,
      )
      expect(cleared.status).toBe(200)
      expect(((await cleared.json()) as { registered_on: string | null }).registered_on).toBeNull()

      const replaced = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { registered_on: '2021-12-31' } },
        cookie,
      )
      expect(replaced.status).toBe(200)
      expect(((await replaced.json()) as { registered_on: string | null }).registered_on).toBe(
        '2021-12-31',
      )

      const listed = await listDomains(app, cookie, {})
      expect(listed.total).toBe(3)
      expect(listed.domains.find((domain) => domain.name === 'dated.example')?.registered_on).toBe(
        '2021-12-31',
      )
    })
  })
}
