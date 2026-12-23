import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import type {
  DomainBatchDeleteResultDto,
  DomainListDto,
  DomainTagsDto,
} from '@loom/contracts/domains'
import { DOMAIN_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/domains'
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

/** 新建域名并断言成功；测试数据都通过真实接口写入。 */
const createDomain = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  body: { name: string; expires_on?: string; tags?: string[] },
) => {
  const created = await post(app, '/api/domains', { expires_on: '2030-01-01', ...body }, cookie)
  expect(created.status).toBe(201)
  return (await created.json()) as { id: number; name: string }
}

/** 批量删除请求：目标条目带 id 与发起时的名称快照。 */
const batchDelete = (
  app: ReturnType<typeof createApp>,
  cookie: string,
  domainIds: { id: number; name: string }[],
) => post(app, '/api/domains/batch-delete', { domainIds }, cookie)

/** 列出域名名称集合，便于断言删除结果。 */
const listDomainNames = async (app: ReturnType<typeof createApp>, cookie: string) => {
  const response = await send(app, '/api/domains?pageSize=100', {}, cookie)
  expect(response.status).toBe(200)
  const body = (await response.json()) as DomainListDto
  return body.domains.map((domain) => domain.name)
}

/** 读取域名总数（取 1 条只为拿 total），用于断言批量删除前后数据未动。 */
const totalDomains = async (app: ReturnType<typeof createApp>, cookie: string) => {
  const response = await send(app, '/api/domains?pageSize=1', {}, cookie)
  expect(response.status).toBe(200)
  return ((await response.json()) as DomainListDto).total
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

      const response = await post(app, '/api/domains/batch-delete', {
        domainIds: [{ id: 1, name: 'alpha.example' }],
      })
      expect(response.status).toBe(401)
    })

    it('rejects a cross-site mutating request by origin and lets the same origin through', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await createDomain(app, cookie, { name: 'alpha.example' })

      // 跨站伪造的请求被拒绝（全局 Origin 校验覆盖新增路径，无需单独配置）。
      const evil = await post(
        app,
        '/api/domains/batch-delete',
        { domainIds: [{ id: created.id, name: created.name }] },
        cookie,
        { origin: 'https://evil.example' },
      )
      expect(evil.status).toBe(403)
      expect(await evil.json()).toEqual({ error: 'origin_mismatch' })
      expect(await totalDomains(app, cookie)).toBe(1)

      // 同站 Origin（secureCookies: false 时为 http://localhost）正常放行。
      const sameOrigin = await post(
        app,
        '/api/domains/batch-delete',
        { domainIds: [{ id: created.id, name: created.name }] },
        cookie,
        { origin: 'http://localhost' },
      )
      expect(sameOrigin.status).toBe(200)
    })

    it('rejects an empty, malformed, duplicated or oversized list with 400', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 非法 JSON 与缺失字段。
      expect((await post(app, '/api/domains/batch-delete', null, cookie)).status).toBe(400)
      expect((await post(app, '/api/domains/batch-delete', {}, cookie)).status).toBe(400)
      // 空列表。
      expect((await batchDelete(app, cookie, [])).status).toBe(400)
      // id 必须是正整数：零、负数、小数、字符串都拒绝。
      for (const id of [0, -1, 1.5, '1']) {
        const response = await batchDelete(app, cookie, [
          { id: id as number, name: 'alpha.example' },
        ])
        expect(response.status).toBe(400)
      }
      // 名称快照缺失、空白或不是合法域名。
      expect(
        (await post(app, '/api/domains/batch-delete', { domainIds: [{ id: 1 }] }, cookie)).status,
      ).toBe(400)
      expect((await batchDelete(app, cookie, [{ id: 1, name: '   ' }])).status).toBe(400)
      expect((await batchDelete(app, cookie, [{ id: 1, name: 'not a domain' }])).status).toBe(400)
      // 重复条目拒绝，不静默去重。
      expect(
        (
          await batchDelete(app, cookie, [
            { id: 1, name: 'alpha.example' },
            { id: 1, name: 'alpha.example' },
          ])
        ).status,
      ).toBe(400)
      // 超过单次上限拒绝（前端明确提示，禁止静默截断）。
      const oversized = Array.from({ length: DOMAIN_BATCH_DELETE_MAX_ITEMS + 1 }, (_, index) => ({
        id: index + 1,
        name: `domain-${index + 1}.example`,
      }))
      expect((await batchDelete(app, cookie, oversized)).status).toBe(400)
    })

    it('deletes the whole batch atomically and keeps unselected domains and tag counts consistent', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 未勾选的一条：批量删除后应保留，且它的标签计数还在。
      await createDomain(app, cookie, { name: 'kept.example', tags: ['blog'] })
      const a = await createDomain(app, cookie, { name: 'alpha.example', tags: ['hosting'] })
      const b = await createDomain(app, cookie, { name: 'beta.example', tags: ['hosting'] })
      const c = await createDomain(app, cookie, { name: 'gamma.example' })

      const response = await batchDelete(app, cookie, [
        { id: a.id, name: a.name },
        { id: b.id, name: b.name },
        { id: c.id, name: c.name },
      ])
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        deletedCount: 3,
      } satisfies DomainBatchDeleteResultDto)

      // 三条全部消失，未勾选的一条保留。
      expect(await listDomainNames(app, cookie)).toEqual(['kept.example'])

      // 标签计数随行更新：两条 hosting 全部删空后标签消失，kept 的 blog 仍在。
      const tagsResponse = await send(app, '/api/tags', {}, cookie)
      const tags = (await tagsResponse.json()) as DomainTagsDto
      expect(tags.tags).toEqual([{ name: 'blog', count: 1 }])
    })

    it('supports a cross-page batch of more than 100 domains in one request', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 120 条数据（超过单页上限 100）：规模造数直接写库，按多行 INSERT 分块（D1 单语句
      // 绑定参数上限 100，每块 45 行 90 个参数），删除仍走真实接口。
      const chunkSize = 45
      for (let start = 1; start <= 120; start += chunkSize) {
        const indexes = Array.from(
          { length: Math.min(chunkSize, 120 - start + 1) },
          (_, offset) => start + offset,
        )
        const placeholders = indexes.map(() => '(?, ?)').join(', ')
        const parameters = indexes.flatMap((index) => [
          `domain-${String(index).padStart(3, '0')}.example`,
          '2030-01-01',
        ])
        await setup.fixture.db.run(
          `INSERT INTO domains (name, expires_on) VALUES ${placeholders}`,
          parameters,
        )
      }
      const targets = Array.from({ length: 110 }, (_, index) => ({
        id: index + 1,
        name: `domain-${String(index + 1).padStart(3, '0')}.example`,
      }))
      const response = await batchDelete(app, cookie, targets)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ deletedCount: 110 })

      const names = await listDomainNames(app, cookie)
      expect(names).toEqual(
        Array.from(
          { length: 10 },
          (_, index) => `domain-${String(index + 111).padStart(3, '0')}.example`,
        ),
      )
    })

    it('deletes an exactly-maximum batch of 1000 domains in one request', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      // 恰好达到单次上限 1000 条：规模造数直接写库，按多行 INSERT 分块（D1 单语句
      // 绑定参数上限 100，每块 45 行 90 个参数），避免逐行往返拖慢整套测试；
      // 删除走真实接口，整批一次成功。
      const chunkSize = 45
      for (let start = 1; start <= DOMAIN_BATCH_DELETE_MAX_ITEMS; start += chunkSize) {
        const indexes = Array.from(
          { length: Math.min(chunkSize, DOMAIN_BATCH_DELETE_MAX_ITEMS - start + 1) },
          (_, offset) => start + offset,
        )
        const placeholders = indexes.map(() => '(?, ?)').join(', ')
        const parameters = indexes.flatMap((index) => [
          `domain-${String(index).padStart(4, '0')}.example`,
          '2030-01-01',
        ])
        await setup.fixture.db.run(
          `INSERT INTO domains (name, expires_on) VALUES ${placeholders}`,
          parameters,
        )
      }
      const targets = Array.from({ length: DOMAIN_BATCH_DELETE_MAX_ITEMS }, (_, index) => ({
        id: index + 1,
        name: `domain-${String(index + 1).padStart(4, '0')}.example`,
      }))
      const response = await batchDelete(app, cookie, targets)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        deletedCount: DOMAIN_BATCH_DELETE_MAX_ITEMS,
      } satisfies DomainBatchDeleteResultDto)

      // 全部删除：一条不剩。
      expect(await totalDomains(app, cookie)).toBe(0)
    })

    it('deletes nothing when one target is already gone and reports a conflict', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const a = await createDomain(app, cookie, { name: 'alpha.example' })
      const b = await createDomain(app, cookie, { name: 'beta.example' })
      const victim = await createDomain(app, cookie, { name: 'victim.example' })
      // 第三条在确认后被单独删除：批量请求的快照已过期。
      const singleDelete = await send(
        app,
        `/api/domains/${victim.id}`,
        { method: 'DELETE' },
        cookie,
      )
      expect(singleDelete.status).toBe(204)

      const response = await batchDelete(app, cookie, [
        { id: a.id, name: a.name },
        { id: victim.id, name: victim.name },
        { id: b.id, name: b.name },
      ])
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: string }).error).toBe('batch_conflict')
      // 整批不删：零部分删除。
      expect(await listDomainNames(app, cookie)).toEqual(['alpha.example', 'beta.example'])
    })

    it('deletes nothing when a snapshot no longer matches after a rename', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const renamed = await createDomain(app, cookie, { name: 'before-rename.example' })
      const bystander = await createDomain(app, cookie, { name: 'bystander.example' })

      // 名称被改名（PATCH 返回 200）。
      const renameResponse = await send(
        app,
        `/api/domains/${renamed.id}`,
        { method: 'PATCH', body: { name: 'after-rename.example' } },
        cookie,
      )
      expect(renameResponse.status).toBe(200)

      // 按确认时的快照发起批量删除：身份已变化，整批不删。
      const response = await batchDelete(app, cookie, [
        { id: renamed.id, name: 'before-rename.example' },
        { id: bystander.id, name: bystander.name },
      ])
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: string }).error).toBe('batch_conflict')
      expect(await listDomainNames(app, cookie)).toEqual([
        'after-rename.example',
        'bystander.example',
      ])
    })

    it('treats a case-only rename as a changed identity', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await createDomain(app, cookie, { name: 'alpha.example' })
      // 契约层把输入统一为小写，接口造不出「仅大小写不同」的名称；
      // 直接改库模拟这种存储状态，验证比较不退化为不区分大小写。
      await setup.fixture.db.run('UPDATE domains SET name = ? WHERE id = ?', [
        'ALPHA.EXAMPLE',
        created.id,
      ])

      // 名称列没有 NOCASE、比较显式按 BINARY：快照与存储仅大小写不同也算身份
      // 变化，整批不删。
      const response = await batchDelete(app, cookie, [{ id: created.id, name: 'alpha.example' }])
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: string }).error).toBe('batch_conflict')
      expect(await listDomainNames(app, cookie)).toEqual(['ALPHA.EXAMPLE'])
    })

    it('is replay-safe: the same batch cannot be deleted twice', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await createDomain(app, cookie, { name: 'once.example' })
      const first = await batchDelete(app, cookie, [{ id: created.id, name: created.name }])
      expect(first.status).toBe(200)
      // 记录已删：同样的请求再次到达时快照对应的记录不存在，整批不删并返回 409。
      const replay = await batchDelete(app, cookie, [{ id: created.id, name: created.name }])
      expect(replay.status).toBe(409)
    })
  })
}
