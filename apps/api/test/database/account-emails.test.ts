import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountEmailsDto, AccountListDto } from '@loom/contracts/accounts'
import type { SiteRecord } from '@loom/contracts/sites'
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
const accountsBase = '/api/accounts'
const emailsPath = `${accountsBase}/emails`

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`account emails / ${name}`, () => {
    let fixture: Fixture
    let app: ReturnType<typeof createApp>
    let cookie: string

    beforeEach(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      app = createApp({ db: fixture.db, secureCookies: false, setupToken })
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

    /** 新建账号并断言成功。 */
    const createAccount = async (body: Record<string, unknown>) => {
      const response = await post(app, accountsBase, body, cookie)
      expect(response.status, JSON.stringify(body)).toBe(201)
      return response.json() as Promise<{ id: number; identifier: string }>
    }
    /** 新建站点并断言成功。 */
    const createSite = async (name: string): Promise<SiteRecord> => {
      const response = await post(
        app,
        '/api/sites',
        { name, url: `https://${name}.example` },
        cookie,
      )
      expect(response.status).toBe(201)
      return (await response.json()) as SiteRecord
    }
    /** 查询邮箱候选并断言成功。 */
    const listEmails = async () => {
      const response = await send(app, emailsPath, {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as AccountEmailsDto
    }
    /** 按查询串筛选账号列表并断言成功；返回 identifier 到记录的映射。 */
    const listAccountIdentifiers = async (query: string) => {
      const response = await send(app, `${accountsBase}${query}`, {}, cookie)
      expect(response.status, query).toBe(200)
      const body = (await response.json()) as AccountListDto
      return { body, identifiers: body.accounts.map((account) => account.identifier) }
    }

    it('guards the account emails endpoint', async () => {
      const unauthenticated = await send(app, emailsPath)
      expect(unauthenticated.status).toBe(401)
      expect(await unauthenticated.json()).toEqual({ error: 'unauthorized' })
    })

    it('returns an empty list when no account has an email', async () => {
      await createAccount({ identifier: 'A1' })
      await createAccount({ identifier: 'A2', email: null })
      expect(await listEmails()).toEqual({ emails: [] })
    })

    it('groups case variants into one entry with the smallest original spelling and counts', async () => {
      await createAccount({ identifier: 'A1', email: 'User@X.com' })
      await createAccount({ identifier: 'A2', email: 'user@x.com' })
      await createAccount({ identifier: 'A3', email: 'Alice@Example.com' })
      await createAccount({ identifier: 'A4', email: 'alice@example.com' })
      await createAccount({ identifier: 'A5', email: 'alice@example.com' })

      // 大小写不同的同一邮箱算一个；显示写法取字典序最小的原始值（大写在前）。
      expect(await listEmails()).toEqual({
        emails: [
          { email: 'Alice@Example.com', count: 3 },
          { email: 'User@X.com', count: 2 },
        ],
      })
    })

    it('orders emails ascending case-insensitively', async () => {
      // 创建顺序故意打乱，验证排序与创建顺序无关。
      await createAccount({ identifier: 'A1', email: 'zed@inbox.io' })
      await createAccount({ identifier: 'A2', email: 'Bob@Test.org' })
      await createAccount({ identifier: 'A3', email: 'alpha@example.com' })
      await createAccount({ identifier: 'A4', email: 'ALPHA@example.com' })

      expect(await listEmails()).toEqual({
        emails: [
          { email: 'ALPHA@example.com', count: 2 },
          { email: 'Bob@Test.org', count: 1 },
          { email: 'zed@inbox.io', count: 1 },
        ],
      })
    })

    it('follows edits and deletes in the counts', async () => {
      const first = await createAccount({ identifier: 'A1', email: 'kept@x.com' })
      await createAccount({ identifier: 'A2', email: 'kept@x.com' })
      expect(await listEmails()).toEqual({ emails: [{ email: 'kept@x.com', count: 2 }] })

      const removed = await send(app, `${accountsBase}/${first.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      expect(await listEmails()).toEqual({ emails: [{ email: 'kept@x.com', count: 1 }] })

      // 改掉最后一个账号的邮箱后该邮箱从候选里消失。
      const patched = await send(
        app,
        `${accountsBase}/2`,
        { method: 'PATCH', body: { email: 'moved@x.com' } },
        cookie,
      )
      expect(patched.status).toBe(200)
      expect(await listEmails()).toEqual({ emails: [{ email: 'moved@x.com', count: 1 }] })
    })

    it('filters accounts by email exactly and case-insensitively', async () => {
      await createAccount({ identifier: 'A1', email: 'Me@Example.com' })
      await createAccount({ identifier: 'A2', email: 'me@example.com' })
      await createAccount({ identifier: 'A3' })
      await createAccount({ identifier: 'A4', email: 'other@x.com' })

      // 精确匹配（整串相等）且不区分大小写；大小写不同的同一邮箱都命中。
      expect((await listAccountIdentifiers('?email=me@example.com')).identifiers.sort()).toEqual([
        'A1',
        'A2',
      ])
      expect((await listAccountIdentifiers('?email=ME@EXAMPLE.COM')).identifiers.sort()).toEqual([
        'A1',
        'A2',
      ])
      // 部分匹配不算命中（与 q 的模糊搜索不同）。
      expect((await listAccountIdentifiers('?email=example.com')).identifiers).toEqual([])
      // 没有邮箱的账号在任何邮箱筛选下都不出现；完全匹配不上的筛选得到空列表。
      expect((await listAccountIdentifiers('?email=Me@Example.com')).identifiers.sort()).toEqual([
        'A1',
        'A2',
      ])
      expect(await listAccountIdentifiers('?email=none@x.com')).toMatchObject({
        body: { accounts: [], total: 0, page: 1, pageSize: 20 },
      })
    })

    it('treats an absent, empty or blank email parameter as no filter', async () => {
      await createAccount({ identifier: 'A1', email: 'a@x.com' })
      await createAccount({ identifier: 'A2' })

      expect((await listAccountIdentifiers('')).identifiers.sort()).toEqual(['A1', 'A2'])
      expect((await listAccountIdentifiers('?email=')).identifiers.sort()).toEqual(['A1', 'A2'])
      expect((await listAccountIdentifiers('?email=%20%20')).identifiers.sort()).toEqual([
        'A1',
        'A2',
      ])
    })

    it('combines the email filter with q, tag, site and active', async () => {
      const site = await createSite('alpha')
      await createAccount({
        identifier: 'A1',
        email: 'a@x.com',
        tags: ['work'],
        site_ids: [site.id],
      })
      await createAccount({ identifier: 'A2', email: 'A@X.com', is_active: false })
      await createAccount({ identifier: 'A3', email: 'a@x.com', notes: 'needle' })

      expect((await listAccountIdentifiers('?email=a@x.com&q=needle')).identifiers).toEqual(['A3'])
      expect((await listAccountIdentifiers('?email=a@x.com&tag=work')).identifiers).toEqual(['A1'])
      expect((await listAccountIdentifiers(`?email=a@x.com&site=${site.id}`)).identifiers).toEqual([
        'A1',
      ])
      expect((await listAccountIdentifiers('?email=a@x.com&active=false')).identifiers).toEqual([
        'A2',
      ])
      // 组合后没有命中：空列表。
      expect(await listAccountIdentifiers('?email=a@x.com&tag=home')).toMatchObject({
        body: { accounts: [], total: 0 },
      })
    })

    it('rejects an over-long email filter with 400', async () => {
      const response = await send(app, `${accountsBase}?email=${'a'.repeat(255)}`, {}, cookie)
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
    })
  })
}
