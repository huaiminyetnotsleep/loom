import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface Migration {
  name: string
  sql: string
}

// Experimental Node-only runner. Trusted migration files must not manage transactions themselves.
export function applyMigrations(db: DatabaseSync, migrations: Migration[]): string[] {
  const names = migrations.map((migration) => migration.name)
  if (names.some((name) => !/^\d+_[a-z0-9_-]+\.sql$/.test(name))) {
    throw new Error('Invalid migration name')
  }
  if (
    new Set(names).size !== names.length ||
    names.some((name, index) => index > 0 && names[index - 1] >= name)
  ) {
    throw new Error('Migrations must have unique names in ascending order')
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS loom_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)',
    )
    const history = db.prepare('SELECT name, checksum FROM loom_migrations ORDER BY name').all()
    if (history.length > migrations.length) throw new Error('Migration history is missing files')
    const checksum = (sql: string) => createHash('sha256').update(sql).digest('hex')
    for (const [index, row] of history.entries()) {
      const migration = migrations[index]
      if (row.name !== migration.name || row.checksum !== checksum(migration.sql)) {
        throw new Error(`Migration history mismatch: ${String(row.name)}`)
      }
    }
    const applied: string[] = []
    for (const migration of migrations.slice(history.length)) {
      db.exec(migration.sql)
      db.prepare('INSERT INTO loom_migrations (name, checksum) VALUES (?, ?)').run(
        migration.name,
        checksum(migration.sql),
      )
      applied.push(migration.name)
    }
    db.exec('COMMIT')
    return applied
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
