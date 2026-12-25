import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountListDto } from '@loom/contracts/accounts'
import { SITE_ACCOUNTS_MAX_ITEMS } from '@loom/contracts/sites'
import type { SiteAccountsDto, SiteListDto, SiteRecord } from '@loom/contracts/sites'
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
const initial = '2030-01-01T12:00:00.000Z'
const later = '2030-01-01T12:01:00.000Z'

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`site accounts set / ${name}`, () => {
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
    /** 新建账号并断言成功。 */
    const createAccount = async (identifier: string, siteIds: number[] = []) => {
      const response = await post(app, accountsBase, { identifier, site_ids: siteIds }, cookie)
      expect(response.status).toBe(201)
      return response.json() as Promise<{ id: number; site_ids: number[]; updated_at: string }>
    }
    /** 设置站点账号名单（编号参数放宽为 unknown，便于直接喂非法值）。 */
    const setAccounts = async (siteId: number | string, accountIds: unknown[]) =>
      send(
        app,
        `/api/sites/${siteId}/accounts`,
        { method: 'PUT', body: { account_ids: accountIds } },
        cookie,
      )
    /** 查询账号列表并断言成功。 */
    const listAccounts = async (query = '') => {
      const response = await send(app, `${accountsBase}${query}`, {}, cookie)
      expect(response.status, query).toBe(200)
      return (await response.json()) as AccountListDto
    }
    /** 按编号取账号的当前完整记录；不存在时让用例失败。 */
    const accountById = async (id: number) => {
      const list = await listAccounts('?pageSize=100')
      const found = list.accounts.find((account) => account.id === id)
      if (!found) throw new Error(`account ${id} not found`)
      return found
    }
    /** 查询站点列表（带实时 account_count）并断言成功。 */
    const listSites = async () => {
      const response = await send(app, '/api/sites?pageSize=100', {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as SiteListDto
    }
    /** 某站点下账号 identifier 的排序集合与总数，便于断言名单。 */
    const siteMembers = async (siteId: number) => {
      const list = await listAccounts(`?site=${siteId}&pageSize=100`)
      return { total: list.total, identifiers: list.accounts.map((a) => a.identifier).sort() }
    }

    /** 两个站点与四个账号：A1[alpha,beta]、A2[alpha]、A3[]、A4[beta]。 */
    const setupRoster = async () => {
      const alpha = await createSite('alpha')
      const beta = await createSite('beta')
      const a1 = await createAccount('A1', [alpha.id, beta.id])
      const a2 = await createAccount('A2', [alpha.id])
      const a3 = await createAccount('A3')
      const a4 = await createAccount('A4', [beta.id])
      return { alpha, beta, a1, a2, a3, a4 }
    }

    it('requires authentication', async () => {
      const response = await send(app, '/api/sites/1/accounts', {
        method: 'PUT',
        body: { account_ids: [] },
      })
      expect(response.status).toBe(401)
    })

    it('sets the roster: adds, removes, keeps, and shows up on existing endpoints', async () => {
      const { alpha, beta, a1, a2, a3, a4 } = await setupRoster()

      // 推进时钟：被改动账号的 updated_at 与创建时刻（initial）必然不同，
      // 断言不再依赖真实时间的毫秒是否错开。
      now = later
      const response = await setAccounts(alpha.id, [a3.id, a1.id, a4.id])
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        accountIds: [a3.id, a1.id, a4.id],
      } satisfies SiteAccountsDto)

      // A1 名单内且已挂 alpha：完全不动（site_ids 顺序与 updated_at 保持原样）。
      expect((await accountById(a1.id)).site_ids).toEqual([alpha.id, beta.id])
      // A2 被移出；A3、A4 把 alpha 追加在原有站点之后。
      expect((await accountById(a2.id)).site_ids).toEqual([])
      expect((await accountById(a3.id)).site_ids).toEqual([alpha.id])
      expect((await accountById(a4.id)).site_ids).toEqual([beta.id, alpha.id])

      // updated_at 只落在被改动的账号上。
      const after = await listAccounts('?pageSize=100')
      const updatedAtOf = new Map(after.accounts.map((account) => [account.id, account.updated_at]))
      expect(updatedAtOf.get(a1.id)).toBe(a1.updated_at)
      expect(updatedAtOf.get(a2.id)).not.toBe(a2.updated_at)
      expect(updatedAtOf.get(a3.id)).not.toBe(a3.updated_at)
      expect(updatedAtOf.get(a4.id)).not.toBe(a4.updated_at)

      // 现有接口可见：按站点筛选账号、站点列表的实时计数。
      expect(await siteMembers(alpha.id)).toEqual({ total: 3, identifiers: ['A1', 'A3', 'A4'] })
      expect(await siteMembers(beta.id)).toEqual({ total: 2, identifiers: ['A1', 'A4'] })
      const sites = await listSites()
      const countOf = (id: number) => sites.sites.find((site) => site.id === id)?.account_count
      expect(countOf(alpha.id)).toBe(3)
      expect(countOf(beta.id)).toBe(2)
    })

    it('clears the roster with an empty list and keeps other sites intact', async () => {
      const { alpha, beta, a1, a2, a4 } = await setupRoster()

      const response = await setAccounts(alpha.id, [])
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ accountIds: [] } satisfies SiteAccountsDto)

      expect((await accountById(a1.id)).site_ids).toEqual([beta.id])
      expect((await accountById(a2.id)).site_ids).toEqual([])
      expect((await accountById(a4.id)).site_ids).toEqual([beta.id])
      expect(await siteMembers(alpha.id)).toEqual({ total: 0, identifiers: [] })
      expect(await siteMembers(beta.id)).toEqual({ total: 2, identifiers: ['A1', 'A4'] })
    })

    it('is idempotent: replays succeed and no-op requests write nothing', async () => {
      const { alpha, a1, a2 } = await setupRoster()

      // 推进时钟：本用例后续若发生任何写入，updated_at 都会带上 later，
      // 使下面「updated_at 不动」的断言真实有效（否则冻结时钟下写入也无从分辨）。
      now = later
      // 名单已是当前状态：幂等成功，不产生任何写入（updated_at 全部不动）。
      const noop = await setAccounts(alpha.id, [a1.id, a2.id])
      expect(noop.status).toBe(200)
      expect(await noop.json()).toEqual({ accountIds: [a1.id, a2.id] } satisfies SiteAccountsDto)
      const afterNoop = await listAccounts('?pageSize=100')
      const updatedAtOf = new Map(afterNoop.accounts.map((a) => [a.id, a.updated_at]))
      for (const account of [a1, a2]) {
        expect(updatedAtOf.get(account.id)).toBe(account.updated_at)
      }

      // 收窄名单后重放同一请求：结果相同，名单内账号的 updated_at 不再变化。
      const first = await setAccounts(alpha.id, [a1.id])
      expect(first.status).toBe(200)
      expect(await first.json()).toEqual({ accountIds: [a1.id] } satisfies SiteAccountsDto)
      const afterFirst = await accountById(a1.id)

      const replay = await setAccounts(alpha.id, [a1.id])
      expect(replay.status).toBe(200)
      expect(await replay.json()).toEqual({ accountIds: [a1.id] } satisfies SiteAccountsDto)
      expect((await accountById(a1.id)).updated_at).toBe(afterFirst.updated_at)
      expect((await accountById(a2.id)).site_ids).toEqual([])
    })

    it('dedupes the roster preserving first-seen order', async () => {
      const { alpha, a1, a3 } = await setupRoster()

      const response = await setAccounts(alpha.id, [a3.id, a3.id, a1.id, a3.id])
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        accountIds: [a3.id, a1.id],
      } satisfies SiteAccountsDto)
      expect(await siteMembers(alpha.id)).toEqual({ total: 2, identifiers: ['A1', 'A3'] })

      // 重复元素折叠后不超过上限的超长列表照常设置。
      const repeated = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS + 1 }, () => a1.id)
      const repeatedResponse = await setAccounts(alpha.id, repeated)
      expect(repeatedResponse.status).toBe(200)
      expect(await repeatedResponse.json()).toEqual({
        accountIds: [a1.id],
      } satisfies SiteAccountsDto)
    })

    it('rejects invalid payloads with 400 and writes nothing', async () => {
      const { alpha } = await setupRoster()
      const before = await listAccounts('?pageSize=100')

      // 缺字段、非数组、null 请求体。
      const put = (body: unknown) =>
        send(app, `/api/sites/${alpha.id}/accounts`, { method: 'PUT', body }, cookie)
      expect((await put({})).status).toBe(400)
      expect((await put({ account_ids: 'nope' })).status).toBe(400)
      expect((await put(null)).status).toBe(400)
      // 编号必须是正整数：负数、零、小数、字符串、null。
      for (const bad of [-1, 0, 1.5, '1', null]) {
        const response = await setAccounts(alpha.id, [bad])
        expect(response.status, JSON.stringify(bad)).toBe(400)
        expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
      }
      // 去重后仍超过上限拒绝。
      const oversized = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS + 1 }, (_, index) => index + 1)
      expect((await setAccounts(alpha.id, oversized)).status).toBe(400)

      // 失败的请求一行都没写：账号记录（含 updated_at）与名单保持原样。
      const after = await listAccounts('?pageSize=100')
      expect(after).toEqual(before)
      expect(await siteMembers(alpha.id)).toEqual({ total: 2, identifiers: ['A1', 'A2'] })
    })

    it('rejects unknown accounts with 400 and writes nothing', async () => {
      const { alpha, a1 } = await setupRoster()
      const before = await listAccounts('?pageSize=100')

      const response = await setAccounts(alpha.id, [a1.id, 99999])
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'invalid_input',
        details: [{ path: 'account_ids', message: '所选账号不存在' }],
      })
      const after = await listAccounts('?pageSize=100')
      expect(after).toEqual(before)
    })

    it('rejects accounts at the 100-site limit unless already on the site, naming the account', async () => {
      const alpha = await createSite('alpha')
      // 规模造数直接写库：再补 100 个站点，与 alpha 一起共 101 条。
      for (let index = 1; index <= 100; index += 1) {
        await fixture.db.run(
          'INSERT INTO sites (name, url, category, icon_url, notes, is_active) VALUES (?, ?, NULL, NULL, NULL, 1)',
          [`site-${String(index).padStart(3, '0')}`, `https://site-${index}.example`],
        )
      }
      const siteIds = (
        await fixture.db.all<{ id: number }>('SELECT id FROM sites ORDER BY id')
      ).map((row) => row.id)
      const withoutAlpha = siteIds.filter((id) => id !== alpha.id)
      expect(withoutAlpha).toHaveLength(100)

      // 挂满 100 个站点的账号：再添加任何站点都会超限。
      const full = await createAccount('full', withoutAlpha)
      expect(full.site_ids).toHaveLength(100)
      // 挂 99 个的账号：正好还能再加一个。
      const edge = await createAccount('edge', withoutAlpha.slice(0, 99))

      // 超限账号在名单里：整份请求 400、一行不写、明细指名账号。
      const blocked = await setAccounts(alpha.id, [full.id])
      expect(blocked.status).toBe(400)
      const body = (await blocked.json()) as {
        error: string
        details?: { path: string; message: string }[]
      }
      expect(body.error).toBe('invalid_input')
      expect(body.details?.[0]?.path).toBe('account_ids')
      expect(body.details?.[0]?.message).toContain('full')
      expect(body.details?.[0]?.message).toContain('100')
      expect((await accountById(full.id)).site_ids).toHaveLength(100)
      expect((await siteMembers(alpha.id)).total).toBe(0)

      // 99 站点的账号加满到 100：新站点追加在末尾，原有顺序保持。
      const accepted = await setAccounts(alpha.id, [edge.id])
      expect(accepted.status).toBe(200)
      const edgeAfter = await accountById(edge.id)
      expect(edgeAfter.site_ids).toHaveLength(100)
      expect(edgeAfter.site_ids.at(-1)).toBe(alpha.id)

      // 混入超限账号时整份 400：已加满的 edge 不受影响（一行不写）。
      const blockedAgain = await setAccounts(alpha.id, [full.id, edge.id])
      expect(blockedAgain.status).toBe(400)
      expect((await accountById(edge.id)).site_ids).toEqual(edgeAfter.site_ids)

      // 已挂该站点的账号即使满 100 也能留在名单里（没有添加动作，不算超限）。
      const keep = await setAccounts(alpha.id, [edge.id])
      expect(keep.status).toBe(200)
      expect(await keep.json()).toEqual({ accountIds: [edge.id] } satisfies SiteAccountsDto)
      expect((await accountById(edge.id)).site_ids).toEqual(edgeAfter.site_ids)
    })

    it('returns 404 for a missing site and 400 for an invalid site id', async () => {
      const { alpha } = await setupRoster()

      const missing = await setAccounts(99999, [])
      expect(missing.status).toBe(404)
      expect(((await missing.json()) as { error: string }).error).toBe('not_found')
      for (const raw of ['0', 'abc', '1.5']) {
        const response = await setAccounts(raw, [])
        expect(response.status, raw).toBe(400)
        expect(((await response.json()) as { error: string }).error).toBe('invalid_id')
      }
      // alpha 的名单不受失败请求影响。
      expect((await siteMembers(alpha.id)).total).toBe(2)
    })

    it('converges when the add statement fails after the remove statement', async () => {
      const { alpha, beta, a1, a2, a3 } = await setupRoster()

      // 包一层共享 Database：添加语句（json_insert）第一次执行时抛错，
      // 确定性复现两条语句之间失败；写入可能经 run 或 all 通道（RETURNING），
      // 两个通道都拦截，其余语句原样透传。
      let armed = true
      let intercepted = false
      const maybeFail = (sql: string) => {
        if (!armed || !sql.includes('json_insert')) return
        armed = false
        intercepted = true
        throw new Error('simulated failure between the two statements')
      }
      const proxy: Database = {
        run: async (sql, parameters) => {
          maybeFail(sql)
          return fixture.db.run(sql, parameters)
        },
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          maybeFail(sql)
          return fixture.db.all<T>(sql, parameters)
        },
      }
      const sabotagedApp = createApp({ db: proxy, secureCookies: false, setupToken })

      const first = await send(
        sabotagedApp,
        `/api/sites/${alpha.id}/accounts`,
        { method: 'PUT', body: { account_ids: [a3.id, a1.id] } },
        cookie,
      )
      expect(first.status).toBe(500)
      expect(intercepted).toBe(true)

      // 中间状态：移除已生效（A2 已被移出、alpha 还在 A1 上），添加还没生效（A3 未挂上）。
      expect((await accountById(a1.id)).site_ids).toEqual([alpha.id, beta.id])
      expect((await accountById(a2.id)).site_ids).toEqual([])
      expect((await accountById(a3.id)).site_ids).toEqual([])

      // 重放同一请求：两条语句都按集合条件幂等，收敛到正确结果。
      const retry = await setAccounts(alpha.id, [a3.id, a1.id])
      expect(retry.status).toBe(200)
      expect(await retry.json()).toEqual({ accountIds: [a3.id, a1.id] } satisfies SiteAccountsDto)
      expect((await accountById(a1.id)).site_ids).toEqual([alpha.id, beta.id])
      expect((await accountById(a2.id)).site_ids).toEqual([])
      expect((await accountById(a3.id)).site_ids).toEqual([alpha.id])
    })

    it('rejects without dangling writes when the site disappears before the statements run', async () => {
      const { alpha, beta, a1, a2, a3 } = await setupRoster()

      // 包一层共享 Database：名单写入的第一条语句执行前删掉该站点，
      // 确定性复现「预检查通过、写入时站点已被并发删除」的时序；写入可能经
      // run 或 all 通道（RETURNING），两个通道都拦截。
      let armed = true
      let intercepted = false
      const maybeDeleteSite = async (sql: string) => {
        if (!armed || !sql.includes('UPDATE accounts')) return
        armed = false
        intercepted = true
        await fixture.db.run('DELETE FROM sites WHERE id = ?', [alpha.id])
      }
      const proxy: Database = {
        run: async (sql, parameters) => {
          await maybeDeleteSite(sql)
          return fixture.db.run(sql, parameters)
        },
        all: async <T>(sql: string, parameters?: SqlValue[]) => {
          await maybeDeleteSite(sql)
          return fixture.db.all<T>(sql, parameters)
        },
      }
      const sabotagedApp = createApp({ db: proxy, secureCookies: false, setupToken })

      const response = await send(
        sabotagedApp,
        `/api/sites/${alpha.id}/accounts`,
        { method: 'PUT', body: { account_ids: [a1.id, a3.id] } },
        cookie,
      )
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
      expect(intercepted).toBe(true)

      // 没有悬空编号：删除触发器把该站点从账号 site_ids 里清掉，添加语句的
      // 站点存在门槛拦下写入，任何账号都不挂这个编号。
      expect((await accountById(a1.id)).site_ids).toEqual([beta.id])
      expect((await accountById(a2.id)).site_ids).toEqual([])
      expect((await accountById(a3.id)).site_ids).toEqual([])
    })
  })
}
