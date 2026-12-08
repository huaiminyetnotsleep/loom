import { build } from 'tsup'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { expect, it } from 'vitest'

it('runs shared repository code in a real local Worker with a D1 binding', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-worker-test-'))
  let mf: Miniflare | undefined
  try {
    await build({
      entry: ['src/worker.ts'],
      format: ['esm'],
      platform: 'neutral',
      noExternal: ['hono', 'zod'],
      outDir: directory,
      silent: true,
    })
    mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: readFileSync(join(directory, 'worker.js'), 'utf8'),
        compatibilityDate: '2025-04-01',
        d1Databases: ['DB'],
        cf: false,
      }),
    )
    const db = await mf.getD1Database('DB')
    const beforeMigration = await mf.dispatchFetch('http://localhost/api/health')
    expect(beforeMigration.status).toBe(503)
    expect(await beforeMigration.json()).toEqual({ status: 'error', database: 'error' })
    for (const name of ['0001_domains.sql', '0002_notes.sql']) {
      const sql = readFileSync(
        new URL(`../../../../packages/database/migrations/${name}`, import.meta.url),
        'utf8',
      )
      await db.prepare(sql).run()
    }
    await db
      .prepare('INSERT INTO domains (id, name, expires_on, notes) VALUES (?, ?, ?, ?)')
      .bind(1, 'worker.example', '2030-01-01', null)
      .run()
    const response = await mf.dispatchFetch('http://localhost/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' })
  } finally {
    await mf?.dispose()
    rmSync(directory, { recursive: true, force: true })
  }
}, 30000)
