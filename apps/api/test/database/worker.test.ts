import { build } from 'tsup'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { createD1Miniflare, MIGRATION_NAMES, readMigration } from '../helpers/database.js'
import { expect, it } from 'vitest'

const PASSWORD = 'correct-horse-battery'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

it('runs shared repository code and per-source login limits in a real local Worker', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-worker-test-'))
  let mf: Miniflare | undefined
  try {
    await build({
      entry: ['src/worker.ts'],
      format: ['esm'],
      platform: 'neutral',
      noExternal: ['hono', 'zod', '@loom/database', '@loom/contracts'],
      outDir: directory,
      silent: true,
    })
    const script = readFileSync(join(directory, 'worker.js'), 'utf8')
    mf = createD1Miniflare(script, { LOOM_SETUP_TOKEN: SETUP_TOKEN })
    const db = await mf.getD1Database('DB')
    const beforeMigration = await mf.dispatchFetch('http://localhost/api/health')
    expect(beforeMigration.status).toBe(503)
    expect(await beforeMigration.json()).toEqual({ status: 'error', database: 'error' })
    for (const name of MIGRATION_NAMES) {
      await db.prepare(readMigration(name)).run()
    }
    await db
      .prepare('INSERT INTO domains (id, name, expires_on, notes) VALUES (?, ?, ?, ?)')
      .bind(1, 'worker.example', '2030-01-01', null)
      .run()
    const response = await mf.dispatchFetch('http://localhost/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' })

    const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      mf!.dispatchFetch(`http://localhost${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      })
    const login = (address: string, password: string) =>
      postJson('/api/auth/login', { password }, { 'cf-connecting-ip': address })

    const setup = await postJson('/api/auth/setup', { setupToken: SETUP_TOKEN, password: PASSWORD })
    expect(setup.status).toBe(201)

    // 跨站 Origin 被拒且不消耗限速配额；同站 Origin 放行。
    const evilOrigin = await postJson(
      '/api/auth/login',
      { password: 'wrong-password' },
      {
        origin: 'https://evil.example',
        'cf-connecting-ip': '192.0.2.44',
      },
    )
    expect(evilOrigin.status).toBe(403)
    const sameOrigin = await postJson(
      '/api/auth/login',
      { password: PASSWORD },
      {
        origin: 'http://localhost',
        'cf-connecting-ip': '192.0.2.44',
      },
    )
    expect(sameOrigin.status).toBe(200)

    // CF-Connecting-IP 应把不同客户端分到不同的限速桶。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await login('203.0.113.10', 'wrong-password')).status).toBe(401)
    }
    expect((await login('203.0.113.10', PASSWORD)).status).toBe(429)
    expect((await login('198.51.100.20', PASSWORD)).status).toBe(200)

    // 缺少 D1 binding 时应明确失败，而不是以“健康”状态继续运行。
    const withoutDb = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script,
        compatibilityDate: '2025-04-01',
        cf: false,
      }),
    )
    try {
      const unavailable = await withoutDb.dispatchFetch('http://localhost/api/health')
      expect(unavailable.status).toBe(503)
      expect(await unavailable.json()).toEqual({ error: 'database_unavailable' })
    } finally {
      await withoutDb.dispose()
    }
  } finally {
    await mf?.dispose()
    rmSync(directory, { recursive: true, force: true })
  }
}, 30000)
