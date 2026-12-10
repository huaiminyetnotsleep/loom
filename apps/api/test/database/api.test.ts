import { afterEach, describe, expect, it } from 'vitest'
import { addDays, todayUtc } from '@loom/contracts/domains'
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
  })
}
