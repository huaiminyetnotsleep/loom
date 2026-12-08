import { afterEach, describe, expect, it } from 'vitest'
import { domains } from '@loom/database/domains'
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

    it('enforces database-level domain constraints', async () => {
      const current = await createFixture()
      fixture = current
      await applyFixtureMigrations(current.db)
      const repo = domains(current.db)
      const created = await repo.create({
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
      })
      expect(await repo.findByName('example.com')).toEqual(created)
      expect(await repo.count()).toBe(1)
      await expect(
        repo.create({ name: 'example.com', expires_on: '2030-01-01', notes: null }),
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
    })
  })
}
