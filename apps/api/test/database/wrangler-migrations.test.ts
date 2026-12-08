import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

it('applies incremental D1 migrations once and rolls back a failed migration', () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-d1-migrations-'))
  const migrations = join(directory, 'migrations')
  mkdirSync(migrations)
  const config = join(directory, 'wrangler.json')
  writeFileSync(
    config,
    JSON.stringify({
      name: 'loom-test',
      compatibility_date: '2025-04-01',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'loom-test',
          database_id: '00000000-0000-0000-0000-000000000000',
          migrations_dir: migrations,
        },
      ],
    }),
  )
  const cli = resolve('node_modules/wrangler/bin/wrangler.js')
  const run = (...args: string[]) =>
    execFileSync(
      process.execPath,
      [cli, 'd1', ...args, '--config', config, '--local', '--persist-to', join(directory, 'state')],
      { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
    )
  const apply = () => run('migrations', 'apply', 'DB', '--force')
  const query = (sql: string) =>
    JSON.parse(run('execute', 'DB', '--command', sql, '--json'))[0].results
  try {
    copyFileSync(
      new URL('../../../../packages/database/migrations/0001_domains.sql', import.meta.url),
      join(migrations, '0001_domains.sql'),
    )
    apply()
    run(
      'execute',
      'DB',
      '--command',
      "INSERT INTO domains (id, name, expires_on) VALUES (1, 'existing.example', '2030-01-01')",
    )
    copyFileSync(
      new URL('../../../../packages/database/migrations/0002_notes.sql', import.meta.url),
      join(migrations, '0002_notes.sql'),
    )
    apply()
    apply()
    expect(query('SELECT name FROM d1_migrations ORDER BY id')).toEqual([
      { name: '0001_domains.sql' },
      { name: '0002_notes.sql' },
    ])
    expect(query('SELECT * FROM domains')).toEqual([
      { id: 1, name: 'existing.example', expires_on: '2030-01-01', notes: null },
    ])
    writeFileSync(
      join(migrations, '0003_failure.sql'),
      "CREATE TABLE probe (id INTEGER); INSERT INTO domains (id, name, expires_on) VALUES (1, 'duplicate.example', '2030-01-01');",
    )
    expect(() => apply()).toThrow()
    expect(query("SELECT name FROM sqlite_master WHERE name = 'probe'")).toEqual([])
    expect(query('SELECT name FROM d1_migrations ORDER BY id')).toHaveLength(2)
    expect(query('SELECT * FROM domains')).toHaveLength(1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}, 120000)
