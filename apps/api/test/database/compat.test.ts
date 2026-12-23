import { afterEach, describe, expect, it, vi } from 'vitest'
import { domains } from '@loom/database/domains'
import { sites } from '@loom/database/sites'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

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

    it('reads filtered pages and totals with one database call, including beyond the last page', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const repo = domains(current.db)
      for (const [domainName, tags] of [
        ['b.example', ['work']],
        ['a.example', ['work']],
        ['c.example', ['other']],
      ] as const) {
        await repo.create({
          name: domainName,
          expires_on: '2030-01-01',
          notes: null,
          tags: [...tags],
          registered_on: null,
          registrar_site_id: null,
          registrar_account_id: null,
          dns_site_id: null,
          dns_account_id: null,
          is_free: false,
          purchase_amount: null,
          purchase_currency: null,
          renewal_amount: null,
          renewal_currency: null,
        })
      }
      const all = vi.spyOn(current.db, 'all')
      const filters = {
        status: 'active' as const,
        search: 'example',
        tag: 'work',
        sort: 'name' as const,
        order: 'desc' as const,
        today: '2029-01-01',
        expiringCutoff: '2029-01-31',
        offset: 0,
        limit: 1,
      }
      const first = await repo.listPage(filters)
      expect(first.total).toBe(2)
      expect(first.domains.map((domain) => domain.name)).toEqual(['b.example'])
      expect(all).toHaveBeenCalledTimes(1)

      all.mockClear()
      const beyond = await repo.listPage({ ...filters, offset: 2 })
      expect(beyond).toEqual({ domains: [], total: 2 })
      expect(all).toHaveBeenCalledTimes(1)

      all.mockClear()
      const noMatches = await repo.listPage({ ...filters, tag: 'missing' })
      expect(noMatches).toEqual({ domains: [], total: 0 })
      expect(all).toHaveBeenCalledTimes(1)
    })

    it('enforces database-level domain constraints', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const repo = domains(current.db)
      const created = await repo.create({
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
        tags: [],
        registered_on: null,
        registrar_site_id: null,
        registrar_account_id: null,
        dns_site_id: null,
        dns_account_id: null,
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      })
      expect(await repo.findByName('example.com')).toEqual(created)
      expect(await repo.count()).toBe(1)
      await expect(
        repo.create({
          name: 'example.com',
          expires_on: '2030-01-01',
          notes: null,
          tags: [],
          registered_on: null,
          registrar_site_id: null,
          registrar_account_id: null,
          dns_site_id: null,
          dns_account_id: null,
          is_free: false,
          purchase_amount: null,
          purchase_currency: null,
          renewal_amount: null,
          renewal_currency: null,
        }),
      ).rejects.toThrow()
      await expect(
        current.db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          3,
          '',
          '2030-01-01',
        ]),
      ).rejects.toThrow()
      await expect(
        current.db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          4,
          null,
          '2030-01-01',
        ]),
      ).rejects.toThrow()
      await expect(
        current.db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          5,
          'test.example',
          'bad',
        ]),
      ).rejects.toThrow()
      // CHECK 约束拒绝非 JSON 的 tags 值（迁移 0008 引入）。
      await expect(
        current.db.run('INSERT INTO domains (id, name, expires_on, tags) VALUES (?, ?, ?, ?)', [
          6,
          'bad-tags.example',
          '2030-01-01',
          'not-json',
        ]),
      ).rejects.toThrow()
    })

    it('enforces database-level site constraints', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const repo = sites(current.db)
      const created = await repo.create({
        name: 'Example',
        url: 'https://example.com',
        category: null,
        icon_url: null,
        notes: null,
      })
      expect(created).toEqual({
        id: 1,
        name: 'Example',
        url: 'https://example.com',
        category: null,
        icon_url: null,
        notes: null,
        is_active: true,
      })
      expect(await repo.findByName('Example')).toEqual(created)
      // 名称列是 NOCASE：直接用 SQL 插入大小写不同的名称也被拒（两个后端一致）。
      await expect(
        current.db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
          2,
          'EXAMPLE',
          'https://other.example',
        ]),
      ).rejects.toThrow()
      await expect(
        current.db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
          3,
          ' ',
          'https://other.example',
        ]),
      ).rejects.toThrow()
      await expect(
        current.db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [4, '空白网址', ' ']),
      ).rejects.toThrow()
      // is_active 只能是 0 或 1。
      await expect(
        current.db.run('INSERT INTO sites (id, name, url, is_active) VALUES (?, ?, ?, ?)', [
          5,
          '坏开关',
          'https://other.example',
          2,
        ]),
      ).rejects.toThrow()
    })

    it('enforces database-level domain link foreign keys', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const timestamp = '2030-01-01T00:00:00.000Z'
      await current.db.run(
        `INSERT INTO domains (name, expires_on) VALUES ('fk.example', '2030-01-01')`,
      )
      await current.db.run(
        `INSERT INTO sites (name, url, is_active) VALUES ('Linked', 'https://linked.example', 1)`,
      )
      await current.db.run(
        `INSERT INTO accounts (identifier, created_at, updated_at) VALUES ('001', ?, ?)`,
        [timestamp, timestamp],
      )
      // 四个关联列都是真正的外键：写不存在的站点或账号编号会被拒绝（两个后端一致）。
      for (const [column, value] of [
        ['registrar_site_id', 99999],
        ['registrar_account_id', 99999],
        ['dns_site_id', 99999],
        ['dns_account_id', 99999],
      ] as const) {
        await expect(
          current.db.run(`UPDATE domains SET ${column} = ? WHERE id = 1`, [value]),
        ).rejects.toThrow()
      }
      // 存在的编号可以写入；清空（NULL）与外键无涉。
      await expect(
        current.db.run(
          'UPDATE domains SET registrar_site_id = 1, registrar_account_id = 1, dns_site_id = 1, dns_account_id = 1 WHERE id = 1',
        ),
      ).resolves.toBeDefined()
    })

    it('clears the paired domain account when a site row is deleted directly', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const timestamp = '2030-01-01T00:00:00.000Z'
      // 绕过接口直接造数据：两个站点、一个账号、一条域名，两组关联都填满。
      await current.db.run(
        `INSERT INTO sites (name, url, is_active) VALUES ('Registrar', 'https://registrar.example', 1)`,
      )
      await current.db.run(
        `INSERT INTO sites (name, url, is_active) VALUES ('Dns', 'https://dns.example', 1)`,
      )
      await current.db.run(
        `INSERT INTO accounts (identifier, created_at, updated_at) VALUES ('001', ?, ?)`,
        [timestamp, timestamp],
      )
      await current.db.run(
        `INSERT INTO domains (name, expires_on) VALUES ('trigger.example', '2030-01-01')`,
      )
      await current.db.run(
        `UPDATE domains SET registrar_site_id = 1, registrar_account_id = 1, dns_site_id = 2, dns_account_id = 1 WHERE id = 1`,
      )

      // 直接 DELETE 也生效：注册商一组（站点列 + 同组账号列）整体清空，DNS 组不受影响。
      await current.db.run('DELETE FROM sites WHERE id = 1')
      expect(
        await current.db.all(
          'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
        ),
      ).toEqual([
        { registrar_site_id: null, registrar_account_id: null, dns_site_id: 2, dns_account_id: 1 },
      ])

      // 删掉第二个站点：DNS 一组同样整体清空。
      await current.db.run('DELETE FROM sites WHERE id = 2')
      expect(
        await current.db.all(
          'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
        ),
      ).toEqual([
        {
          registrar_site_id: null,
          registrar_account_id: null,
          dns_site_id: null,
          dns_account_id: null,
        },
      ])
    })

    it('clears the domain account when accounts.site_ids is updated directly', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const timestamp = '2030-01-01T00:00:00.000Z'
      // 绕过接口直接造数据：两个站点、一个挂两站点的账号、一条两组都引用它的域名。
      await current.db.run(
        `INSERT INTO sites (name, url, is_active) VALUES ('Registrar', 'https://registrar.example', 1)`,
      )
      await current.db.run(
        `INSERT INTO sites (name, url, is_active) VALUES ('Dns', 'https://dns.example', 1)`,
      )
      await current.db.run(
        `INSERT INTO accounts (identifier, created_at, updated_at, site_ids) VALUES ('001', ?, ?, '[1,2]')`,
        [timestamp, timestamp],
      )
      await current.db.run(
        `INSERT INTO domains (name, expires_on) VALUES ('guard.example', '2030-01-01')`,
      )
      await current.db.run(
        `UPDATE domains SET registrar_site_id = 1, registrar_account_id = 1, dns_site_id = 2, dns_account_id = 1 WHERE id = 1`,
      )

      // 直接 UPDATE accounts.site_ids 也生效：账号只挂站点 2 后，注册商一组（站点 1）
      // 的账号列被清空，站点列与 DNS 组（站点 2，账号仍挂着）保留。
      await current.db.run(`UPDATE accounts SET site_ids = '[2]' WHERE id = 1`)
      expect(
        await current.db.all(
          'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
        ),
      ).toEqual([
        { registrar_site_id: 1, registrar_account_id: null, dns_site_id: 2, dns_account_id: 1 },
      ])

      // 账号一个站点都不挂：按通用账号处理，不清。
      await current.db.run(`UPDATE accounts SET site_ids = '[]' WHERE id = 1`)
      expect(
        await current.db.all(
          'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
        ),
      ).toEqual([
        { registrar_site_id: 1, registrar_account_id: null, dns_site_id: 2, dns_account_id: 1 },
      ])
    })

    it('enforces database-level account site_ids constraints', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const timestamp = '2030-01-01T00:00:00.000Z'
      await current.db.run(
        `INSERT INTO accounts (identifier, created_at, updated_at) VALUES ('001', ?, ?)`,
        [timestamp, timestamp],
      )
      // CHECK 约束只接受合法 JSON 数组：非数组、非法 JSON 与 NULL 都被拒（迁移 0013 引入）。
      for (const invalid of ["site_ids = '{}'", "site_ids = 'not-json'", 'site_ids = NULL']) {
        await expect(current.db.run(`UPDATE accounts SET ${invalid}`)).rejects.toThrow()
      }
      // 数组内的元素类型由服务层校验，数据库层只约束「合法 JSON 数组」。
      await expect(
        current.db.run(`UPDATE accounts SET site_ids = '[1,"2"]'`),
      ).resolves.toBeDefined()
    })
  })
}
