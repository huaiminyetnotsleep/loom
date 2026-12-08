// Minimal common SQL surface for the isolated compatibility experiment.
export type SqlValue = string | number | null

export interface Database {
  run(sql: string, parameters?: SqlValue[]): Promise<void>
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]>
}

export interface Domain {
  id: number
  name: string
  expires_on: string
  notes: string | null
}

export function domains(db: Database) {
  return {
    async create(domain: Domain) {
      await db.run('INSERT INTO domains (id, name, expires_on, notes) VALUES (?, ?, ?, ?)', [
        domain.id,
        domain.name,
        domain.expires_on,
        domain.notes,
      ])
    },
    async get(id: number) {
      return (await db.all<Domain>('SELECT * FROM domains WHERE id = ?', [id]))[0] ?? null
    },
    async list() {
      return db.all<Domain>('SELECT * FROM domains ORDER BY id')
    },
    async update(id: number, name: string, expiresOn: string, notes: string | null) {
      await db.run('UPDATE domains SET name = ?, expires_on = ?, notes = ? WHERE id = ?', [
        name,
        expiresOn,
        notes,
        id,
      ])
    },
    async delete(id: number) {
      await db.run('DELETE FROM domains WHERE id = ?', [id])
    },
  }
}
