import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { SITE_BATCH_DELETE_MAX_JSON_BYTES } from '../../src/modules/sites/service.js'
import type {
  SiteBatchDeleteResultDto,
  SiteCategoriesDto,
  SiteFavoritesDto,
  SiteListDto,
} from '@loom/contracts/sites'
import { SITE_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/sites'
import {
  applyFixtureMigrations,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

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

/** 新建站点并断言成功；测试数据都通过真实接口写入。 */
const createSite = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: { name: string; url: string; category?: string | null; notes?: string | null },
) => {
  const created = await post(app, '/api/sites', body, cookie)
  expect(created.status).toBe(201)
  return (await created.json()) as { id: number; name: string; url: string }
}

/** 批量删除请求：目标条目带 id 与发起时的名称、网址快照。 */
const batchDelete = (
  app: ReturnType<typeof createApp>,
  cookie: string,
  siteIds: { id: number; name: string; url: string }[],
) => post(app, '/api/sites/batch-delete', { siteIds }, cookie)

/** 列出站点名称集合，便于断言删除结果。 */
const listSiteNames = async (app: ReturnType<typeof createApp>, cookie: string) => {
  const response = await send(app, '/api/sites?pageSize=100', {}, cookie)
  expect(response.status).toBe(200)
  const body = (await response.json()) as SiteListDto
  return body.sites.map((site) => site.name)
}

/** 读取站点总数（取 1 条只为拿 total），用于断言批量删除前后数据未动。 */
const totalSites = async (app: ReturnType<typeof createApp>, cookie: string) => {
  const response = await send(app, '/api/sites?pageSize=1', {}, cookie)
  expect(response.status).toBe(200)
  return ((await response.json()) as SiteListDto).total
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

    it('requires authentication', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app } = setup

      const response = await post(app, '/api/sites/batch-delete', {
        siteIds: [{ id: 1, name: 'x', url: 'https://x.example' }],
      })
      expect(response.status).toBe(401)
    })

    it('rejects an empty, malformed, duplicated or oversized list with 400', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 非法 JSON 与缺失字段。
      expect((await post(app, '/api/sites/batch-delete', null, cookie)).status).toBe(400)
      expect((await post(app, '/api/sites/batch-delete', {}, cookie)).status).toBe(400)
      // 空列表。
      expect((await batchDelete(app, cookie, [])).status).toBe(400)
      // id 必须是正整数：零、负数、小数、字符串都拒绝。
      for (const id of [0, -1, 1.5, '1']) {
        const response = await batchDelete(app, cookie, [
          { id: id as number, name: 'x', url: 'https://x.example' },
        ])
        expect(response.status).toBe(400)
      }
      // 快照缺失。
      expect(
        (await post(app, '/api/sites/batch-delete', { siteIds: [{ id: 1 }] }, cookie)).status,
      ).toBe(400)
      // 重复条目拒绝，不静默去重。
      expect(
        (
          await batchDelete(app, cookie, [
            { id: 1, name: 'x', url: 'https://x.example' },
            { id: 1, name: 'x', url: 'https://x.example' },
          ])
        ).status,
      ).toBe(400)
      // 超过单次上限拒绝（前端明确提示，禁止静默截断）。
      const oversized = Array.from({ length: SITE_BATCH_DELETE_MAX_ITEMS + 1 }, (_, index) => ({
        id: index + 1,
        name: `site-${index + 1}`,
        url: `https://site-${index + 1}.example`,
      }))
      expect((await batchDelete(app, cookie, oversized)).status).toBe(400)
    })

    it('deletes the whole batch atomically and keeps unselected sites, favorites and categories consistent', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 未勾选的一条：批量删除后应保留。
      await createSite(app, cookie, { name: 'kept', url: 'https://kept.example' })
      const a = await createSite(app, cookie, {
        name: 'alpha',
        url: 'https://alpha.example',
        category: '工具',
      })
      const b = await createSite(app, cookie, {
        name: 'Beta',
        url: 'https://beta.example',
        category: '工具',
      })
      const c = await createSite(app, cookie, {
        name: 'gamma',
        url: 'https://gamma.example',
        category: '博客',
      })
      // 把其中两条加入常用：批量删除后常用列表不再包含它们。
      for (const target of [a, c]) {
        const favoriteResponse = await send(
          app,
          `/api/sites/${target.id}/favorite`,
          { method: 'PUT' },
          cookie,
        )
        expect(favoriteResponse.status).toBe(200)
      }

      const response = await batchDelete(app, cookie, [
        { id: a.id, name: a.name, url: a.url },
        { id: b.id, name: b.name, url: b.url },
        { id: c.id, name: c.name, url: c.url },
      ])
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ deletedCount: 3 } satisfies SiteBatchDeleteResultDto)

      // 三条全部消失，未勾选的一条保留。
      expect(await listSiteNames(app, cookie)).toEqual(['kept'])

      // 分类计数随行更新：删空的「工具」从列表消失，「博客」也不再出现。
      const categoriesResponse = await send(app, '/api/site-categories', {}, cookie)
      const categories = (await categoriesResponse.json()) as SiteCategoriesDto
      expect(categories.categories).toEqual([])

      // 常用列表随行清空。
      const favoritesResponse = await send(app, '/api/site-favorites', {}, cookie)
      const favorites = (await favoritesResponse.json()) as SiteFavoritesDto
      expect(favorites.siteIds).toEqual([])
    })

    it('supports a cross-page batch of more than 100 sites in one request', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 120 条数据（超过单页上限 100）：规模造数直接写库，删除仍走真实接口。
      for (let index = 1; index <= 120; index += 1) {
        await setup.fixture.db.run(
          'INSERT INTO sites (name, url, category, icon_url, notes, is_active) VALUES (?, ?, NULL, NULL, NULL, 1)',
          [`site-${String(index).padStart(3, '0')}`, `https://site-${index}.example`],
        )
      }
      const targets = Array.from({ length: 110 }, (_, index) => ({
        id: index + 1,
        name: `site-${String(index + 1).padStart(3, '0')}`,
        url: `https://site-${index + 1}.example`,
      }))
      const response = await batchDelete(app, cookie, targets)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ deletedCount: 110 })

      const names = await listSiteNames(app, cookie)
      expect(names).toEqual(
        Array.from({ length: 10 }, (_, index) => `site-${String(index + 111).padStart(3, '0')}`),
      )
    })

    it('deletes nothing when one target is already gone and reports a conflict', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const a = await createSite(app, cookie, { name: 'alpha', url: 'https://alpha.example' })
      const b = await createSite(app, cookie, { name: 'beta', url: 'https://beta.example' })
      const victim = await createSite(app, cookie, {
        name: 'victim',
        url: 'https://victim.example',
      })
      // 第三条在确认后被单独删除：批量请求的快照已过期。
      const singleDelete = await send(app, `/api/sites/${victim.id}`, { method: 'DELETE' }, cookie)
      expect(singleDelete.status).toBe(204)

      const response = await batchDelete(app, cookie, [
        { id: a.id, name: a.name, url: a.url },
        { id: victim.id, name: victim.name, url: victim.url },
        { id: b.id, name: b.name, url: b.url },
      ])
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: string }).error).toBe('batch_conflict')
      // 整批不删：零部分删除。
      expect(await listSiteNames(app, cookie)).toEqual(['alpha', 'beta'])
    })

    it('deletes nothing when a snapshot no longer matches after a rename or url change', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const renamed = await createSite(app, cookie, {
        name: 'before-rename',
        url: 'https://a.example',
      })
      const movedUrl = await createSite(app, cookie, {
        name: 'same-name',
        url: 'https://b.example/old',
      })
      const bystander = await createSite(app, cookie, {
        name: 'bystander',
        url: 'https://c.example',
      })

      // 名称被改名、网址被修改（PATCH 返回 200）。
      const renameResponse = await send(
        app,
        `/api/sites/${renamed.id}`,
        { method: 'PATCH', body: { name: 'after-rename' } },
        cookie,
      )
      expect(renameResponse.status).toBe(200)
      const urlResponse = await send(
        app,
        `/api/sites/${movedUrl.id}`,
        { method: 'PATCH', body: { url: 'https://b.example/new' } },
        cookie,
      )
      expect(urlResponse.status).toBe(200)

      // 按确认时的快照发起批量删除：两条身份已变化，整批不删。
      const response = await batchDelete(app, cookie, [
        { id: renamed.id, name: 'before-rename', url: 'https://a.example' },
        { id: movedUrl.id, name: 'same-name', url: 'https://b.example/old' },
        { id: bystander.id, name: bystander.name, url: bystander.url },
      ])
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: string }).error).toBe('batch_conflict')
      expect(await listSiteNames(app, cookie)).toEqual(['after-rename', 'bystander', 'same-name'])
    })

    it('treats a case-only rename as a changed identity', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await createSite(app, cookie, { name: 'MySite', url: 'https://x.example' })
      const patchResponse = await send(
        app,
        `/api/sites/${created.id}`,
        { method: 'PATCH', body: { name: 'mysite' } },
        cookie,
      )
      expect(patchResponse.status).toBe(200)

      // 名称列是 NOCASE，但快照核对必须区分大小写：仅大小写不同也算身份变化，整批不删。
      const response = await batchDelete(app, cookie, [
        { id: created.id, name: 'MySite', url: 'https://x.example' },
      ])
      expect(response.status).toBe(409)
      expect(await listSiteNames(app, cookie)).toEqual(['mysite'])
    })

    it('is idempotent-free: the same batch cannot be replayed after success', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await createSite(app, cookie, { name: 'once', url: 'https://once.example' })
      const first = await batchDelete(app, cookie, [
        { id: created.id, name: created.name, url: created.url },
      ])
      expect(first.status).toBe(200)
      // 记录已删：同样的请求再次到达时快照对应的记录不存在，整批不删并返回 409。
      const replay = await batchDelete(app, cookie, [
        { id: created.id, name: created.name, url: created.url },
      ])
      expect(replay.status).toBe(409)
    })

    it('rejects a payload just over the JSON byte budget with batch_too_large and accepts the same size just below it', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 1000 条同长网址的快照：网址每加 1 个字符，整份 JSON 恰好多 1000 字节。
      // 以基准长度测出每条字节数后线性外推，直接落到预算的前一格与后一格。
      const targetsWith = (url: string) =>
        Array.from({ length: SITE_BATCH_DELETE_MAX_ITEMS }, (_, index) => ({
          id: index + 1,
          name: `site-${String(index + 1).padStart(4, '0')}`,
          url,
        }))
      const jsonBytes = (targets: { id: number; name: string; url: string }[]) =>
        new TextEncoder().encode(JSON.stringify(targets)).length
      const urlAt = (length: number) => `https://${'a'.repeat(length)}.example`
      const base = jsonBytes(targetsWith(urlAt(1000)))
      const under = 1000 + Math.floor((SITE_BATCH_DELETE_MAX_JSON_BYTES - base) / 1000)
      const over = under + 1
      // 边界载荷必须先通过契约校验（网址最多 2000 字符）才会走到字节门槛。
      expect(urlAt(under).length).toBeLessThanOrEqual(2000)
      expect(jsonBytes(targetsWith(urlAt(under)))).toBeLessThanOrEqual(
        SITE_BATCH_DELETE_MAX_JSON_BYTES,
      )
      expect(jsonBytes(targetsWith(urlAt(over)))).toBeGreaterThan(SITE_BATCH_DELETE_MAX_JSON_BYTES)

      // 造满 1000 条与「低于预算」载荷一致的记录；分块多行插入，绑定参数
      // 保持在 D1 单查询 100 个之内。
      const storedUrl = urlAt(under)
      const chunkSize = 20
      for (let start = 0; start < SITE_BATCH_DELETE_MAX_ITEMS; start += chunkSize) {
        const rows = Array.from({ length: chunkSize }, () => '(?, ?, NULL, NULL, NULL, 1)').join(
          ', ',
        )
        const values: string[] = []
        for (let index = start; index < start + chunkSize; index += 1) {
          values.push(`site-${String(index + 1).padStart(4, '0')}`, storedUrl)
        }
        await setup.fixture.db.run(
          `INSERT INTO sites (name, url, category, icon_url, notes, is_active) VALUES ${rows}`,
          values,
        )
      }

      // 高于预算一格：绑定前拦截，返回 400 + batch_too_large，一行未删。
      const overResponse = await batchDelete(app, cookie, targetsWith(urlAt(over)))
      expect(overResponse.status).toBe(400)
      expect(((await overResponse.json()) as { error: string }).error).toBe('batch_too_large')
      expect(await totalSites(app, cookie)).toBe(SITE_BATCH_DELETE_MAX_ITEMS)

      // 低于预算一格：同样的 1000 条整批删除成功，证明边界之下的语句可以执行。
      const underResponse = await batchDelete(app, cookie, targetsWith(storedUrl))
      expect(underResponse.status).toBe(200)
      expect(await underResponse.json()).toEqual({
        deletedCount: SITE_BATCH_DELETE_MAX_ITEMS,
      } satisfies SiteBatchDeleteResultDto)
      expect(await totalSites(app, cookie)).toBe(0)
    })
  })
}
