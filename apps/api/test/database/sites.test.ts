import { afterEach, describe, expect, it } from 'vitest'
import { sites } from '@loom/database/sites'
import { createApp } from '../../src/app.js'
import type {
  SiteCategoriesDto,
  SiteFavoritesDto,
  SiteListDto,
  SiteRecord,
} from '@loom/contracts/sites'
import { SITE_FAVORITE_ORDER_MAX_ITEMS, siteFavoriteOrderSchema } from '@loom/contracts/sites'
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

/** 新建站点并断言成功；常规用例的数据都通过真实接口写入。 */
const createSite = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: {
    name: string
    url: string
    category?: string | null
    icon_url?: string | null
    notes?: string | null
  },
) => {
  const created = await post(app, '/api/sites', body, cookie)
  expect(created.status).toBe(201)
  return (await created.json()) as SiteRecord
}

/** 请求站点列表并断言 200；查询参数统一交给 URLSearchParams 编码。 */
const listSites = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  params: Record<string, string | number> = {},
) => {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  const queryString = query.toString()
  const response = await send(app, `/api/sites${queryString ? `?${queryString}` : ''}`, {}, cookie)
  expect(response.status).toBe(200)
  return (await response.json()) as SiteListDto
}

/** 修改站点并断言成功。 */
const patchSite = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  id: number,
  body: Record<string, unknown>,
) => {
  const response = await send(app, `/api/sites/${id}`, { method: 'PATCH', body }, cookie)
  expect(response.status).toBe(200)
  return (await response.json()) as SiteRecord
}

/**
 * 造数专用的仓储直写，可空字段一律 null；不经 API 的校验与规范化，
 * 名称与网址须已是规范化后的形态。造数不是用例的验证目标：本地 D1
 * 每条请求约 20ms 的固定开销会把逐条 API 造数拖到超时边缘，直写省掉
 * 这笔开销；被测的请求仍走真实接口。
 */
