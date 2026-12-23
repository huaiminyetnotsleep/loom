import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DomainDto, DomainListDto } from '@loom/contracts/domains'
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
const expiresOn = '2030-01-01'

type InvalidBody = {
  error: string
  details: { path: string; message: string }[]
}

/** 只取出五个费用字段，便于断言归一后的结果。 */
const pricingOf = (domain: DomainDto) => ({
  is_free: domain.is_free,
  purchase_amount: domain.purchase_amount,
  purchase_currency: domain.purchase_currency,
  renewal_amount: domain.renewal_amount,
  renewal_currency: domain.renewal_currency,
})

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`domain pricing / ${name}`, () => {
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
    /** 断言 400 校验失败，且第一条明细指向预期字段。 */
    const expectInvalid = async (response: Response, path: string) => {
      expect(response.status).toBe(400)
      const body = (await response.json()) as InvalidBody
      expect(body.error).toBe('invalid_input')
      expect(body.details[0]?.path).toBe(path)
      expect(body.details[0]?.message.length).toBeGreaterThan(0)
    }
    /** 请求列表并断言成功。 */
    const listDomains = async (): Promise<DomainListDto> => {
      const response = await send(app, domainsBase, {}, cookie)
      expect(response.status).toBe(200)
      return (await response.json()) as DomainListDto
    }

    it('rejects invalid pricing values on create and patch with 400 pointing at the field', async () => {
      const createCases: [Record<string, unknown>, string][] = [
        [{ purchase_amount: -1 }, 'purchase_amount'],
        [{ purchase_amount: 1.5 }, 'purchase_amount'],
        [{ purchase_amount: '6800' }, 'purchase_amount'],
        [{ purchase_amount: 10000000001 }, 'purchase_amount'],
        [{ purchase_currency: 'XXX' }, 'purchase_currency'],
        [{ purchase_currency: 'usd' }, 'purchase_currency'],
        [{ renewal_amount: -1 }, 'renewal_amount'],
        [{ renewal_amount: 0.5 }, 'renewal_amount'],
        [{ renewal_amount: 10000000001 }, 'renewal_amount'],
        [{ renewal_currency: 'RMB' }, 'renewal_currency'],
        [{ is_free: null }, 'is_free'],
        [{ is_free: 'yes' }, 'is_free'],
      ]
      for (const [fields, path] of createCases) {
        const response = await post(
          app,
          domainsBase,
          { name: 'invalid-pricing.example', expires_on: expiresOn, ...fields },
          cookie,
        )
        await expectInvalid(response, path)
      }
      expect((await listDomains()).total).toBe(0)

      const created = await createDomain({ name: 'valid.example', expires_on: expiresOn })
      const patchCases: [Record<string, unknown>, string][] = [
        [{ purchase_amount: -1 }, 'purchase_amount'],
        [{ purchase_amount: 1.5 }, 'purchase_amount'],
        [{ purchase_amount: 10000000001 }, 'purchase_amount'],
        [{ purchase_currency: 'XXX' }, 'purchase_currency'],
        [{ renewal_amount: -1 }, 'renewal_amount'],
        [{ renewal_amount: 2.5 }, 'renewal_amount'],
        [{ renewal_amount: 10000000001 }, 'renewal_amount'],
        [{ renewal_currency: 'usd' }, 'renewal_currency'],
        [{ is_free: null }, 'is_free'],
        [{ is_free: 'true' }, 'is_free'],
      ]
      for (const [fields, path] of patchCases) {
        const response = await send(
          app,
          `${domainsBase}/${created.id}`,
          { method: 'PATCH', body: fields },
          cookie,
        )
        await expectInvalid(response, path)
      }
      expect(pricingOf(await getDomain(created.id))).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
    })

    it('normalizes and validates cross-field pricing rules on create', async () => {
      const plain = await createDomain({ name: 'plain.example', expires_on: expiresOn })
      expect(pricingOf(plain)).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })

      // 免费优先：即使同时带金额与币种，也一律归一为 null 后入库与返回。
      const free = await createDomain({
        name: 'free.example',
        expires_on: expiresOn,
        is_free: true,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })
      expect(pricingOf(free)).toEqual({
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
      expect(pricingOf(await getDomain(free.id))).toEqual(pricingOf(free))

      // 付费：金额为 null 时，只给的币种被丢弃。
      const currencyOnly = await createDomain({
        name: 'currency-only.example',
        expires_on: expiresOn,
        purchase_amount: null,
        purchase_currency: 'USD',
        renewal_amount: null,
        renewal_currency: 'CNY',
      })
      expect(pricingOf(currencyOnly)).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })

      // 付费：有金额没币种，给出指向对应币种字段的 400 且不写入。
      const purchaseMissing = await post(
        app,
        domainsBase,
        { name: 'no-currency.example', expires_on: expiresOn, purchase_amount: 6800 },
        cookie,
      )
      await expectInvalid(purchaseMissing, 'purchase_currency')
      const renewalMissing = await post(
        app,
        domainsBase,
        { name: 'no-currency.example', expires_on: expiresOn, renewal_amount: 7900 },
        cookie,
      )
      await expectInvalid(renewalMissing, 'renewal_currency')
      const bothMissing = await post(
        app,
        domainsBase,
        {
          name: 'no-currency.example',
          expires_on: expiresOn,
          purchase_amount: 6800,
          renewal_amount: 7900,
        },
        cookie,
      )
      expect(bothMissing.status).toBe(400)
      expect(
        ((await bothMissing.json()) as InvalidBody).details.map((issue) => issue.path),
      ).toEqual(['purchase_currency', 'renewal_currency'])
      expect((await listDomains()).total).toBe(3)

      // 付费：边界值 0 与 10,000,000,000 均接受，JPY 为支持币种。
      const paid = await createDomain({
        name: 'paid.example',
        expires_on: expiresOn,
        purchase_amount: 0,
        purchase_currency: 'JPY',
        renewal_amount: 10000000000,
        renewal_currency: 'TWD',
      })
      expect(pricingOf(paid)).toEqual({
        is_free: false,
        purchase_amount: 0,
        purchase_currency: 'JPY',
        renewal_amount: 10000000000,
        renewal_currency: 'TWD',
      })
      expect(pricingOf(await getDomain(paid.id))).toEqual(pricingOf(paid))
    })

    it('merges pricing on patch with absent-keeps, null-clears and free-toggles', async () => {
      const created = await createDomain({
        name: 'patch.example',
        expires_on: expiresOn,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })
      const base = { is_free: false }

      // 不带五个字段：全部保持不变。
      const touched = await patchDomain(created.id, { notes: '只改备注' })
      expect(pricingOf(touched)).toEqual({
        ...base,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })

      // 只改金额或只改币种：另一侧沿用原值。
      expect(pricingOf(await patchDomain(created.id, { purchase_amount: 7200 }))).toEqual({
        ...base,
        purchase_amount: 7200,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })
      expect(pricingOf(await patchDomain(created.id, { purchase_currency: 'EUR' }))).toEqual({
        ...base,
        purchase_amount: 7200,
        purchase_currency: 'EUR',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })

      // 金额显式置 null：对应币种一并归一为 null。
      expect(pricingOf(await patchDomain(created.id, { renewal_amount: null }))).toEqual({
        ...base,
        purchase_amount: 7200,
        purchase_currency: 'EUR',
        renewal_amount: null,
        renewal_currency: null,
      })

      // 已有金额时单独清空币种：最终状态不合规，400 指向币种字段且不改动记录。
      const clearCurrency = await send(
        app,
        `${domainsBase}/${created.id}`,
        { method: 'PATCH', body: { purchase_currency: null } },
        cookie,
      )
      await expectInvalid(clearCurrency, 'purchase_currency')
      // 金额有值但币种为空（上一轮已清空）：同样 400。
      const missingRenewalCurrency = await send(
        app,
        `${domainsBase}/${created.id}`,
        { method: 'PATCH', body: { renewal_amount: 1000 } },
        cookie,
      )
      await expectInvalid(missingRenewalCurrency, 'renewal_currency')
      expect(pricingOf(await getDomain(created.id))).toEqual({
        ...base,
        purchase_amount: 7200,
        purchase_currency: 'EUR',
        renewal_amount: null,
        renewal_currency: null,
      })

      expect(
        pricingOf(await patchDomain(created.id, { renewal_amount: 1000, renewal_currency: 'HKD' })),
      ).toEqual({
        ...base,
        purchase_amount: 7200,
        purchase_currency: 'EUR',
        renewal_amount: 1000,
        renewal_currency: 'HKD',
      })

      const clearRenewalCurrency = await send(
        app,
        `${domainsBase}/${created.id}`,
        { method: 'PATCH', body: { renewal_currency: null } },
        cookie,
      )
      await expectInvalid(clearRenewalCurrency, 'renewal_currency')

      // 只把 is_free 改成 true（请求不带金额）：清掉库里原有的全部金额与币种。
      expect(pricingOf(await patchDomain(created.id, { is_free: true }))).toEqual({
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
      expect(pricingOf(await getDomain(created.id)).is_free).toBe(true)

      // 从免费改回付费（不带金额）：金额仍为 null，直到重新提供。
      expect(pricingOf(await patchDomain(created.id, { is_free: false }))).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })

      // 付费状态下重新提供金额与币种；显式 null 清空金额时币种同时丢弃。
      expect(
        pricingOf(
          await patchDomain(created.id, { purchase_amount: 100, purchase_currency: 'TWD' }),
        ),
      ).toEqual({
        is_free: false,
        purchase_amount: 100,
        purchase_currency: 'TWD',
        renewal_amount: null,
        renewal_currency: null,
      })
      expect(pricingOf(await patchDomain(created.id, { purchase_amount: null }))).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })

      // 同一请求里改成免费并带金额：按最终免费归一，不会因缺少币种报错。
      expect(
        pricingOf(
          await patchDomain(created.id, {
            is_free: true,
            purchase_amount: 500,
            purchase_currency: 'USD',
          }),
        ),
      ).toEqual({
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })

      // 从免费改回付费并带金额但没币种：最终状态不合规，400 且保持免费。
      const reopenInvalid = await send(
        app,
        `${domainsBase}/${created.id}`,
        { method: 'PATCH', body: { is_free: false, purchase_amount: 500 } },
        cookie,
      )
      await expectInvalid(reopenInvalid, 'purchase_currency')
      expect(pricingOf(await getDomain(created.id)).is_free).toBe(true)

      // 改回付费但只带币种（没有金额）：币种被丢弃，合法。
      expect(
        pricingOf(await patchDomain(created.id, { is_free: false, purchase_currency: 'USD' })),
      ).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
    })

    it('keeps pricing unchanged for legacy clients that omit the new fields', async () => {
      const created = await createDomain({
        name: 'legacy-client.example',
        expires_on: expiresOn,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })

      // 旧客户端只发旧字段的 PATCH：五个新字段都不变。
      const legacyPatch = await patchDomain(created.id, {
        name: 'legacy-renamed.example',
        expires_on: '2031-01-01',
        notes: '旧客户端',
        tags: ['legacy'],
        registered_on: '2024-01-02',
      })
      expect(pricingOf(legacyPatch)).toEqual({
        is_free: false,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 7900,
        renewal_currency: 'CNY',
      })
      expect(pricingOf(await getDomain(created.id))).toEqual(pricingOf(legacyPatch))

      // 清空备注的旧请求同样不改动费用字段。
      const clearedNotes = await patchDomain(created.id, { notes: null })
      expect(pricingOf(clearedNotes)).toEqual(pricingOf(legacyPatch))

      // 免费记录遇到旧客户端只带旧字段的 PATCH：保持免费，金额与币种仍为 null。
      const legacyFree = await createDomain({
        name: 'legacy-free.example',
        expires_on: expiresOn,
        is_free: true,
      })
      const patchedFree = await patchDomain(legacyFree.id, { notes: '旧客户端只改备注' })
      expect(pricingOf(patchedFree)).toEqual({
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
      expect(pricingOf(await getDomain(legacyFree.id))).toEqual(pricingOf(patchedFree))

      // 旧客户端不带新字段新建：按默认值入库（付费、金额与币种为 null）。
      const legacyCreated = await createDomain({
        name: 'legacy-create.example',
        expires_on: expiresOn,
        notes: '旧客户端新建',
      })
      expect(pricingOf(legacyCreated)).toEqual({
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
    })

    it('returns pricing in create, get and list responses and stores integer columns', async () => {
      const paid = await createDomain({
        name: 'paid.example',
        expires_on: expiresOn,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 1000,
        renewal_currency: 'JPY',
      })
      const expected = {
        is_free: false,
        purchase_amount: 6800,
        purchase_currency: 'USD',
        renewal_amount: 1000,
        renewal_currency: 'JPY',
      }
      expect(pricingOf(paid)).toEqual(expected)
      expect(pricingOf(await getDomain(paid.id))).toEqual(expected)

      const listed = await listDomains()
      expect(listed.total).toBe(1)
      expect(listed.domains.map(pricingOf)).toEqual([expected])

      // 入库类型：金额与开关都是 INTEGER，币种是 TEXT（不被绑成 REAL）。
      const rows = await fixture.db.all<{
        is_free_type: string
        is_free: number
        purchase_amount_type: string
        purchase_amount: number | null
        purchase_currency_type: string
        purchase_currency: string | null
        renewal_amount_type: string
        renewal_amount: number | null
        renewal_currency_type: string
        renewal_currency: string | null
      }>(
        `SELECT typeof(is_free) AS is_free_type, is_free,
           typeof(purchase_amount) AS purchase_amount_type, purchase_amount,
           typeof(purchase_currency) AS purchase_currency_type, purchase_currency,
           typeof(renewal_amount) AS renewal_amount_type, renewal_amount,
           typeof(renewal_currency) AS renewal_currency_type, renewal_currency
         FROM domains WHERE id = ?`,
        [paid.id],
      )
      expect(rows).toEqual([
        {
          is_free_type: 'integer',
          is_free: 0,
          purchase_amount_type: 'integer',
          purchase_amount: 6800,
          purchase_currency_type: 'text',
          purchase_currency: 'USD',
          renewal_amount_type: 'integer',
          renewal_amount: 1000,
          renewal_currency_type: 'text',
          renewal_currency: 'JPY',
        },
      ])

      const free = await createDomain({
        name: 'free.example',
        expires_on: expiresOn,
        is_free: true,
      })
      const freeRows = await fixture.db.all<{
        is_free_type: string
        is_free: number
        purchase_amount_type: string
        renewal_amount_type: string
      }>(
        `SELECT typeof(is_free) AS is_free_type, is_free,
           typeof(purchase_amount) AS purchase_amount_type,
           typeof(renewal_amount) AS renewal_amount_type
         FROM domains WHERE id = ?`,
        [free.id],
      )
      expect(freeRows).toEqual([
        {
          is_free_type: 'integer',
          is_free: 1,
          purchase_amount_type: 'null',
          renewal_amount_type: 'null',
        },
      ])
    })
  })
}
