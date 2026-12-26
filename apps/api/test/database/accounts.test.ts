import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { accountListQuerySchema, normalizeAccountTags } from '@loom/contracts/accounts'
import { createApp } from '../../src/app.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const setupToken = '0123456789abcdef0123456789abcdef'
const base = '/api/accounts'
const initial = '2030-01-01T12:00:00.000Z'
const later = '2030-01-01T12:01:00.000Z'
const minimal = {
  id: 1,
  name: null,
  identifier: '001Ab',
  email: null,
  tags: [],
  site_ids: [],
  sites: [],
  password_location: null,
  notes: null,
  is_active: true,
  created_at: initial,
  updated_at: initial,
}

const loneSurrogates = ['a\ud800b', 'a\udfffb']

it('rejects unpaired surrogates in account tags and filters before URL encoding', () => {
  for (const value of loneSurrogates) {
    expect(normalizeAccountTags([value]).error).not.toBeNull()
    expect(accountListQuerySchema.safeParse({ q: value }).success).toBe(false)
    expect(accountListQuerySchema.safeParse({ tag: value }).success).toBe(false)
  }
})

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`accounts / ${name}`, () => {
    let fixture: Fixture
    let app: ReturnType<typeof createApp>
    let cookie: string
    let now: string

    beforeEach(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      now = initial
      app = createApp({
        db: fixture.db,
        secureCookies: false,
        setupToken,
        now: () => new Date(now),
      })
      const response = await post(app, '/api/auth/setup', {
        setupToken,
        password: 'test-password-123',
      })
      expect(response.status).toBe(201)
      cookie = cookieOf(response)
    })
    afterEach(async () => {
      await fixture?.close()
    })

    // 本地 D1 的每个请求有约 20ms 的固定开销，机器负载高时整体成倍变慢；
    // 给历史上贴近 5 秒默认限时的用例留出余量，SQLite 仍走默认限时。
    const slowTestTimeout = createFixture === d1Fixture ? 15_000 : undefined

    const create = async (body: unknown) => {
      const response = await post(app, base, body, cookie)
      expect(response.status).toBe(201)
      return response.json()
    }
    const patch = async (body: unknown) => {
      const response = await send(app, `${base}/1`, { method: 'PATCH', body }, cookie)
      expect(response.status).toBe(200)
      return response.json()
    }
    const get = async (path = base) => {
      const response = await send(app, path, {}, cookie)
      expect(response.status).toBe(200)
      return response.json()
    }

    it('guards all routes and keeps the same-origin check', async () => {
      for (const [method, path] of [
        ['GET', base],
        ['GET', `${base}/tags`],
        ['POST', base],
        ['PATCH', `${base}/1`],
        ['DELETE', `${base}/1`],
      ]) {
        const response = await send(app, path, { method })
        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({ error: 'unauthorized' })
      }
      expect(
        (await post(app, base, { identifier: 'x' }, cookie, { origin: 'https://other.example' }))
          .status,
      ).toBe(403)
    })

    it('creates minimal and duplicate records without inferring email or changing login', async () => {
      expect(await get()).toEqual({ accounts: [], total: 0, page: 1, pageSize: 20 })
      expect(await create({ identifier: '  001Ab  ' })).toEqual(minimal)
      expect(await get()).toEqual({ accounts: [minimal], total: 1, page: 1, pageSize: 20 })
      expect(await create({ identifier: '001Ab' })).toEqual({ ...minimal, id: 2 })
      expect(await create({ identifier: 'User@Example.com' })).toMatchObject({
        identifier: 'User@Example.com',
        email: null,
      })
      const repeated = { name: '重复', identifier: '001Ab', email: 'User@Example.com' }
      for (const id of [4, 5]) expect(await create(repeated)).toMatchObject({ ...repeated, id })
      expect(await fixture.db.all('SELECT id FROM app_user')).toEqual([{ id: 1 }])
      expect((await send(app, `${base}/1`, { method: 'DELETE' }, cookie)).status).toBe(204)
      expect(await get()).toMatchObject({ total: 4 })
      for (const method of ['PATCH', 'DELETE']) {
        const response = await send(
          app,
          `${base}/1`,
          { method, body: { is_active: false } },
          cookie,
        )
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'not_found' })
      }
      expect((await send(app, `${base}/2`, {}, cookie)).status).toBe(404)
    })

    it.each([1, 2])('keeps deleted highest id %i unavailable to stale requests', async (id) => {
      if (id === 2) await create({ identifier: 'keep' })
      expect(await create({ identifier: 'old' })).toMatchObject({ id })
      const path = `${base}/${id}`
      expect((await send(app, path, { method: 'DELETE' }, cookie)).status).toBe(204)
      const replacement = await create({ identifier: 'new' })
      expect(replacement.id).toBeGreaterThan(id)
      now = later
      const patch = await send(app, path, { method: 'PATCH', body: { is_active: false } }, cookie)
      expect(patch.status).toBe(404)
      expect((await send(app, path, { method: 'DELETE' }, cookie)).status).toBe(404)
      expect(await get()).toMatchObject({
        total: id,
        accounts: expect.arrayContaining([replacement]),
      })
    })

    it('preserves omitted fields on toggles, updates timestamps and clears optional text and tags', async () => {
      const full = {
        ...minimal,
        name: '测试',
        email: 'Me+Tag@Example.com',
        password_location: '私人库 / 示例',
        notes: '  text\n ',
        tags: ['work', '中文', 'Ä', 'ä'],
      }
      expect(
        await create({
          name: ' 测试 ',
          identifier: '001Ab',
          email: ' Me+Tag@Example.com ',
          password_location: ' 私人库 / 示例 ',
          notes: full.notes,
          tags: [' Work ', '中文', 'WORK', 'Ä', 'ä'],
        }),
      ).toEqual(full)
      now = later
      const disabled = { ...full, is_active: false, updated_at: later }
      expect(await patch({ is_active: false })).toEqual(disabled)
      expect(await get()).toMatchObject({ accounts: [disabled] })
      expect(
        await patch({
          identifier: ' 009X ',
          name: null,
          email: ' ',
          password_location: '',
          notes: null,
          tags: [],
        }),
      ).toEqual({ ...minimal, identifier: '009X', is_active: false, updated_at: later })
      expect(
        await patch({
          name: ' ',
          email: null,
          password_location: null,
          notes: '',
          is_active: true,
        }),
      ).toEqual({ ...minimal, identifier: '009X', updated_at: later })
      expect(await get(`${base}/tags`)).toEqual({ tags: [] })
    })

    it('combines exact tag and active filters with literal substring search and stable creation-time pagination', async () => {
      // 主键与创建时间刻意反序，前两条同一时间按 ID 倒序。
      now = later
      const a = await create({
        identifier: 'A',
        name: 'NameXYZ',
        tags: ['Main', 'Rare'],
        password_location: 'hidden',
      })
      const b = await create({
        identifier: 'Bxyz',
        email: 'Only@Example.com',
        tags: ['main'],
        is_active: false,
      })
      now = initial
      const c = await create({ identifier: 'C', notes: 'FooXYZ%_\\', tags: ['mainland'] })
      expect(await get()).toEqual({ accounts: [b, a, c], total: 3, page: 1, pageSize: 20 })
      expect(await get(`${base}?pageSize=1&page=2`)).toEqual({
        accounts: [a],
        total: 3,
        page: 2,
        pageSize: 1,
      })
      expect(await get(`${base}?tag=MAIN&page=3&pageSize=1`)).toEqual({
        accounts: [],
        total: 2,
        page: 3,
        pageSize: 1,
      })
      expect(await get(`${base}?q=+xYz+&tag=+MAIN+&active=true`)).toMatchObject({
        accounts: [a],
        total: 1,
      })
      expect(await get(`${base}?q=XYZ&tag=main&active=false`)).toMatchObject({
        accounts: [b],
        total: 1,
      })
      expect(await get(`${base}?q=only%40ex`)).toMatchObject({ accounts: [b] })
      expect(await get(`${base}?q=FOO`)).toMatchObject({ accounts: [c] })
      for (const q of ['%', '_', '\\'])
        expect(await get(`${base}?q=${encodeURIComponent(q)}`)).toMatchObject({ accounts: [c] })
      for (const q of ['hidden', 'rare'])
        expect(await get(`${base}?q=${q}`)).toMatchObject({ total: 0 })
      expect(await get(`${base}?tag=+&q=+`)).toMatchObject({ total: 3 })

      expect(
        (
          await post(
            app,
            '/api/domains',
            { name: 'example.com', expires_on: '2031-01-01', tags: ['main', 'domain'] },
            cookie,
          )
        ).status,
      ).toBe(201)
      expect(await get(`${base}/tags?pageSize=1&active=false`)).toEqual({
        tags: [
          { name: 'main', count: 2 },
          { name: 'mainland', count: 1 },
          { name: 'rare', count: 1 },
        ],
      })
      expect(await get('/api/tags')).toEqual({
        tags: [
          { name: 'domain', count: 1 },
          { name: 'main', count: 1 },
        ],
      })
    })

    it('preserves Unicode text, searchable tags and non-email logins on writes', async () => {
      const fields = {
        name: '用户🌙',
        identifier: 'a@b-.com',
        email: 'A+Work@sub.example-site.com',
        password_location: '🔒个人库',
        notes: '备注📝',
        tags: ['中文🚀'],
      }
      expect(await create(fields)).toMatchObject(fields)
      const identifier = '登录🌟'
      const updated = await patch({ identifier })
      expect(updated).toMatchObject({ ...fields, identifier })
      expect(await get(`${base}/tags`)).toEqual({ tags: [{ name: fields.tags[0], count: 1 }] })
      const query = new URLSearchParams({ q: identifier, tag: fields.tags[0] })
      expect(await get(`${base}?${query}`)).toMatchObject({ accounts: [updated], total: 1 })
    })

    it(
      'searches long terms and wildcard characters as literal substrings',
      async () => {
        const a48 = 'a'.repeat(48)
        const a49 = 'a'.repeat(49)
        const a50 = 'a'.repeat(50)
        const c100 = 'c'.repeat(100)
        const percent25 = '%'.repeat(25)

        await create({ identifier: 'acc1', notes: a48, tags: ['main'] })
        await create({ identifier: 'acc2', notes: a49, tags: ['main'] })
        await create({ identifier: 'acc3', notes: a50, tags: ['other'], is_active: false })
        await create({ identifier: 'acc4', notes: c100 })
        await create({ identifier: 'acc5', notes: percent25 })
        await create({ identifier: 'acc6', notes: 'x'.repeat(25) })
        await create({ identifier: 'acc7', notes: 'Foo_Bar' })
        await create({ identifier: 'acc8', notes: 'FooXBar' })
        await create({ identifier: 'acc9', notes: 'path\\to' })
        await create({ identifier: 'acc10', notes: 'pathto' })

        const search = async (params: Record<string, string | number>) => {
          const query = new URLSearchParams()
          for (const [key, value] of Object.entries(params)) query.set(key, String(value))
          const response = await send(app, `${base}?${query.toString()}`, {}, cookie)
          const body = await response.text()
          expect(response.status, `params=${JSON.stringify(params)} body=${body}`).toBe(200)
          return JSON.parse(body) as { accounts: { identifier: string }[]; total: number }
        }
        const namesFor = async (params: Record<string, string | number>) =>
          (await search(params)).accounts.map((account) => account.identifier)

        expect(await namesFor({ q: a48 })).toEqual(['acc3', 'acc2', 'acc1'])
        expect(await namesFor({ q: a49 })).toEqual(['acc3', 'acc2'])
        expect(await namesFor({ q: a50 })).toEqual(['acc3'])
        expect(await namesFor({ q: c100 })).toEqual(['acc4'])
        expect(await namesFor({ q: a48.toUpperCase() })).toEqual(['acc3', 'acc2', 'acc1'])
        expect(await namesFor({ q: 'missing' })).toEqual([])

        expect(await namesFor({ q: percent25 })).toEqual(['acc5'])
        expect(await namesFor({ q: '_' })).toEqual(['acc7'])
        expect(await namesFor({ q: '\\' })).toEqual(['acc9'])
        expect(await namesFor({ q: 'foo_bar' })).toEqual(['acc7'])
        expect(await namesFor({ q: 'FOO_BAR' })).toEqual(['acc7'])
        expect(await namesFor({ q: 'path\\to' })).toEqual(['acc9'])
        expect(await namesFor({ q: 'PATH\\TO' })).toEqual(['acc9'])

        const paged = await search({ q: a48, pageSize: 2, page: 2 })
        expect(paged.total).toBe(3)
        expect(paged.accounts.map((account) => account.identifier)).toEqual(['acc1'])
        const filtered = await search({
          q: a48,
          tag: 'main',
          active: 'true',
          pageSize: 1,
          page: 2,
        })
        expect(filtered.total).toBe(2)
        expect(filtered.accounts.map((account) => account.identifier)).toEqual(['acc1'])
        expect(await namesFor({ q: a50, tag: 'other', active: 'false' })).toEqual(['acc3'])

        const tooLong = await send(app, `${base}?q=${'a'.repeat(101)}`, {}, cookie)
        expect(tooLong.status).toBe(400)
      },
      slowTestTimeout,
    )

    it('accepts exact length limits and rejects invalid writes without changing the row', async () => {
      const tags = Array.from({ length: 10 }, (_, i) => String(i).repeat(20))
      const values = {
        identifier: '0'.repeat(254),
        name: 'x'.repeat(100),
        email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.io`,
        password_location: 'p'.repeat(200),
        notes: 'n'.repeat(500),
        tags,
      }
      expect(values.email.length).toBe(254)
      const created = await create({ ...values, tags: [...tags, tags[0]] })
      expect(created).toMatchObject(values)
      now = later
      for (const invalid of [
        ...loneSurrogates.flatMap((value) => [
          { identifier: value },
          { name: value },
          { notes: value },
          { password_location: value },
          { email: `${value}@example.com` },
          { tags: ['valid', value] },
        ]),
        { identifier: '' },
        { identifier: ' ' },
        { identifier: null },
        { identifier: 42 },
        { identifier: 'ab\0cd' },
        { name: 'ab\0cd' },
        { notes: 'ab\0cd' },
        { tags: ['ab\0cd'] },
        { identifier: values.identifier + 'x' },
        { email: 'bad' },
        { email: 'bad@' },
        { email: 'a@b-.com' },
        { email: 'a@sub.-b.com' },
        { email: `a@sub.${'b'.repeat(64)}.com` },
        { email: `a@b.${'c'.repeat(64)}` },
        { email: `${'a'.repeat(65)}@example.com` },
        { email: values.email + 'x' },
        { email: 42 },
        { name: values.name + 'x' },
        { name: false },
        { notes: values.notes + 'x' },
        { password_location: values.password_location + 'x' },
        { password_location: [] },
        { tags: null },
        { tags: 'tag' },
        { tags: [' '] },
        { tags: [42] },
        { tags: ['x'.repeat(21)] },
        { tags: [...tags, 'extra'] },
        { is_active: 'false' },
        { is_active: 1 },
        { is_active: null },
        { password: 'not-accepted' },
        { created_at: later },
      ]) {
        const responses = [
          await post(app, base, { identifier: 'new', ...invalid }, cookie),
          await send(app, `${base}/1`, { method: 'PATCH', body: invalid }, cookie),
        ]
        for (const response of responses) {
          expect(response.status, JSON.stringify(invalid)).toBe(400)
          expect(await response.json()).toMatchObject({
            error: 'invalid_input',
            details: expect.any(Array),
          })
        }
      }
      for (const body of [{}, null, [], { unknown: true }]) {
        expect((await post(app, base, body, cookie)).status).toBe(400)
        expect((await send(app, `${base}/1`, { method: 'PATCH', body }, cookie)).status).toBe(400)
      }
      expect(
        (await app.request(base, { method: 'POST', headers: { cookie }, body: '{' })).status,
      ).toBe(400)
      expect(await get()).toMatchObject({ accounts: [created], total: 1 })
    })

    it('rejects invalid ids and query parameters', async () => {
      for (const id of ['0', '-1', '1.5', 'abc', '1e1', '9007199254740992']) {
        for (const method of ['PATCH', 'DELETE']) {
          const response = await send(
            app,
            `${base}/${id}`,
            { method, body: { is_active: false } },
            cookie,
          )
          expect(response.status).toBe(400)
          expect(await response.json()).toEqual({ error: 'invalid_id' })
        }
      }
      for (const query of [
        'active=1',
        'active=False',
        'tag=a%00b',
        'q=a%00b',
        'page=0',
        'page=1.2',
        'page=9007199254740991',
        'pageSize=0',
        'pageSize=101',
        `q=${'x'.repeat(101)}`,
        `tag=${'x'.repeat(21)}`,
      ]) {
        const response = await send(app, `${base}?${query}`, {}, cookie)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }
    })
  })
}
