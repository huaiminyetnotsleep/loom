import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountRecord } from '@loom/contracts/accounts'
import { todayUtc } from '@loom/contracts/domains'
import type { DomainDto, DomainListDto, DomainSitesDto } from '@loom/contracts/domains'
import type { SiteListDto, SiteRecord } from '@loom/contracts/sites'
import type { Database, SqlValue } from '@loom/database/domains'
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
const domainsBase = '/api/domains'

/** 搭配规则的固定文案，与 service.ts 的 LINK_MESSAGES 逐字一致。 */
const MESSAGES = {
  siteMissing: '所选站点不存在',
  accountMissing: '所选账号不存在',
  siteRequired: '请先选择站点',
  accountNotInSite: '该账号不属于所选站点',
} as const

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`domain links / ${name}`, () => {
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
    const createSite = async (body: { name: string; url: string }): Promise<SiteRecord> => {
      const response = await post(app, '/api/sites', body, cookie)
      expect(response.status).toBe(201)
      return (await response.json()) as SiteRecord
    }
    /** 新建账号并断言成功。 */
    const createAccount = async (body: Record<string, unknown>): Promise<AccountRecord> => {
      const response = await post(app, '/api/accounts', body, cookie)
      expect(response.status).toBe(201)
      return (await response.json()) as AccountRecord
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
    /** 查询域名列表并断言成功。 */
    const listDomains = async (query = '') => {
      const response = await send(app, `${domainsBase}${query}`, {}, cookie)
      expect(response.status, query).toBe(200)
      return (await response.json()) as DomainListDto
    }
    /** 查询有域名关联的站点及数量并断言成功。 */
    const listDomainSites = async () => {
      const response = await send(app, '/api/domain-sites', {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as DomainSitesDto
    }
    /** 按名称取域名列表里的记录，找不到时让断言显式失败。 */
    const byName = (list: DomainListDto, domainName: string): DomainDto => {
      const found = list.domains.find((domain) => domain.name === domainName)
      if (!found) throw new Error(`domain ${domainName} not in list`)
      return found
    }

    it('creates domains with site and account links, defaulting absent and null to null', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      // 账号不带 name：概要里的 name 应为 null。
      const registrar = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })

      const created = await createDomain({
        name: 'linked.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: registrar.id,
        dns_site_id: beta.id,
        dns_account_id: null,
      })
      expect(created.registrar_site_id).toBe(alpha.id)
      expect(created.registrar_account_id).toBe(registrar.id)
      expect(created.dns_site_id).toBe(beta.id)
      expect(created.dns_account_id).toBeNull()
      // 概要与 id 一致；账号 name 为 null 时概要如实带 null。
      expect(created.registrar_site).toEqual({ id: alpha.id, name: 'alpha' })
      expect(created.registrar_account).toEqual({
        id: registrar.id,
        name: null,
        identifier: 'A1',
      })
      expect(created.dns_site).toEqual({ id: beta.id, name: 'beta' })
      expect(created.dns_account).toBeNull()

      // 不带关联：四个列与四个概要都是 null。
      const bare = await createDomain({ name: 'bare.example', expires_on: '2030-01-01' })
      expect(bare.registrar_site_id).toBeNull()
      expect(bare.registrar_account_id).toBeNull()
      expect(bare.dns_site_id).toBeNull()
      expect(bare.dns_account_id).toBeNull()
      expect(bare.registrar_site).toBeNull()
      expect(bare.registrar_account).toBeNull()
      expect(bare.dns_site).toBeNull()
      expect(bare.dns_account).toBeNull()

      // 显式 null 与缺省等价。
      const explicitNull = await createDomain({
        name: 'null-links.example',
        expires_on: '2030-01-01',
        registrar_site_id: null,
        registrar_account_id: null,
        dns_site_id: null,
        dns_account_id: null,
      })
      expect(explicitNull.registrar_site).toBeNull()
      expect(explicitNull.dns_account).toBeNull()

      // 单条读取与列表都带同样的列与概要。
      const fetched = await getDomain(created.id)
      expect(fetched).toEqual(created)
      const listed = await listDomains()
      expect(listed.total).toBe(3)
      expect(byName(listed, 'linked.example')).toEqual(created)

      // 非正整数与非法类型的关联编号：400，details 指向对应字段。
      for (const [field, value] of [
        ['registrar_site_id', 0],
        ['registrar_site_id', -1],
        ['registrar_site_id', 1.5],
        ['registrar_site_id', '1'],
        ['dns_account_id', 0],
      ] as const) {
        const invalid = await post(
          app,
          domainsBase,
          { name: 'invalid.example', expires_on: '2030-01-01', [field]: value },
          cookie,
        )
        expect(invalid.status, `${field}=${String(value)}`).toBe(400)
        const body = (await invalid.json()) as {
          error: string
          details: { path: string }[]
        }
        expect(body.error).toBe('invalid_input')
        expect(body.details[0]?.path).toBe(field)
      }
    })

    it('patches links with set, keep-on-absent and clear semantics', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const first = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      const second = await createAccount({ identifier: 'A2', site_ids: [beta.id], name: '二号' })

      const created = await createDomain({
        name: 'patch.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: first.id,
      })

      // 不带关联字段：全部保持不变。
      const kept = await patchDomain(created.id, { notes: 'untouched' })
      expect(kept.registrar_site).toEqual({ id: alpha.id, name: 'alpha' })
      expect(kept.registrar_account).toEqual({
        id: first.id,
        name: null,
        identifier: 'A1',
      })
      expect(kept.dns_site).toBeNull()

      // 设置 DNS 两项（账号 second 挂了 beta）：注册商一组不受影响。
      const replaced = await patchDomain(created.id, {
        dns_site_id: beta.id,
        dns_account_id: second.id,
      })
      expect(replaced.registrar_site_id).toBe(alpha.id)
      expect(replaced.registrar_account_id).toBe(first.id)
      expect(replaced.dns_site_id).toBe(beta.id)
      expect(replaced.dns_account_id).toBe(second.id)
      expect(replaced.dns_account).toEqual({
        id: second.id,
        name: '二号',
        identifier: 'A2',
      })

      // 注册商一组整体换成 (beta, second)：站点与账号一起改才满足归属规则。
      const switched = await patchDomain(created.id, {
        registrar_site_id: beta.id,
        registrar_account_id: second.id,
      })
      expect(switched.registrar_site_id).toBe(beta.id)
      expect(switched.registrar_account_id).toBe(second.id)
      expect(switched.dns_site_id).toBe(beta.id)
      expect(switched.dns_account_id).toBe(second.id)

      // null 清空：注册商两项一起清，DNS 只清账号、站点保留。
      const cleared = await patchDomain(created.id, {
        registrar_site_id: null,
        registrar_account_id: null,
        dns_account_id: null,
      })
      expect(cleared.registrar_site).toBeNull()
      expect(cleared.registrar_account).toBeNull()
      expect(cleared.dns_site).toEqual({ id: beta.id, name: 'beta' })
      expect(cleared.dns_account).toBeNull()

      // 按 ID 查询与列表反映最终状态。
      expect(await getDomain(created.id)).toEqual(cleared)
      const listed = await listDomains()
      expect(byName(listed, 'patch.example')).toEqual(cleared)
    })

    it('rejects link combinations with 400 and exact details, leaving data untouched', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      const outsider = await createAccount({ identifier: 'A2', site_ids: [beta.id] })
      const general = await createAccount({ identifier: 'A3' })

      // 基线：还没有域名，账号状态已记录。
      const before = await listDomains()
      expect(before.total).toBe(0)

      // 规则 1：站点不存在。
      const missingSite = await post(
        app,
        domainsBase,
        { name: 'r1.example', expires_on: '2030-01-01', registrar_site_id: 99999 },
        cookie,
      )
      expect(missingSite.status).toBe(400)
      expect(await missingSite.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_site_id', message: MESSAGES.siteMissing }],
      })

      // 规则 2：账号不存在。
      const missingAccount = await post(
        app,
        domainsBase,
        { name: 'r2.example', expires_on: '2030-01-01', registrar_account_id: 99999 },
        cookie,
      )
      expect(missingAccount.status).toBe(400)
      expect(await missingAccount.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_account_id', message: MESSAGES.accountMissing }],
      })

      // 规则 3：填了账号没填站点（账号真实存在）。
      const siteRequired = await post(
        app,
        domainsBase,
        { name: 'r3.example', expires_on: '2030-01-01', dns_account_id: holder.id },
        cookie,
      )
      expect(siteRequired.status).toBe(400)
      expect(await siteRequired.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'dns_account_id', message: MESSAGES.siteRequired }],
      })

      // 规则 4：账号挂了别的站点，不属于所选站点。
      const notInSite = await post(
        app,
        domainsBase,
        {
          name: 'r4.example',
          expires_on: '2030-01-01',
          registrar_site_id: alpha.id,
          registrar_account_id: outsider.id,
        },
        cookie,
      )
      expect(notInSite.status).toBe(400)
      expect(await notInSite.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_account_id', message: MESSAGES.accountNotInSite }],
      })

      // 账号一个站点都没挂：任意站点都接受（通用账号）。
      const generalCreated = await createDomain({
        name: 'ok.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: general.id,
      })
      expect(generalCreated.registrar_account?.identifier).toBe('A3')

      // 四次失败的创建都没有留下域名。
      expect((await listDomains()).total).toBe(1)

      // 编辑路径：合并后的结果参与判断。域名当前 registrar 为 (alpha, A1)。
      const target = await createDomain({
        name: 'patch-rules.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: holder.id,
      })

      // 只把账号换成 outsider（挂 beta）：合并 (alpha, outsider) 不满足规则 4。
      const patchNotInSite = await send(
        app,
        `${domainsBase}/${target.id}`,
        { method: 'PATCH', body: { registrar_account_id: outsider.id } },
        cookie,
      )
      expect(patchNotInSite.status).toBe(400)
      expect(await patchNotInSite.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_account_id', message: MESSAGES.accountNotInSite }],
      })

      // 只把账号换成 general（未挂站点）：合并后通过。
      const patchGeneral = await patchDomain(target.id, { registrar_account_id: general.id })
      expect(patchGeneral.registrar_account_id).toBe(general.id)

      // 清空站点但保留账号：合并后不满足规则 3。
      const patchSiteRequired = await send(
        app,
        `${domainsBase}/${target.id}`,
        { method: 'PATCH', body: { registrar_site_id: null } },
        cookie,
      )
      expect(patchSiteRequired.status).toBe(400)
      expect(await patchSiteRequired.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_account_id', message: MESSAGES.siteRequired }],
      })

      // 失败的编辑没有改动记录。
      expect(await getDomain(target.id)).toEqual(patchGeneral)
    })

    it('rejects writes whose reference disappears between check and write', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      // 账号同时挂两个站点：预检查（含归属判断）都能通过，之后才被并发删除。
      const holder = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })

      /**
       * 包一层共享 Database：域名的写语句执行前删掉指定站点或账号，确定性复现
       * 「预检查通过、写入时引用已不在」的并发时序；闩一次性生效，其余语句
       * 原样透传。返回拦截是否发生，供用例断言。
       */
      const dbDeletingBeforeDomainWrite = (
        statement: string,
        table: 'sites' | 'accounts',
        id: number,
      ): { db: Database; fired: () => boolean } => {
        let armed = true
        return {
          db: {
            run: async (sql, parameters) => {
              if (armed && sql.includes(statement)) {
                armed = false
                await fixture.db.run(`DELETE FROM ${table} WHERE id = ?`, [id])
              }
              return fixture.db.run(sql, parameters)
            },
            all: <T>(sql: string, parameters?: SqlValue[]) => fixture.db.all<T>(sql, parameters),
          },
          fired: () => !armed,
        }
      }

      // 新建：INSERT 前站点被删，外键拒绝写入，兜底核对后返回 400。
      const createSabotage = dbDeletingBeforeDomainWrite('INSERT INTO domains', 'sites', alpha.id)
      const sabotagedCreate = createApp({
        db: createSabotage.db,
        secureCookies: false,
        setupToken,
      })
      const createResponse = await post(
        sabotagedCreate,
        domainsBase,
        {
          name: 'ghost.example',
          expires_on: '2030-01-01',
          registrar_site_id: alpha.id,
          registrar_account_id: holder.id,
        },
        cookie,
      )
      expect(createResponse.status).toBe(400)
      expect(await createResponse.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_site_id', message: MESSAGES.siteMissing }],
      })
      // 拦截确实发生过：库里没有写入，站点是在预检查之后才被删掉的。
      expect(createSabotage.fired()).toBe(true)
      expect((await listDomains()).total).toBe(0)
      const sites = await send(app, '/api/sites', {}, cookie)
      expect(((await sites.json()) as SiteListDto).total).toBe(1)

      // 编辑：UPDATE 前账号被删，同样返回 400 且记录不变。
      const target = await createDomain({
        name: 'patch-ghost.example',
        expires_on: '2030-01-01',
        registrar_site_id: beta.id,
      })
      const sabotage = dbDeletingBeforeDomainWrite('UPDATE domains SET', 'accounts', holder.id)
      const sabotagedPatch = createApp({
        db: sabotage.db,
        secureCookies: false,
        setupToken,
      })
      const patchResponse = await send(
        sabotagedPatch,
        `${domainsBase}/${target.id}`,
        { method: 'PATCH', body: { registrar_account_id: holder.id } },
        cookie,
      )
      expect(patchResponse.status).toBe(400)
      expect(await patchResponse.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'registrar_account_id', message: MESSAGES.accountMissing }],
      })
      // 拦截确实发生过：账号已被删除，域名的关联保持原值。
      expect(sabotage.fired()).toBe(true)
      const accounts = await send(app, '/api/accounts', {}, cookie)
      expect(((await accounts.json()) as { total: number }).total).toBe(0)
      const after = await getDomain(target.id)
      expect(after.registrar_site_id).toBe(beta.id)
      expect(after.registrar_account_id).toBeNull()
    })

    it('filters the list by site and combines with status, search, tag, sort and pagination', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })

      await createDomain({
        name: 'reg.example',
        expires_on: '2030-06-01',
        tags: ['work'],
        registrar_site_id: alpha.id,
      })
      await createDomain({
        name: 'dns.example',
        expires_on: '2020-01-01',
        tags: ['legacy'],
        dns_site_id: alpha.id,
      })
      await createDomain({
        name: 'other.example',
        expires_on: '2030-06-01',
        registrar_site_id: beta.id,
      })
      await createDomain({ name: 'plain.example', expires_on: '2030-06-01' })
      // 同一站点同时用作两组：仍按一条域名计数、只出现一次。
      await createDomain({
        name: 'both.example',
        expires_on: '2031-01-01',
        registrar_site_id: alpha.id,
        dns_site_id: alpha.id,
      })

      const alphaNames = async (query: string) =>
        (await listDomains(query)).domains.map((domain) => domain.name)

      // 注册商或 DNS 是该站点的域名都入选；both.example 只出现一次。
      expect(await alphaNames('?site=' + alpha.id)).toEqual([
        'reg.example',
        'dns.example',
        'both.example',
      ])
      expect((await listDomains('?site=' + alpha.id)).total).toBe(3)
      expect(await alphaNames('?site=' + beta.id)).toEqual(['other.example'])

      // 与状态组合：total 为筛选后的数量。
      const expired = await listDomains(`?site=${alpha.id}&status=expired`)
      expect(expired.total).toBe(1)
      expect(expired.domains.map((domain) => domain.name)).toEqual(['dns.example'])

      // 与搜索、标签组合。
      const searched = await listDomains(`?site=${alpha.id}&q=both`)
      expect(searched.total).toBe(1)
      expect(searched.domains[0]?.name).toBe('both.example')
      const tagged = await listDomains(`?site=${alpha.id}&tag=work`)
      expect(tagged.total).toBe(1)
      expect(tagged.domains[0]?.name).toBe('reg.example')

      // 与排序、分页组合：total 不随分页变化（id 倒序：both、dns、reg）。
      const paged = await listDomains(`?site=${alpha.id}&order=desc&page=2&pageSize=2`)
      expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 2 })
      expect(paged.domains.map((domain) => domain.name)).toEqual(['reg.example'])

      // 合法但不存在的站点编号：空列表、total 为 0。
      expect(await listDomains('?site=999')).toEqual({
        domains: [],
        total: 0,
        page: 1,
        pageSize: 20,
        today: todayUtc(),
      })

      // 非正整数与非数字都返回 400。
      for (const site of ['0', '-1', '1.5', 'abc']) {
        const response = await send(app, `${domainsBase}?site=${site}`, {}, cookie)
        expect(response.status, site).toBe(400)
        expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
      }
    })

    it('guards /api/domain-sites and lists only linked sites ordered by name', async () => {
      // 未登录 401。
      const unauthenticated = await send(app, '/api/domain-sites')
      expect(unauthenticated.status).toBe(401)

      const alpha = await createSite({ name: 'Alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      // 创建顺序打乱，验证按名称不区分大小写排序。
      const delta = await createSite({ name: 'Delta', url: 'https://delta.example' })

      await createDomain({
        name: 'one.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
      })
      await createDomain({
        name: 'two.example',
        expires_on: '2030-01-01',
        dns_site_id: alpha.id,
      })
      await createDomain({
        name: 'three.example',
        expires_on: '2030-01-01',
        registrar_site_id: beta.id,
        dns_site_id: beta.id,
      })

      // 只列有域名关联的站点：Delta 没有被引用不出现；同站两组只算一条。
      expect(await listDomainSites()).toEqual({
        sites: [
          { id: alpha.id, name: 'Alpha', count: 2 },
          { id: beta.id, name: 'beta', count: 1 },
        ],
      })
      expect((await listDomainSites()).sites.some((site) => site.id === delta.id)).toBe(false)

      // 清空 three.example 的关联后 beta 消失。
      await patchDomain(3, { registrar_site_id: null, dns_site_id: null })
      expect(await listDomainSites()).toEqual({
        sites: [{ id: alpha.id, name: 'Alpha', count: 2 }],
      })

      // 删除域名后计数随行下降。
      const removed = await send(app, `${domainsBase}/1`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      expect(await listDomainSites()).toEqual({
        sites: [{ id: alpha.id, name: 'Alpha', count: 1 }],
      })
    })

    it('clears the paired account of a deleted site along with the link, keeping the other group intact', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const onAlpha = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      const free = await createAccount({ identifier: 'A2' })

      await createDomain({
        name: 'single.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: onAlpha.id,
        dns_site_id: beta.id,
        dns_account_id: free.id,
      })
      await createDomain({
        name: 'mixed.example',
        expires_on: '2030-01-01',
        registrar_site_id: beta.id,
        registrar_account_id: free.id,
        dns_site_id: alpha.id,
        dns_account_id: onAlpha.id,
      })

      // 单条删除站点：指向它的那一组整体清空（站点列由外键置空，同组账号列由
      // 触发器清空），另一组不受影响。
      const removedSite = await send(app, `/api/sites/${alpha.id}`, { method: 'DELETE' }, cookie)
      expect(removedSite.status).toBe(204)
      const afterSiteDelete = await getDomain(1)
      expect(afterSiteDelete.registrar_site_id).toBeNull()
      expect(afterSiteDelete.registrar_site).toBeNull()
      expect(afterSiteDelete.registrar_account_id).toBeNull()
      expect(afterSiteDelete.registrar_account).toBeNull()
      expect(afterSiteDelete.dns_site_id).toBe(beta.id)
      expect(afterSiteDelete.dns_account_id).toBe(free.id)
      const mixed = await getDomain(2)
      expect(mixed.dns_site_id).toBeNull()
      expect(mixed.dns_account_id).toBeNull()
      expect(mixed.registrar_site_id).toBe(beta.id)
      expect(mixed.registrar_account_id).toBe(free.id)

      // 残留组合已不存在：只改备注也能成功（缺陷原本会以 400 拒绝一切修改）。
      const noted = await patchDomain(1, { notes: '只改备注' })
      expect(noted.notes).toBe('只改备注')
      expect(noted.dns_site_id).toBe(beta.id)
      expect(noted.dns_account_id).toBe(free.id)
      const mixedNoted = await patchDomain(2, { notes: '只改备注' })
      expect(mixedNoted.notes).toBe('只改备注')

      // 批量删除站点：同样整组清空（beta 上还挂着两条域名的另一组）。
      const batch = await post(
        app,
        '/api/sites/batch-delete',
        { siteIds: [{ id: beta.id, name: beta.name, url: beta.url }] },
        cookie,
      )
      expect(batch.status).toBe(200)
      expect(await batch.json()).toEqual({ deletedCount: 1 })
      const afterBatch = await getDomain(1)
      expect(afterBatch.dns_site_id).toBeNull()
      expect(afterBatch.dns_account_id).toBeNull()
      const afterBatchMixed = await getDomain(2)
      expect(afterBatchMixed.registrar_site_id).toBeNull()
      expect(afterBatchMixed.registrar_account_id).toBeNull()

      // 删除账号：只有账号列置空，站点列保留（原来的行为）。
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      const holder = await createAccount({ identifier: 'A3', site_ids: [gamma.id] })
      await createDomain({
        name: 'acct.example',
        expires_on: '2030-01-01',
        registrar_site_id: gamma.id,
        registrar_account_id: holder.id,
      })
      const removedAccount = await send(
        app,
        `/api/accounts/${holder.id}`,
        { method: 'DELETE' },
        cookie,
      )
      expect(removedAccount.status).toBe(204)
      const afterAccountDelete = await getDomain(3)
      expect(afterAccountDelete.registrar_account_id).toBeNull()
      expect(afterAccountDelete.registrar_account).toBeNull()
      expect(afterAccountDelete.registrar_site_id).toBe(gamma.id)
      expect(afterAccountDelete.registrar_site).toEqual({ id: gamma.id, name: 'gamma' })

      // 删除域名不影响站点与账号。
      const sitesBefore = await send(app, '/api/sites', {}, cookie)
      const accountsBefore = await send(app, '/api/accounts', {}, cookie)
      const removedDomain = await send(app, `${domainsBase}/1`, { method: 'DELETE' }, cookie)
      expect(removedDomain.status).toBe(204)
      const sitesAfter = await send(app, '/api/sites', {}, cookie)
      const accountsAfter = await send(app, '/api/accounts', {}, cookie)
      expect(await sitesAfter.json()).toEqual(await sitesBefore.json())
      expect(await accountsAfter.json()).toEqual(await accountsBefore.json())
    })

    it('keeps domain batch delete behavior unchanged', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const account = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      const first = await createDomain({
        name: 'batch1.example',
        expires_on: '2030-01-01',
        registrar_site_id: alpha.id,
        registrar_account_id: account.id,
      })
      const second = await createDomain({ name: 'batch2.example', expires_on: '2030-01-01' })

      // 快照过期（名称已变化）时整批不删并返回 409。
      const renamed = await patchDomain(first.id, { name: 'renamed.example' })
      const conflict = await post(
        app,
        `${domainsBase}/batch-delete`,
        { domainIds: [{ id: first.id, name: 'batch1.example' }] },
        cookie,
      )
      expect(conflict.status).toBe(409)
      expect(((await conflict.json()) as { error: string }).error).toBe('batch_conflict')

      // 正常整批删除，带关联的域名一并删除，站点与账号不受影响。
      const batch = await post(
        app,
        `${domainsBase}/batch-delete`,
        {
          domainIds: [
            { id: renamed.id, name: 'renamed.example' },
            { id: second.id, name: 'batch2.example' },
          ],
        },
        cookie,
      )
      expect(batch.status).toBe(200)
      expect(await batch.json()).toEqual({ deletedCount: 2 })
      expect((await listDomains()).total).toBe(0)
      expect(await listDomainSites()).toEqual({ sites: [] })
      const sites = await send(app, '/api/sites', {}, cookie)
      expect(((await sites.json()) as { total: number }).total).toBe(1)
      const accounts = await send(app, '/api/accounts', {}, cookie)
      expect(((await accounts.json()) as { total: number }).total).toBe(1)
    })
  })
}