const seedSite = (repo: ReturnType<typeof sites>, name: string, url: string) =>
  repo.create({ name, url, category: null, icon_url: null, notes: null })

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

    it('creates, reads, updates and deletes sites through the API', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 请求体里带 is_active 也不生效：新建一律启用。
      const created = await post(
        app,
        '/api/sites',
        {
          name: '  示例站点  ',
          url: '  https://example.com  ',
          category: '  开发  ',
          icon_url: 'https://example.com/favicon.ico',
          notes: '备注',
          is_active: false,
        },
        cookie,
      )
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as SiteRecord
      expect(createdBody).toEqual({
        id: 1,
        name: '示例站点',
        url: 'https://example.com',
        category: '开发',
        icon_url: 'https://example.com/favicon.ico',
        notes: '备注',
        is_active: true,
      })

      // 列表里能读到同一条记录；列表项带实时统计的账号数量（新建时为 0）。
      const list = await listSites(app, cookie)
      expect(list.total).toBe(1)
      expect(list.sites).toEqual([{ ...createdBody, account_count: 0 }])
      expect(list.page).toBe(1)
      expect(list.pageSize).toBe(20)

      // 停用后再启用，接口返回布尔值。
      const deactivated = await patchSite(app, cookie, createdBody.id, { is_active: false })
      expect(deactivated.is_active).toBe(false)
      const reactivated = await patchSite(app, cookie, createdBody.id, { is_active: true })
      expect(reactivated.is_active).toBe(true)

      // 删除成功返回 204，之后再删返回 404。
      const removed = await send(app, `/api/sites/${createdBody.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      const removedAgain = await send(
        app,
        `/api/sites/${createdBody.id}`,
        { method: 'DELETE' },
        cookie,
      )
      expect(removedAgain.status).toBe(404)
      const empty = await listSites(app, cookie)
      expect(empty).toMatchObject({ sites: [], total: 0 })
    })

    it('guards every site route with 401 when unauthenticated', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app } = setup

      const unauthenticatedGet = await send(app, '/api/sites')
      expect(unauthenticatedGet.status).toBe(401)
      const unauthenticatedPost = await post(app, '/api/sites', {
        name: 'x',
        url: 'https://x.example',
      })
      expect(unauthenticatedPost.status).toBe(401)
      const unauthenticatedPatch = await send(app, '/api/sites/1', {
        method: 'PATCH',
        body: { name: 'x' },
      })
      expect(unauthenticatedPatch.status).toBe(401)
      const unauthenticatedDelete = await send(app, '/api/sites/1', { method: 'DELETE' })
      expect(unauthenticatedDelete.status).toBe(401)
      const unauthenticatedCategories = await send(app, '/api/site-categories')
      expect(unauthenticatedCategories.status).toBe(401)
      const unauthenticatedFavorites = await send(app, '/api/site-favorites')
      expect(unauthenticatedFavorites.status).toBe(401)
      const unauthenticatedFavoriteAdd = await send(app, '/api/sites/1/favorite', {
        method: 'PUT',
      })
      expect(unauthenticatedFavoriteAdd.status).toBe(401)
      const unauthenticatedFavoriteRemove = await send(app, '/api/sites/1/favorite', {
        method: 'DELETE',
      })
      expect(unauthenticatedFavoriteRemove.status).toBe(401)
    })

    it('rejects invalid bodies with 400 and details pointing at the field', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const invalidBodies: { body: Record<string, unknown>; path: string }[] = [
        { body: { url: 'https://x.example' }, path: 'name' },
        { body: { name: '   ', url: 'https://x.example' }, path: 'name' },
        { body: { name: 'a'.repeat(51), url: 'https://x.example' }, path: 'name' },
        { body: { name: 'x' }, path: 'url' },
        { body: { name: 'x', url: '   ' }, path: 'url' },
        { body: { name: 'x', url: 'javascript:alert(1)' }, path: 'url' },
        { body: { name: 'x', url: 'ftp://x.example' }, path: 'url' },
        { body: { name: 'x', url: 'x.example' }, path: 'url' },
        {
          body: { name: 'x', url: 'https://x.example', category: 'a'.repeat(21) },
          path: 'category',
        },
        { body: { name: 'x', url: 'https://x.example', notes: 'a'.repeat(2001) }, path: 'notes' },
        { body: { name: 'x', url: 'https://x.example', icon_url: 'not-a-url' }, path: 'icon_url' },
      ]
      for (const { body, path } of invalidBodies) {
        const response = await post(app, '/api/sites', body, cookie)
        expect(response.status, JSON.stringify(body)).toBe(400)
        const error = (await response.json()) as {
          error: string
          details?: { path: string; message: string }[]
        }
        expect(error.error).toBe('invalid_input')
        expect(
          error.details?.some((issue) => issue.path === path),
          JSON.stringify(error),
        ).toBe(true)
      }

      // 空的修改请求体返回 400。
      const emptyPatch = await send(app, '/api/sites/1', { method: 'PATCH', body: {} }, cookie)
      expect(emptyPatch.status).toBe(400)
      const emptyPatchError = (await emptyPatch.json()) as {
        details?: { path: string; message: string }[]
      }
      expect(emptyPatchError.details?.length).toBeGreaterThan(0)
    })

    it('accepts self-hosted, IDN and mixed-case urls and saves them as typed', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // url 与 icon_url 共用同一套规则：localhost、内网 IP、IPv6、短主机名、
      // 中文域名与大小写混合的协议都必须能存，且保存原样（只去首尾空格）。
      const accepted = [
        'http://localhost:3000',
        'http://192.168.1.10:8080/admin',
        'http://[::1]:8080/',
        'http://nas',
        'https://例子.中国/',
        'HTTP://EXAMPLE.COM/p',
      ]
      for (const [index, url] of accepted.entries()) {
        const site = await createSite(app, cookie, {
          name: `accept-${index}`,
          url,
          icon_url: url,
        })
        expect(site.url, url).toBe(url)
        expect(site.icon_url, url).toBe(url)
      }

      // 修改时同样接受并原样保存。
      const patched = await patchSite(app, cookie, 1, {
        url: 'HTTP://Nas.local:5000/admin',
        icon_url: 'https://例子.中国/favicon.ico',
      })
      expect(patched.url).toBe('HTTP://Nas.local:5000/admin')
      expect(patched.icon_url).toBe('https://例子.中国/favicon.ico')
    })

    it('rejects protocol-less or non-http urls with 400 for url and icon_url', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const rejected = [
        'http:example.com',
        'example.com',
        'https://',
        'javascript:alert(1)',
        'ftp://x.example',
      ]
      for (const [index, url] of rejected.entries()) {
        // 作为 url 时返回 400 且 details 指向 url。
        const asUrl = await post(app, '/api/sites', { name: `reject-${index}`, url }, cookie)
        expect(asUrl.status, url).toBe(400)
        const urlError = (await asUrl.json()) as { details?: { path: string }[] }
        expect(
          urlError.details?.some((issue) => issue.path === 'url'),
          url,
        ).toBe(true)

        // 作为 icon_url 时同样返回 400 且 details 指向 icon_url。
        const asIcon = await post(
          app,
          '/api/sites',
          { name: `reject-${index}`, url: 'https://ok.example', icon_url: url },
          cookie,
        )
        expect(asIcon.status, url).toBe(400)
        const iconError = (await asIcon.json()) as { details?: { path: string }[] }
        expect(
          iconError.details?.some((issue) => issue.path === 'icon_url'),
          url,
        ).toBe(true)
      }
    })

    it('trims the name and rejects duplicates regardless of ASCII case', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 名称去首尾空格后保存。
      const first = await createSite(app, cookie, {
        name: '  Example Site  ',
        url: 'https://first.example',
      })
      expect(first.name).toBe('Example Site')

      // 完全相同与只有大小写不同（NOCASE）都算重复，返回 409。
      for (const duplicate of ['Example Site', 'example site', 'EXAMPLE SITE']) {
        const conflict = await post(
          app,
          '/api/sites',
          { name: duplicate, url: 'https://other.example' },
          cookie,
        )
        expect(conflict.status, duplicate).toBe(409)
        expect(((await conflict.json()) as { error: string }).error).toBe('duplicate_name')
      }

      // 改成已有名称同样 409。
      const second = await createSite(app, cookie, {
        name: 'Another Site',
        url: 'https://second.example',
      })
      const renameConflict = await send(
        app,
        `/api/sites/${second.id}`,
        { method: 'PATCH', body: { name: 'example site' } },
        cookie,
      )
      expect(renameConflict.status).toBe(409)

      // 改成自己原来的名称不算重复（大小写不同的写法也允许）。
      const renameSelf = await patchSite(app, cookie, second.id, { name: 'another site' })
      expect(renameSelf.name).toBe('another site')
    })

    it('patches with absent-keeps, null-clears and boolean toggle semantics', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const site = await createSite(app, cookie, {
        name: '原名称',
        url: 'https://origin.example',
        category: '原分类',
        icon_url: 'https://origin.example/icon.ico',
        notes: '原备注',
      })

      // 不带的字段保持不变；带的字段更新。
      const renamed = await patchSite(app, cookie, site.id, { name: '新名称' })
      expect(renamed).toEqual({
        id: site.id,
        name: '新名称',
        url: 'https://origin.example',
        category: '原分类',
        icon_url: 'https://origin.example/icon.ico',
        notes: '原备注',
        is_active: true,
      })

      // 传 null 清空分类、图标地址和备注；url 传 null 返回 400 且 details 指向 url。
      const cleared = await patchSite(app, cookie, site.id, {
        category: null,
        icon_url: null,
        notes: null,
      })
      expect(cleared).toEqual({
        id: site.id,
        name: '新名称',
        url: 'https://origin.example',
        category: null,
        icon_url: null,
        notes: null,
        is_active: true,
      })
      const urlNull = await send(
        app,
        `/api/sites/${site.id}`,
        { method: 'PATCH', body: { url: null } },
        cookie,
      )
      expect(urlNull.status).toBe(400)
      const urlNullError = (await urlNull.json()) as {
        details?: { path: string }[]
      }
      expect(urlNullError.details?.some((issue) => issue.path === 'url')).toBe(true)
      // 清空操作已生效，未回滚。
      const afterNull = await listSites(app, cookie, { q: 'origin.example' })
      expect(afterNull.sites[0].notes).toBeNull()

      // is_active 在 true 和 false 之间切换。
      const off = await patchSite(app, cookie, site.id, { is_active: false })
      expect(off.is_active).toBe(false)
      const on = await patchSite(app, cookie, site.id, { is_active: true })
      expect(on.is_active).toBe(true)
    })

    it('searches name, url and notes with ASCII case folding and literal substring matching', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createSite(app, cookie, { name: 'Alpha 站点', url: 'https://alpha.example' })
      await createSite(app, cookie, { name: 'needle', url: 'https://needle.example' })
      await createSite(app, cookie, {
        name: 'in-notes',
        url: 'https://plain.example',
        notes: '藏有关键词 Notes',
      })
      await createSite(app, cookie, { name: 'percent', url: 'https://percent.example/a%b' })
      await createSite(app, cookie, { name: 'percent-control', url: 'https://percent.example/axb' })
      await createSite(app, cookie, { name: 'under', url: 'https://under.example/foo_bar' })
      await createSite(app, cookie, { name: 'under-control', url: 'https://under.example/fooXbar' })

      const namesFor = async (q: string) =>
        (await listSites(app, cookie, { q })).sites.map((site) => site.name)

      // 名称、网址、备注都参与匹配，英文不区分大小写，中文能搜到。
      expect(await namesFor('alpha')).toEqual(['Alpha 站点'])
      expect(await namesFor('站点')).toEqual(['Alpha 站点'])
      expect(await namesFor('NEEDLE.example')).toEqual(['needle'])
      // 「关键词」只出现在备注里，命中即证明备注参与匹配。
      expect(await namesFor('关键词')).toEqual(['in-notes'])

      // 按字面子串匹配：% 与 _ 按字面匹配，不当作通配符。
      expect(await namesFor('a%b')).toEqual(['percent'])
      expect(await namesFor('foo_bar')).toEqual(['under'])

      // 全空白关键词视为未提供。
      const all = await listSites(app, cookie, { q: '   ' })
      expect(all.total).toBe(7)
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

        const create = (name: string, notes: string, category: string) =>
          createSite(app, cookie, {
            name,
            url: `https://${name}.example`,
            category,
            notes,
          })

        await create('s1', a48, 'dev')
        await create('s2', a49, 'dev')
        const s3 = await create('s3', a50, 'ops')
        await patchSite(app, cookie, s3.id, { is_active: false })
        await create('s4', c100, 'dev')
        await create('s5', percent25, 'dev')
        await create('s6', 'x'.repeat(25), 'dev')
        await create('s7', 'Foo_Bar', 'dev')
        await create('s8', 'FooXBar', 'dev')
        await create('s9', 'path\\to', 'dev')
        await create('s10', 'pathto', 'dev')

        const search = async (params: Record<string, string | number>) => {
          const query = new URLSearchParams()
          for (const [key, value] of Object.entries(params)) query.set(key, String(value))
          const response = await send(app, `/api/sites?${query.toString()}`, {}, cookie)
          const body = await response.text()
          expect(response.status, `params=${JSON.stringify(params)} body=${body}`).toBe(200)
          return JSON.parse(body) as SiteListDto
        }
        const namesFor = async (params: Record<string, string | number>) =>
          (await search(params)).sites.map((site) => site.name)

        expect(await namesFor({ q: a48 })).toEqual(['s1', 's2', 's3'])
        expect(await namesFor({ q: a49 })).toEqual(['s2', 's3'])
        expect(await namesFor({ q: a50 })).toEqual(['s3'])
        expect(await namesFor({ q: c100 })).toEqual(['s4'])
        expect(await namesFor({ q: a48.toUpperCase() })).toEqual(['s1', 's2', 's3'])
        expect(await namesFor({ q: 'missing' })).toEqual([])

        expect(await namesFor({ q: percent25 })).toEqual(['s5'])
        expect(await namesFor({ q: '_' })).toEqual(['s7'])
        expect(await namesFor({ q: '\\' })).toEqual(['s9'])
        expect(await namesFor({ q: 'foo_bar' })).toEqual(['s7'])
        expect(await namesFor({ q: 'FOO_BAR' })).toEqual(['s7'])
        expect(await namesFor({ q: 'path\\to' })).toEqual(['s9'])
        expect(await namesFor({ q: 'PATH\\TO' })).toEqual(['s9'])

        const paged = await search({ q: a48, pageSize: 2, page: 2 })
        expect(paged.total).toBe(3)
        expect(paged.sites.map((site) => site.name)).toEqual(['s3'])
        const filtered = await search({
          q: a48,
          category: 'dev',
          active: 'true',
          pageSize: 1,
          page: 2,
        })
        expect(filtered.total).toBe(2)
        expect(filtered.sites.map((site) => site.name)).toEqual(['s2'])
        expect(await namesFor({ q: a50, category: 'ops', active: 'false' })).toEqual(['s3'])

        const tooLong = await send(app, `/api/sites?q=${'a'.repeat(101)}`, {}, cookie)
        expect(tooLong.status).toBe(400)
      },
      slowTestTimeout,
    )

    it('filters by category and active with the filtered total', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createSite(app, cookie, { name: 'a', url: 'https://a.example', category: '开发' })
      await createSite(app, cookie, { name: 'b', url: 'https://b.example', category: 'dev' })
      await createSite(app, cookie, { name: 'c', url: 'https://c.example', category: 'Dev' })
      await createSite(app, cookie, { name: 'd', url: 'https://d.example' })
      const inactive = await createSite(app, cookie, {
        name: 'e',
        url: 'https://e.example',
        category: '开发',
      })
      await patchSite(app, cookie, inactive.id, { is_active: false })

      // 分类精确匹配，不折叠大小写；total 是筛选后的总数。
      const cn = await listSites(app, cookie, { category: '开发' })
      expect(cn.total).toBe(2)
      expect(cn.sites.map((site) => site.name)).toEqual(['a', 'e'])
      const en = await listSites(app, cookie, { category: 'dev' })
      expect(en.total).toBe(1)
      expect(en.sites.map((site) => site.name)).toEqual(['b'])

      // active 筛选与 total 一致。
      const activeOnly = await listSites(app, cookie, { active: 'true' })
      expect(activeOnly.total).toBe(4)
      expect(activeOnly.sites.map((site) => site.name)).toEqual(['a', 'b', 'c', 'd'])
      const inactiveOnly = await listSites(app, cookie, { active: 'false' })
      expect(inactiveOnly.total).toBe(1)
      expect(inactiveOnly.sites.map((site) => site.name)).toEqual(['e'])

      // 组合筛选。
      const combined = await listSites(app, cookie, { category: '开发', active: 'false' })
      expect(combined.total).toBe(1)
      expect(combined.sites.map((site) => site.name)).toEqual(['e'])
    })

    it(
      'paginates with name order, defaults to 20 per page and rejects invalid params',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        // NOCASE 排序：插入顺序乱、大小写混合，仍按名称不区分大小写升序。
        await createSite(app, cookie, { name: 'beta', url: 'https://beta.example' })
        await createSite(app, cookie, { name: 'Alpha', url: 'https://alpha.example' })
        await createSite(app, cookie, { name: 'CHARLIE', url: 'https://charlie.example' })

        const ordered = await listSites(app, cookie)
        expect(ordered.sites.map((site) => site.name)).toEqual(['Alpha', 'beta', 'CHARLIE'])

        // 追加 51 条后共 54 条，默认每页 20 条。
        // 造数经 seedSite 直写，分页与非法参数校验仍走真实接口。
        const repo = sites(fixture.db)
        for (let i = 1; i <= 51; i += 1)
          await seedSite(repo, `page-${String(i).padStart(3, '0')}`, `https://p${i}.example`)
        const firstPage = await listSites(app, cookie)
        expect(firstPage).toMatchObject({ total: 54, page: 1, pageSize: 20 })
        expect(firstPage.sites).toHaveLength(20)
        // 排序稳定：名称升序，Alpha < beta < CHARLIE < page-001 …
        expect(firstPage.sites[0].name).toBe('Alpha')
        expect(firstPage.sites[2].name).toBe('CHARLIE')
        expect(firstPage.sites[3].name).toBe('page-001')
        expect(firstPage.sites[19].name).toBe('page-017')

        const secondPage = await listSites(app, cookie, { page: 2 })
        expect(secondPage.sites).toHaveLength(20)
        expect(secondPage.sites[0].name).toBe('page-018')

        const lastPage = await listSites(app, cookie, { page: 3 })
        expect(lastPage.sites).toHaveLength(14)
        expect(lastPage.sites[0].name).toBe('page-038')

        // 超出最后一页返回空数组，total 不变。
        const beyond = await listSites(app, cookie, { page: 4 })
        expect(beyond).toMatchObject({ sites: [], total: 54 })

        // pageSize=101、page=0、active=yes 与超长分类筛选都返回 400。
        for (const params of [
          { pageSize: 101 },
          { page: 0 },
          { active: 'yes' },
          { category: 'a'.repeat(21) },
        ]) {
          const response = await send(
            app,
            `/api/sites?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()}`,
            {},
            cookie,
          )
          expect(response.status, JSON.stringify(params)).toBe(400)
          expect(((await response.json()) as { error: string }).error).toBe('invalid_input')
        }
      },
      slowTestTimeout,
    )

    it('lists non-empty categories with counts sorted by name', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await createSite(app, cookie, { name: 'a', url: 'https://a.example', category: '开发' })
      await createSite(app, cookie, { name: 'b', url: 'https://b.example', category: 'docs' })
      await createSite(app, cookie, { name: 'c', url: 'https://c.example', category: '开发' })
      await createSite(app, cookie, { name: 'd', url: 'https://d.example' })
      // 空字符串分类按契约存为 null，不进入统计。
      await createSite(app, cookie, { name: 'e', url: 'https://e.example', category: '' })

      const response = await send(app, '/api/site-categories', {}, cookie)
      expect(response.status).toBe(200)
      const body = (await response.json()) as SiteCategoriesDto
      expect(body.categories).toEqual([
        { name: 'docs', count: 1 },
        { name: '开发', count: 2 },
      ])
    })

    it('rejects invalid ids with 400 and missing sites with 404', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      for (const id of ['0', '-1', 'abc', '1.5']) {
        const patched = await send(
          app,
          `/api/sites/${id}`,
          { method: 'PATCH', body: { name: 'x' } },
          cookie,
        )
        expect(patched.status, id).toBe(400)
        const deleted = await send(app, `/api/sites/${id}`, { method: 'DELETE' }, cookie)
        expect(deleted.status, id).toBe(400)
      }

      const missingPatch = await send(
        app,
        '/api/sites/999',
        { method: 'PATCH', body: { name: 'x' } },
        cookie,
      )
      expect(missingPatch.status).toBe(404)
      const missingDelete = await send(app, '/api/sites/999', { method: 'DELETE' }, cookie)
      expect(missingDelete.status).toBe(404)

      // 收藏路由使用同一套 id 校验与 404。
      for (const id of ['0', '-1', 'abc', '1.5']) {
        const added = await send(app, `/api/sites/${id}/favorite`, { method: 'PUT' }, cookie)
        expect(added.status, id).toBe(400)
        const removed = await send(app, `/api/sites/${id}/favorite`, { method: 'DELETE' }, cookie)
        expect(removed.status, id).toBe(400)
      }
      const missingAdd = await send(app, '/api/sites/999/favorite', { method: 'PUT' }, cookie)
      expect(missingAdd.status).toBe(404)
      const missingRemove = await send(app, '/api/sites/999/favorite', { method: 'DELETE' }, cookie)
      expect(missingRemove.status).toBe(404)
    })

    it('manages favorites with join order, idempotence, edit preservation and delete cleanup', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const favorites = async () => {
        const response = await send(app, '/api/site-favorites', {}, cookie)
        expect(response.status).toBe(200)
        return (await response.json()) as SiteFavoritesDto
      }
      const addFavorite = async (id: number) => {
        const response = await send(app, `/api/sites/${id}/favorite`, { method: 'PUT' }, cookie)
        expect(response.status).toBe(200)
        return (await response.json()) as SiteFavoritesDto
      }
      const removeFavorite = async (id: number) => {
        const response = await send(app, `/api/sites/${id}/favorite`, { method: 'DELETE' }, cookie)
        expect(response.status).toBe(200)
        return (await response.json()) as SiteFavoritesDto
      }

      // 空库返回空列表；新站点默认未收藏。
      expect(await favorites()).toEqual({ siteIds: [] })
      const a = await createSite(app, cookie, { name: 'a', url: 'https://a.example' })
      const b = await createSite(app, cookie, { name: 'b', url: 'https://b.example' })
      const c = await createSite(app, cookie, { name: 'c', url: 'https://c.example' })
      expect(await favorites()).toEqual({ siteIds: [] })

      // 按加入顺序追加：a、b、c 依次入列。
      expect(await addFavorite(a.id)).toEqual({ siteIds: [a.id] })
      expect(await addFavorite(b.id)).toEqual({ siteIds: [a.id, b.id] })
      expect(await addFavorite(c.id)).toEqual({ siteIds: [a.id, b.id, c.id] })
      expect(await favorites()).toEqual({ siteIds: [a.id, b.id, c.id] })

      // 重复添加不改变原顺序（幂等成功）。
      expect(await addFavorite(a.id)).toEqual({ siteIds: [a.id, b.id, c.id] })
      expect(await favorites()).toEqual({ siteIds: [a.id, b.id, c.id] })

      // 取消常用移出列表；重复取消同样成功。
      expect(await removeFavorite(b.id)).toEqual({ siteIds: [a.id, c.id] })
      expect(await removeFavorite(b.id)).toEqual({ siteIds: [a.id, c.id] })

      // 重新收藏按加入顺序追加到末尾，不恢复原位置。
      expect(await addFavorite(b.id)).toEqual({ siteIds: [a.id, c.id, b.id] })

      // 编辑与启停不影响收藏。
      await patchSite(app, cookie, c.id, {
        name: 'c-renamed',
        url: 'https://c2.example',
        notes: null,
        is_active: false,
      })
      expect(await favorites()).toEqual({ siteIds: [a.id, c.id, b.id] })

      // 新建站点不进入常用列表。
      await createSite(app, cookie, { name: 'd', url: 'https://d.example' })
      expect(await favorites()).toEqual({ siteIds: [a.id, c.id, b.id] })

      // 删除站点随行清理收藏；列表契约不含 favorite_position 字段。
      const removed = await send(app, `/api/sites/${c.id}`, { method: 'DELETE' }, cookie)
      expect(removed.status).toBe(204)
      expect(await favorites()).toEqual({ siteIds: [a.id, b.id] })

      // 对已删除站点的收藏操作返回 404。
      const deletedSiteFavorite = await send(
        app,
        `/api/sites/${c.id}/favorite`,
        { method: 'PUT' },
        cookie,
      )
      expect(deletedSiteFavorite.status).toBe(404)
    })

    it(
      'reorders favorites: validates the request, rejects stale order atomically and persists across requests',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const favorites = async () => {
          const response = await send(app, '/api/site-favorites', {}, cookie)
          expect(response.status).toBe(200)
          return (await response.json()) as SiteFavoritesDto
        }
        const reorder = async (body: unknown) =>
          send(app, '/api/site-favorites/order', { method: 'PUT', body }, cookie)

        const a = await createSite(app, cookie, { name: 'a', url: 'https://a.example' })
        const b = await createSite(app, cookie, { name: 'b', url: 'https://b.example' })
        const c = await createSite(app, cookie, { name: 'c', url: 'https://c.example' })
        const d = await createSite(app, cookie, { name: 'd', url: 'https://d.example' })
        for (const id of [a.id, b.id, c.id]) {
          const added = await send(app, `/api/sites/${id}/favorite`, { method: 'PUT' }, cookie)
          expect(added.status).toBe(200)
        }
        expect(await favorites()).toEqual({ siteIds: [a.id, b.id, c.id] })

        // 未认证请求 401：重排路径在收藏路由组内自动受保护。
        const unauthenticated = await send(app, '/api/site-favorites/order', {
          method: 'PUT',
          body: { siteIds: [c.id, a.id, b.id], expectedSiteIds: [a.id, b.id, c.id] },
        })
        expect(unauthenticated.status).toBe(401)

        // 结构非法 400：缺体、类型错误、空数组、非正整数 id、数组内重复、
        // 两数组长度不同、目标不是预期的重排（借此增删收藏同样被拒）。
        const invalidBodies: unknown[] = [
          null,
          'x',
          {},
          { siteIds: [], expectedSiteIds: [] },
          { siteIds: [c.id, 0], expectedSiteIds: [c.id, 0] },
          { siteIds: [c.id, -1], expectedSiteIds: [c.id, -1] },
          { siteIds: [c.id, 1.5], expectedSiteIds: [c.id, 1.5] },
          { siteIds: [c.id, 'b'], expectedSiteIds: [c.id, 'b'] },
          { siteIds: [a.id, b.id, c.id], expectedSiteIds: [a.id, b.id] },
          { siteIds: [a.id, b.id, a.id], expectedSiteIds: [a.id, b.id, c.id] },
          { siteIds: [c.id, c.id, b.id], expectedSiteIds: [c.id, c.id, b.id] },
          { siteIds: [a.id, b.id, d.id], expectedSiteIds: [a.id, b.id, c.id] },
          { siteIds: [a.id, b.id], expectedSiteIds: [a.id, b.id, c.id] },
        ]
        for (const body of invalidBodies) {
          const response = await reorder(body)
          expect(response.status, JSON.stringify(body)).toBe(400)
        }
        expect(await favorites()).toEqual({ siteIds: [a.id, b.id, c.id] })

        // 目标与预期互为重排但集合里有非收藏站点（想把 d 混进常用）：
        // 结构合法，但与服务端当前顺序不符 → 409，常用集合保持不变。
        const sneakyAdd = await reorder({
          siteIds: [c.id, a.id, d.id],
          expectedSiteIds: [a.id, c.id, d.id],
        })
        expect(sneakyAdd.status).toBe(409)
        expect(await favorites()).toEqual({ siteIds: [a.id, b.id, c.id] })

        // 正常重排：200 返回新顺序，且跨请求持久。
        const reordered = await reorder({
          siteIds: [c.id, a.id, b.id],
          expectedSiteIds: [a.id, b.id, c.id],
        })
        expect(reordered.status).toBe(200)
        expect(await reordered.json()).toEqual({ siteIds: [c.id, a.id, b.id] })
        expect(await favorites()).toEqual({ siteIds: [c.id, a.id, b.id] })

        // 重复提交同一目标：幂等成功，顺序不再变化。
        const again = await reorder({
          siteIds: [c.id, a.id, b.id],
          expectedSiteIds: [c.id, a.id, b.id],
        })
        expect(again.status).toBe(200)
        expect(await again.json()).toEqual({ siteIds: [c.id, a.id, b.id] })

        // 过期的预期顺序：409 拒绝，现有顺序不被部分改写。
        const stale = await reorder({
          siteIds: [b.id, a.id, c.id],
          expectedSiteIds: [a.id, b.id, c.id],
        })
        expect(stale.status).toBe(409)
        expect(await favorites()).toEqual({ siteIds: [c.id, a.id, b.id] })

        // 重排之后加入/取消仍按既有规则：追加到末尾、取消保留其余顺序。
        const addD = await send(app, `/api/sites/${d.id}/favorite`, { method: 'PUT' }, cookie)
        expect(addD.status).toBe(200)
        expect(await addD.json()).toEqual({ siteIds: [c.id, a.id, b.id, d.id] })
        const removeA = await send(app, `/api/sites/${a.id}/favorite`, { method: 'DELETE' }, cookie)
        expect(removeA.status).toBe(200)
        expect(await removeA.json()).toEqual({ siteIds: [c.id, b.id, d.id] })
        const reAddA = await send(app, `/api/sites/${a.id}/favorite`, { method: 'PUT' }, cookie)
        expect(reAddA.status).toBe(200)
        expect(await reAddA.json()).toEqual({ siteIds: [c.id, b.id, d.id, a.id] })
        expect(await favorites()).toEqual({ siteIds: [c.id, b.id, d.id, a.id] })
      },
      slowTestTimeout,
    )

    it(
      'reorders more than 100 favorites in one request without parameter-limit issues',
      async () => {
        const setup = await setupApp(createFixture)
        fixture = setup.fixture
        const { app, cookie } = setup

        const total = 110
        // 造数经 seedSite 直写，重排请求与收藏列表仍走真实接口。
        const repo = sites(fixture.db)
        const ids: number[] = []
        for (let index = 0; index < total; index += 1) {
          const site = await seedSite(repo, `s${index}`, `https://s${index}.example`)
          ids.push(site.id)
        }
        for (const id of ids) await repo.addFavorite(id)
        // addFavorite 的门槛不满足时静默跳过写入：先确认全部已成常用，
        // 避免造数失败以「重排返回 409」的面目失败。
        expect((await repo.listFavoriteIds()).length).toBe(total)

        // 整体倒序作为目标顺序：顺序数组整体绑定为一个 JSON 参数，不受逐项
        // 绑定参数上限影响（D1 单条语句 100 个绑定参数）。
        const reversed = [...ids].reverse()
        const reordered = await send(
          app,
          '/api/site-favorites/order',
          { method: 'PUT', body: { siteIds: reversed, expectedSiteIds: ids } },
          cookie,
        )
        expect(reordered.status).toBe(200)
        expect(await reordered.json()).toEqual({ siteIds: reversed })

        const listed = await send(app, '/api/site-favorites', {}, cookie)
        expect(await listed.json()).toEqual({ siteIds: reversed })
      },
      slowTestTimeout,
    )
  })
}

// 重排契约的规模边界：上限常量同时约束 siteIds 与 expectedSiteIds，前后端共用。
describe('siteFavoriteOrderSchema boundary', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, index) => index + 1)

  it(`accepts exactly ${SITE_FAVORITE_ORDER_MAX_ITEMS} items and rejects more`, () => {
    const atLimit = {
      siteIds: ids(SITE_FAVORITE_ORDER_MAX_ITEMS),
      expectedSiteIds: ids(SITE_FAVORITE_ORDER_MAX_ITEMS),
    }
    expect(siteFavoriteOrderSchema.safeParse(atLimit).success).toBe(true)

    const overLimit = {
      siteIds: ids(SITE_FAVORITE_ORDER_MAX_ITEMS + 1),
      expectedSiteIds: ids(SITE_FAVORITE_ORDER_MAX_ITEMS + 1),
    }
    const parsed = siteFavoriteOrderSchema.safeParse(overLimit)
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.issues.length).toBeGreaterThan(0)
      for (const issue of parsed.error.issues) {
        expect(issue.message).toContain(String(SITE_FAVORITE_ORDER_MAX_ITEMS))
      }
    }
  })
})
