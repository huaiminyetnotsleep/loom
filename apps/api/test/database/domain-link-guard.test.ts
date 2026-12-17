import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountDto, AccountRecord } from '@loom/contracts/accounts'
import type { DomainDto } from '@loom/contracts/domains'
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
const domainsBase = '/api/domains'

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`domain link guard / ${name}`, () => {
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

    /** 新建站点并断言成功。 */
    const createSite = async (body: { name: string; url: string }): Promise<{ id: number }> => {
      const response = await post(app, '/api/sites', body, cookie)
      expect(response.status).toBe(201)
      return (await response.json()) as { id: number }
    }
    /** 新建账号并断言成功。 */
    const createAccount = async (body: Record<string, unknown>): Promise<AccountRecord> => {
      const response = await post(app, accountsBase, body, cookie)
      expect(response.status).toBe(201)
      return (await response.json()) as AccountRecord
    }
    /** 修改账号并断言成功。 */
    const patchAccount = async (id: number, body: Record<string, unknown>): Promise<AccountDto> => {
      const response = await send(app, `${accountsBase}/${id}`, { method: 'PATCH', body }, cookie)
      expect(response.status, JSON.stringify(body)).toBe(200)
      return (await response.json()) as AccountDto
    }
    /** 新建域名并断言成功。 */
    const createDomain = async (body: Record<string, unknown>): Promise<DomainDto> => {
      const response = await post(app, domainsBase, body, cookie)
      expect(response.status, JSON.stringify(body)).toBe(201)
      return (await response.json()) as DomainDto
    }
    /** 修改域名并断言成功。 */
    const patchDomain = async (id: number, body: Record<string, unknown>): Promise<DomainDto> => {
      const response = await send(app, `${domainsBase}/${id}`, { method: 'PATCH', body }, cookie)
      expect(response.status, JSON.stringify(body)).toBe(200)
      return (await response.json()) as DomainDto
    }
    /** 按 ID 查询域名并断言成功。 */
    const getDomain = async (id: number): Promise<DomainDto> => {
      const response = await send(app, `${domainsBase}/${id}`, {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as DomainDto
    }

    it('clears the registrar account when the account drops the linked site', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      const created = await createDomain({
        name: 'reg.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
      })

      // 账号把站点 alpha 从自己的名单里去掉（还挂着 beta）。
      await patchAccount(holder.id, { site_ids: [beta.id] })

      // 域名注册商一组：账号列被清空，站点列保留。
      const after = await getDomain(created.id)
      expect(after.registrar_account_id).toBeNull()
      expect(after.registrar_account).toBeNull()
      expect(after.registrar_site_id).toBe(alpha.id)
      expect(after.registrar_site).toEqual({ id: alpha.id, name: 'alpha' })

      // 残留组合已不存在：只改备注也能成功（缺陷原本会以 400 拒绝一切修改）。
      const noted = await patchDomain(created.id, { notes: '只改备注' })
      expect(noted.notes).toBe('只改备注')
      expect(noted.registrar_site_id).toBe(alpha.id)
      expect(noted.registrar_account_id).toBeNull()
    })

    it('clears the dns account when the account drops the linked site', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, gamma.id] })
      const created = await createDomain({
        name: 'dns.example',
        expires_on: '2030-01-01',
        dns_site_id: alpha.id,
        dns_account_id: holder.id,
      })

      // 账号把站点 alpha 从自己的名单里去掉（还挂着 gamma）。
      await patchAccount(holder.id, { site_ids: [gamma.id] })

      // 域名 DNS 一组：账号列被清空，站点列保留。
      const after = await getDomain(created.id)
      expect(after.dns_account_id).toBeNull()
      expect(after.dns_account).toBeNull()
      expect(after.dns_site_id).toBe(alpha.id)
      expect(after.dns_site).toEqual({ id: alpha.id, name: 'alpha' })

      // 残留组合已不存在：只改备注也能成功。
      const noted = await patchDomain(created.id, { notes: '只改备注' })
      expect(noted.notes).toBe('只改备注')
      expect(noted.dns_site_id).toBe(alpha.id)
      expect(noted.dns_account_id).toBeNull()
    })

    it('keeps the account link when the account ends up with no sites (universal account)', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      const created = await createDomain({
        name: 'universal.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
        dns_site_id: alpha.id,
        dns_account_id: holder.id,
      })

      // 账号清空整个名单：一个站点都不挂算通用账号，两组都不清。
      await patchAccount(holder.id, { site_ids: [] })

      const after = await getDomain(created.id)
      expect(after.registrar_site_id).toBe(alpha.id)
      expect(after.registrar_account_id).toBe(holder.id)
      expect(after.dns_site_id).toBe(alpha.id)
      expect(after.dns_account_id).toBe(holder.id)
      const noted = await patchDomain(created.id, { notes: '只改备注' })
      expect(noted.registrar_account_id).toBe(holder.id)
      expect(noted.dns_account_id).toBe(holder.id)
    })

    it('keeps the account link when the account still holds the linked site', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      const created = await createDomain({
        name: 'held.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
      })

      // 增减其它站点、名单顺序变化，只要还挂着 alpha 就不清。
      await patchAccount(holder.id, { site_ids: [alpha.id, gamma.id] })
      const afterSwap = await getDomain(created.id)
      expect(afterSwap.registrar_site_id).toBe(alpha.id)
      expect(afterSwap.registrar_account_id).toBe(holder.id)
      await patchAccount(holder.id, { site_ids: [gamma.id, alpha.id] })
      const afterReorder = await getDomain(created.id)
      expect(afterReorder.registrar_account_id).toBe(holder.id)
    })

    it('clears only the group or domain whose site the account no longer holds', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      // 同一条域名的两组都引用该账号，另一条域名的注册商组也引用它。
      const both = await createDomain({
        name: 'both.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
        dns_site_id: beta.id,
        dns_account_id: holder.id,
      })
      const other = await createDomain({
        name: 'other.example',
        expires_on: '2030-01-01',
        registrar_site_id: beta.id,
        registrar_account_id: holder.id,
      })

      // 账号只去掉 alpha：只清不合规的那一列（both 的注册商组），其余组合保留。
      await patchAccount(holder.id, { site_ids: [beta.id] })

      const afterBoth = await getDomain(both.id)
      expect(afterBoth.registrar_site_id).toBe(alpha.id)
      expect(afterBoth.registrar_account_id).toBeNull()
      expect(afterBoth.dns_site_id).toBe(beta.id)
      expect(afterBoth.dns_account_id).toBe(holder.id)
      const afterOther = await getDomain(other.id)
      expect(afterOther.registrar_site_id).toBe(beta.id)
      expect(afterOther.registrar_account_id).toBe(holder.id)
      // 两条域名都还能正常编辑。
      expect((await patchDomain(both.id, { notes: '备注' })).notes).toBe('备注')
      expect((await patchDomain(other.id, { notes: '备注' })).notes).toBe('备注')
    })

    it('keeps site deletion behavior unchanged when both triggers cascade', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      const created = await createDomain({
        name: 'cascade.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
        dns_site_id: beta.id,
        dns_account_id: holder.id,
      })

      // 删除站点：0019 先清域名上同组的账号列，外键置空站点列，0014 再把站点从
      // 账号的 site_ids 里去掉并连带触发新触发器——最终结果与以前一致。
      const removed = await send(app, `/api/sites/${alpha.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)

      const after = await getDomain(created.id)
      expect(after.registrar_site_id).toBeNull()
      expect(after.registrar_account_id).toBeNull()
      expect(after.dns_site_id).toBe(beta.id)
      expect(after.dns_account_id).toBe(holder.id)

      // 账号的名单里 alpha 已被去掉，还挂着 beta（账号模块没有单条 GET，走列表）。
      const accountsResponse = await send(app, accountsBase, {}, cookie)
      expect(accountsResponse.status).toBe(200)
      const accounts = (await accountsResponse.json()) as {
        accounts: { id: number; site_ids: number[] }[]
      }
      expect(accounts.accounts.find((account) => account.id === holder.id)?.site_ids).toEqual([
        beta.id,
      ])

      // 域名上没有残留的非法组合，编辑畅通。
      const noted = await patchDomain(created.id, { notes: '只改备注' })
      expect(noted.notes).toBe('只改备注')
      expect(noted.dns_account_id).toBe(holder.id)
    })
  })
}
