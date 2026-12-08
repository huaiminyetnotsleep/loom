// Minimal common SQL surface for the shared domain repository.
export type SqlValue = string | number | null

export interface Database {
  run(sql: string, parameters?: SqlValue[]): Promise<{ lastRowId: number | null }>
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
    async create(input: { name: string; expires_on: string; notes: string | null }) {
      const { lastRowId } = await db.run(
        'INSERT INTO domains (name, expires_on, notes) VALUES (?, ?, ?)',
        [input.name, input.expires_on, input.notes],
      )
      const created = await this.get(Number(lastRowId))
      if (!created) throw new Error('Failed to read back created domain')
      return created
    },
    async get(id: number) {
      return (await db.all<Domain>('SELECT * FROM domains WHERE id = ?', [id]))[0] ?? null
    },
    async findByName(name: string) {
      return (await db.all<Domain>('SELECT * FROM domains WHERE name = ?', [name]))[0] ?? null
    },
    async count() {
      const rows = await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM domains')
      return rows[0]?.n ?? 0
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
