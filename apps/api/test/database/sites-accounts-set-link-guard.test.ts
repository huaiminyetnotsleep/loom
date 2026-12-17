import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

// 组合路径：站点账号名单接口（PUT /api/sites/:id/accounts，一条 UPDATE 同时改
// 多个账号的 site_ids）× 迁移 0020 的域名联动触发器（对每一行各触发一次）。
for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`site accounts set × domain link guard / ${name}`, () => {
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
    const createSite = async (name: string): Promise<{ id: number }> => {
      const response = await post(
        app,
        '/api/sites',
        { name, url: `https://${name}.example` },
        cookie,
      )
      expect(response.status).toBe(201)
      return (await response.json()) as { id: number }
    }
    /** 新建账号并断言成功。 */
    const createAccount = async (identifier: string, siteIds: number[]) => {
      const response = await post(app, accountsBase, { identifier, site_ids: siteIds }, cookie)
      expect(response.status).toBe(201)
      return (await response.json()) as { id: number }
    }
    /** 新建域名并断言成功。 */
    const createDomain = async (body: Record<string, unknown>): Promise<DomainDto> => {
      const response = await post(app, domainsBase, body, cookie)
      expect(response.status, JSON.stringify(body)).toBe(201)
      return (await response.json()) as DomainDto
    }
    /** 设置站点账号名单并断言成功，返回回显名单。 */
    const setAccounts = async (siteId: number, accountIds: number[]) => {
      const response = await send(
        app,
        `/api/sites/${siteId}/accounts`,
        { method: 'PUT', body: { account_ids: accountIds } },
        cookie,
      )
      expect(response.status).toBe(200)
      return (await response.json()) as { accountIds: number[] }
    }
    /** 按 ID 查询域名并断言成功。 */
    const getDomain = async (id: number): Promise<DomainDto> => {
      const response = await send(app, `${domainsBase}/${id}`, {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as DomainDto
    }
    /** 只改域名备注并断言成功。 */
    const patchNotes = async (id: number, notes: string): Promise<DomainDto> => {
      const response = await send(
        app,
        `${domainsBase}/${id}`,
        { method: 'PATCH', body: { notes } },
        cookie,
      )
      expect(response.status).toBe(200)
      return (await response.json()) as DomainDto
    }

    it('clears only the groups whose site the account loses via the roster endpoint', async () => {
      const alpha = await createSite('alpha')
      const gamma = await createSite('gamma')
      const accountA = await createAccount('A', [alpha.id, gamma.id])
      const accountB = await createAccount('B', [alpha.id])
      // A 同时是 reg 的注册商账号、dns 的 DNS 账号、gammaReg 的注册商账号；
      // B 是 other 的注册商账号。
      const registrar = await createDomain({
        name: 'reg.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountA.id,
      })
      const dns = await createDomain({
        name: 'dns.example',
        expires_on: '2030-01-01',
        dns_site_id: alpha.id,
        dns_account_id: accountA.id,
      })
      const gammaReg = await createDomain({
        name: 'gamma-reg.example',
        expires_on: '2030-01-01',
        registrar_site_id: gamma.id,
        registrar_account_id: accountA.id,
      })
      const other = await createDomain({
        name: 'other.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountB.id,
      })

      // 名单接口把 alpha 设成只有 B：一条 UPDATE 把 A 移出（A 还挂着 gamma）。
      expect((await setAccounts(alpha.id, [accountB.id])).accountIds).toEqual([accountB.id])

      // reg 组：账号列被清空，站点列保留。
      const afterReg = await getDomain(registrar.id)
      expect(afterReg.registrar_account_id).toBeNull()
      expect(afterReg.registrar_site_id).toBe(alpha.id)
      // dns 组：同样清账号列、留站点列（同一账号的两组各清各的）。
      const afterDns = await getDomain(dns.id)
      expect(afterDns.dns_account_id).toBeNull()
      expect(afterDns.dns_site_id).toBe(alpha.id)
      // A 仍挂着 gamma：gamma 上的组合不受影响。
      const afterGamma = await getDomain(gammaReg.id)
      expect(afterGamma.registrar_account_id).toBe(accountA.id)
      expect(afterGamma.registrar_site_id).toBe(gamma.id)
      // 名单内的 B 不受影响。
      const afterOther = await getDomain(other.id)
      expect(afterOther.registrar_account_id).toBe(accountB.id)
      expect(afterOther.registrar_site_id).toBe(alpha.id)

      // 残留组合已不存在：只改备注也能成功。
      const noted = await patchNotes(registrar.id, '只改备注')
      expect(noted.notes).toBe('只改备注')
      expect(noted.registrar_site_id).toBe(alpha.id)
      expect(noted.registrar_account_id).toBeNull()
    })

    it('keeps the account when the roster empties it into a universal account', async () => {
      const alpha = await createSite('alpha')
      const accountA = await createAccount('A', [alpha.id])
      const created = await createDomain({
        name: 'universal.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountA.id,
      })

      // 名单设成空：A 变成一个站点都不挂的通用账号，不触发清空。
      expect((await setAccounts(alpha.id, [])).accountIds).toEqual([])

      const after = await getDomain(created.id)
      expect(after.registrar_account_id).toBe(accountA.id)
      expect(after.registrar_site_id).toBe(alpha.id)
      // 组合仍合规：编辑畅通。
      const noted = await patchNotes(created.id, '只改备注')
      expect(noted.registrar_account_id).toBe(accountA.id)
    })

    it('clears accounts of every removed row when one request rewrites multiple site_ids', async () => {
      const alpha = await createSite('alpha')
      const gamma = await createSite('gamma')
      const accountA = await createAccount('A', [alpha.id, gamma.id])
      const accountC = await createAccount('C', [alpha.id, gamma.id])
      const regA = await createDomain({
        name: 'a.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountA.id,
      })
      const regC = await createDomain({
        name: 'c.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountC.id,
      })

      // 一次请求把名单设成空：移除语句的同一条件命中 A、C 两行，
      // 触发器对每一行各触发一次，两个账号的域名组都被清空。
      expect((await setAccounts(alpha.id, [])).accountIds).toEqual([])

      const afterA = await getDomain(regA.id)
      expect(afterA.registrar_account_id).toBeNull()
      expect(afterA.registrar_site_id).toBe(alpha.id)
      const afterC = await getDomain(regC.id)
      expect(afterC.registrar_account_id).toBeNull()
      expect(afterC.registrar_site_id).toBe(alpha.id)
      // 两个域名的账号列已清空，仍能编辑备注。
      expect((await patchNotes(regA.id, '备注A')).notes).toBe('备注A')
      expect((await patchNotes(regC.id, '备注C')).notes).toBe('备注C')
    })

    it('does not restore cleared account links when the account is added back', async () => {
      const alpha = await createSite('alpha')
      const gamma = await createSite('gamma')
      const accountA = await createAccount('A', [alpha.id, gamma.id])
      const accountB = await createAccount('B', [alpha.id])
      const registrar = await createDomain({
        name: 'reg.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: accountA.id,
      })
      const dns = await createDomain({
        name: 'dns.example',
        expires_on: '2030-01-01',
        dns_site_id: alpha.id,
        dns_account_id: accountA.id,
      })

      // 先复现清空：A 被移出 alpha，reg、dns 两组的账号列都被清掉。
      await setAccounts(alpha.id, [accountB.id])
      expect((await getDomain(registrar.id)).registrar_account_id).toBeNull()
      expect((await getDomain(dns.id)).dns_account_id).toBeNull()

      // 把 A 加回名单：触发器对 A 的 site_ids UPDATE 再次触发，但 A 此刻挂着
      // alpha，不满足清空条件；已置空的列也不会被恢复。
      await setAccounts(alpha.id, [accountA.id, accountB.id])

      const afterReg = await getDomain(registrar.id)
      expect(afterReg.registrar_account_id).toBeNull()
      expect(afterReg.registrar_site_id).toBe(alpha.id)
      const afterDns = await getDomain(dns.id)
      expect(afterDns.dns_account_id).toBeNull()
      expect(afterDns.dns_site_id).toBe(alpha.id)
    })
  })
}
