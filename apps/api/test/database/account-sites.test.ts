import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountListDto, AccountSitesDto } from '@loom/contracts/accounts'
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
const accountsBase = '/api/accounts'

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`account sites / ${name}`, () => {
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
    const createAccount = async (body: Record<string, unknown>) => {
      const response = await post(app, accountsBase, body, cookie)
      expect(response.status).toBe(201)
      return response.json() as Promise<{
        id: number
        site_ids: number[]
        sites: { id: number; name: string }[]
      }>
    }
    /** 修改账号并断言成功。 */
    const patchAccount = async (id: number, body: Record<string, unknown>) => {
      const response = await send(app, `${accountsBase}/${id}`, { method: 'PATCH', body }, cookie)
      expect(response.status, JSON.stringify(body)).toBe(200)
      return response.json() as Promise<{
        site_ids: number[]
        sites: { id: number; name: string }[]
      }>
    }
    /** 查询账号列表并断言成功。 */
    const listAccounts = async (query = '') => {
      const response = await send(app, `${accountsBase}${query}`, {}, cookie)
      expect(response.status, query).toBe(200)
      return (await response.json()) as AccountListDto
    }
    /** 查询有账号的站点及数量并断言成功。 */
    const listAccountSites = async () => {
      const response = await send(app, `${accountsBase}/sites`, {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as AccountSitesDto
    }
    /** 查询站点列表并断言成功。 */
    const listSites = async (query = '') => {
      const response = await send(app, `/api/sites${query}`, {}, cookie)
      expect(response.status, query).toBe(200)
      return (await response.json()) as SiteListDto
    }

    /**
     * 包一层共享 Database：accounts 的写语句（run 与 all 两个通道都拦）执行前
     * 删掉指定站点，确定性复现「预检查通过、写入时站点已不在」的并发时序；
     * 闩一次性生效，其余语句原样透传。返回的 Database 供临时 app 使用，
     * 会话与数据仍在同一夹具库里；`intercepted()` 供用例断言拦截确实发生过，
     * 写语句换了通道时用例会明确失败而不是悄悄通过。
     */
    const dbDeletingSiteBeforeAccountWrite = (
      statement: string,
      siteId: number,
    ): Database & { intercepted: () => boolean } => {
      let armed: number | null = siteId
      let intercepted = 0
      const maybeSabotage = async (sql: string) => {
        if (armed !== null && sql.includes(statement)) {
          armed = null
          intercepted += 1
          await fixture.db.run('DELETE FROM sites WHERE id = ?', [siteId])
        }
      }
      return {
        intercepted: () => intercepted > 0,
        run: async (sql, parameters) => {
          await maybeSabotage(sql)
          return fixture.db.run(sql, parameters)
        },
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          await maybeSabotage(sql)
          return fixture.db.all<T>(sql, parameters)
        },
      }
    }

    /**
     * 包一层共享 Database：账号读取结果里的 sites_json 原始列被替换成损坏内容，
     * 确定性复现存储内容损坏；其余语句原样透传。
     */
    const dbWithCorruptedSitesJson = (corrupted: string): Database => ({
      run: (sql, parameters) => fixture.db.run(sql, parameters),
      all: async <T>(sql: string, parameters?: SqlValue[]) => {
        const rows = await fixture.db.all<T & { sites_json?: string }>(sql, parameters)
        if (!sql.includes('sites_json')) return rows
        return rows.map((row) => ({ ...row, sites_json: corrupted })) as T[]
      },
    })

    it('creates accounts with deduplicated ordered site_ids and matching site names', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })

      // 重复编号按首次出现顺序去重；sites 的顺序与 site_ids 一致。
      const created = await createAccount({
        identifier: 'A1',
        site_ids: [beta.id, alpha.id, beta.id],
      })
      expect(created.site_ids).toEqual([beta.id, alpha.id])
      expect(created.sites).toEqual([
        { id: beta.id, name: 'beta' },
        { id: alpha.id, name: 'alpha' },
      ])

      // 不带 site_ids 时按空数组处理。
      const bare = await createAccount({ identifier: 'A2' })
      expect(bare.site_ids).toEqual([])
      expect(bare.sites).toEqual([])

      // 列表里的记录同样带出两份字段。
      const list = await listAccounts()
      expect(list.total).toBe(2)
      expect(list.accounts.map((account) => account.site_ids)).toEqual([[], [beta.id, alpha.id]])
    })

    it('rejects invalid site_ids with 400 and leaves stored data untouched', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const kept = await createAccount({ identifier: 'kept', site_ids: [alpha.id] })
      const before = await listAccounts()
      expect(before.total).toBe(1)

      const invalidBodies: unknown[] = [
        [1.5],
        [0],
        [-1],
        ['1'],
        [null],
        ['not-an-array'],
        [[1]],
        Array.from({ length: 101 }, (_, index) => index + 1),
      ]
      for (const siteIds of invalidBodies) {
        const response = await post(
          app,
          accountsBase,
          { identifier: 'x', site_ids: siteIds },
          cookie,
        )
        expect(response.status, JSON.stringify(siteIds)).toBe(400)
        const body = (await response.json()) as { error: string; details?: unknown[] }
        expect(body.error).toBe('invalid_input')
      }

      // 含不存在的站点编号：400 + 固定明细，库里不写。
      const missing = await post(app, accountsBase, { identifier: 'x', site_ids: [99999] }, cookie)
      expect(missing.status).toBe(400)
      expect(await missing.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'site_ids', message: '所选站点不存在' }],
      })

      // 失败的请求没有新增账号，已有账号的关联也没有变化。
      const after = await listAccounts()
      expect(after).toEqual(before)
      expect(kept.site_ids).toEqual([alpha.id])
    })

    it('patches site_ids with set, keep-on-absent, clear and invalid semantics', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const created = await createAccount({ identifier: 'A1' })
      expect(created.site_ids).toEqual([])

      // 设置关联：sites 的名称顺序与 site_ids 一致。
      const set = await patchAccount(created.id, { site_ids: [beta.id, alpha.id] })
      expect(set.site_ids).toEqual([beta.id, alpha.id])
      expect(set.sites).toEqual([
        { id: beta.id, name: 'beta' },
        { id: alpha.id, name: 'alpha' },
      ])

      // 不带该字段时保持不变。
      const renamed = await patchAccount(created.id, { identifier: 'A1x' })
      expect(renamed.site_ids).toEqual([beta.id, alpha.id])

      // 传空数组清空。
      const cleared = await patchAccount(created.id, { site_ids: [] })
      expect(cleared.site_ids).toEqual([])
      expect(cleared.sites).toEqual([])

      // 校验失败返回 400 且库里不变。
      const invalid = await send(
        app,
        `${accountsBase}/${created.id}`,
        { method: 'PATCH', body: { site_ids: [99999] } },
        cookie,
      )
      expect(invalid.status).toBe(400)
      expect(await invalid.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'site_ids', message: '所选站点不存在' }],
      })
      const after = await listAccounts()
      expect(after.accounts[0].site_ids).toEqual([])
    })

    it('rejects a null site_ids patch with 400 and keeps the record unchanged', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const created = await createAccount({ identifier: 'A1', site_ids: [alpha.id] })

      const response = await send(
        app,
        `${accountsBase}/${created.id}`,
        { method: 'PATCH', body: { site_ids: null } },
        cookie,
      )
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
      // 记录不变：仍挂着 alpha。
      const after = await listAccounts()
      expect(after.accounts[0].site_ids).toEqual([alpha.id])
    })

    it('filters accounts by site and combines with tag, active and search', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      await createAccount({ identifier: 'A1', tags: ['work'], site_ids: [alpha.id] })
      await createAccount({ identifier: 'A2', is_active: false, site_ids: [alpha.id, beta.id] })
      await createAccount({ identifier: 'A3', notes: 'needle', site_ids: [beta.id] })

      // 同一时间创建，按 id 倒序返回。
      expect(await listAccounts('?site=' + alpha.id)).toMatchObject({
        accounts: [{ identifier: 'A2' }, { identifier: 'A1' }],
        total: 2,
      })
      expect(await listAccounts('?site=' + beta.id)).toMatchObject({
        accounts: [{ identifier: 'A3' }, { identifier: 'A2' }],
        total: 2,
      })
      expect(await listAccounts(`?site=${alpha.id}&tag=work`)).toMatchObject({
        accounts: [{ identifier: 'A1' }],
        total: 1,
      })
      expect(await listAccounts(`?site=${alpha.id}&active=false`)).toMatchObject({
        accounts: [{ identifier: 'A2' }],
        total: 1,
      })
      expect(await listAccounts('?site=' + beta.id + '&q=needle')).toMatchObject({
        accounts: [{ identifier: 'A3' }],
        total: 1,
      })
      // 合法但不存在的站点编号：空列表、total 为 0。
      expect(await listAccounts('?site=999')).toEqual({
        accounts: [],
        total: 0,
        page: 1,
        pageSize: 20,
      })

      // 非正整数与非数字都返回 400。
      for (const site of ['0', '-1', '1.5', 'abc']) {
        const response = await send(app, `${accountsBase}?site=${site}`, {}, cookie)
        expect(response.status, site).toBe(400)
        expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
      }
    })

    it('guards the account sites endpoint and lists only linked sites ordered by name', async () => {
      // 未登录 401。
      const unauthenticated = await send(app, `${accountsBase}/sites`)
      expect(unauthenticated.status).toBe(401)

      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      // 创建顺序打乱，验证按名称不区分大小写排序。
      const delta = await createSite({ name: 'Delta', url: 'https://delta.example' })

      const first = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      const second = await createAccount({ identifier: 'A2', site_ids: [alpha.id] })

      // 只列有账号的站点：Delta 没有账号不出现；计数正确。
      expect(await listAccountSites()).toEqual({
        sites: [
          { id: alpha.id, name: 'alpha', count: 2 },
          { id: beta.id, name: 'beta', count: 1 },
        ],
      })
      expect((await listAccountSites()).sites.some((site) => site.id === delta.id)).toBe(false)

      // 删除账号不影响站点本身，计数随行下降。
      const removed = await send(app, `${accountsBase}/${second.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      expect(await listAccountSites()).toEqual({
        sites: [
          { id: alpha.id, name: 'alpha', count: 1 },
          { id: beta.id, name: 'beta', count: 1 },
        ],
      })
      const sites = await listSites()
      expect(sites.total).toBe(3)
      expect(sites.sites.map((site) => site.name)).toEqual(['alpha', 'beta', 'Delta'])
      expect(first.site_ids).toEqual([alpha.id, beta.id])
    })

    it('reports realtime account counts on the site list only', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      await createAccount({ identifier: 'A1', site_ids: [alpha.id] })
      await createAccount({ identifier: 'A2', site_ids: [alpha.id, beta.id] })

      // 列表项带实时计数；没有账号的站点是 0。
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      const sites = await listSites()
      expect(sites.sites.map((site) => [site.name, site.account_count])).toEqual([
        ['alpha', 2],
        ['beta', 1],
        ['gamma', 0],
      ])

      // 新建与编辑站点的返回体不带 account_count。
      expect('account_count' in gamma).toBe(false)
      const patched = await send(
        app,
        `/api/sites/${alpha.id}`,
        { method: 'PATCH', body: { name: 'alpha2' } },
        cookie,
      )
      expect(patched.status).toBe(200)
      const patchedBody = (await patched.json()) as Record<string, unknown>
      expect('account_count' in patchedBody).toBe(false)
    })

    it('removes a deleted site from account site_ids via the trigger', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const linked = await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      await createAccount({ identifier: 'A2', site_ids: [beta.id] })
      await createAccount({ identifier: 'A3' })

      const removed = await send(app, `/api/sites/${alpha.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)

      // 挂了被删站点的账号自动去掉它，剩余编号保持顺序；没挂的不变。
      const list = await listAccounts()
      const byIdentifier = new Map(list.accounts.map((account) => [account.identifier, account]))
      expect(byIdentifier.get('A1')?.site_ids).toEqual([beta.id])
      expect(byIdentifier.get('A1')?.sites).toEqual([{ id: beta.id, name: 'beta' }])
      expect(byIdentifier.get('A2')?.site_ids).toEqual([beta.id])
      expect(byIdentifier.get('A3')?.site_ids).toEqual([])
      expect(await listAccountSites()).toEqual({
        sites: [{ id: beta.id, name: 'beta', count: 2 }],
      })
      expect(linked.site_ids).toEqual([alpha.id, beta.id])
    })

    it('rejects creating an account whose site disappears between check and write', async () => {
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })

      // 预检查在请求处理中通过后、写入语句执行前站点被删：写入门槛应拦下
      // 整条语句并返回 400，不留账号行（否则 site_ids 留下失效编号）。
      const proxy = dbDeletingSiteBeforeAccountWrite('INSERT INTO accounts', gamma.id)
      const sabotagedApp = createApp({
        db: proxy,
        secureCookies: false,
        setupToken,
      })
      const response = await post(
        sabotagedApp,
        accountsBase,
        { identifier: 'ghost', site_ids: [gamma.id] },
        cookie,
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'site_ids', message: '所选站点不存在' }],
      })
      expect(await listAccounts()).toMatchObject({ accounts: [], total: 0 })
      // 拦截确实发生过：账号写入语句确实经过代理（换通道时用例会失败暴露）。
      expect(proxy.intercepted()).toBe(true)
    })

    it('rejects patching an account whose site disappears between check and write', async () => {
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      const created = await createAccount({ identifier: 'A1', site_ids: [beta.id] })

      const proxy = dbDeletingSiteBeforeAccountWrite('UPDATE accounts', gamma.id)
      const sabotagedApp = createApp({
        db: proxy,
        secureCookies: false,
        setupToken,
      })
      const response = await send(
        sabotagedApp,
        `${accountsBase}/${created.id}`,
        { method: 'PATCH', body: { site_ids: [gamma.id] } },
        cookie,
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'site_ids', message: '所选站点不存在' }],
      })
      // 拦截确实发生过：账号更新语句确实经过代理。
      expect(proxy.intercepted()).toBe(true)
      // 编辑时账号行不变：仍挂着 beta，gamma 没有写进去。
      const after = await listAccounts()
      expect(after.accounts[0].site_ids).toEqual([beta.id])
      expect(after.accounts[0].sites).toEqual([{ id: beta.id, name: 'beta' }])
    })

    it('fails the account reads instead of returning empty sites when storage is corrupted', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      await createAccount({ identifier: 'A1', site_ids: [alpha.id] })

      // 不是 JSON 的 sites_json 或缺字段的引用数组：读取抛错，接口不能返回 200，
      // 更不能把站点伪装成空列表的成功响应（错误体形状由框架决定，这里只验内容）。
      for (const corrupted of ['not-json', JSON.stringify([{ id: alpha.id }])]) {
        const sabotagedApp = createApp({
          db: dbWithCorruptedSitesJson(corrupted),
          secureCookies: false,
          setupToken,
        })
        const response = await send(sabotagedApp, accountsBase, {}, cookie)
        expect(response.status, corrupted).not.toBe(200)
        const raw = await response.text()
        expect(raw, corrupted).not.toContain('"accounts"')
        expect(raw, corrupted).not.toContain('"sites"')
      }

      // 正常读取不受影响：站点引用完整带出。
      expect(await listAccounts()).toMatchObject({
        accounts: [{ sites: [{ id: alpha.id, name: 'alpha' }] }],
      })
    })

    it('batch-deletes sites with linked accounts and updates every account', async () => {
      const alpha = await createSite({ name: 'alpha', url: 'https://alpha.example' })
      const beta = await createSite({ name: 'beta', url: 'https://beta.example' })
      const gamma = await createSite({ name: 'gamma', url: 'https://gamma.example' })
      await createAccount({ identifier: 'A1', site_ids: [alpha.id, beta.id] })
      await createAccount({ identifier: 'A2', site_ids: [gamma.id] })

      // 批量删除有账号挂着的站点：D1 的 changes 会把触发器连带改动的行计入，
      // 旧的按 changes 计数会在这里误报 409；RETURNING 计数两边一致。
      const response = await post(
        app,
        '/api/sites/batch-delete',
        {
          siteIds: [
            { id: alpha.id, name: alpha.name, url: alpha.url },
            { id: gamma.id, name: gamma.name, url: gamma.url },
          ],
        },
        cookie,
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ deletedCount: 2 })

      // 两个账号的关联都随触发器更新，未删的站点保留。
      const list = await listAccounts()
      const byIdentifier = new Map(list.accounts.map((account) => [account.identifier, account]))
      expect(byIdentifier.get('A1')?.site_ids).toEqual([beta.id])
      expect(byIdentifier.get('A2')?.site_ids).toEqual([])
      const sites = await listSites()
      expect(sites.sites.map((site) => site.name)).toEqual(['beta'])
    })
  })
}
