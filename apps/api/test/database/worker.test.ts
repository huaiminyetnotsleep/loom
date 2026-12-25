import { build } from 'tsup'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { createD1Miniflare } from '../helpers/database.js'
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
      loader: { '.sql': 'text' },
      outDir: directory,
      silent: true,
    })
    const script = readFileSync(join(directory, 'worker.js'), 'utf8')
    mf = createD1Miniflare(script, { LOOM_SETUP_TOKEN: SETUP_TOKEN })
    // Worker 首次访问自动执行迁移：空 D1 也会自动建表，健康检查直接通过。
    const beforeMigration = await mf.dispatchFetch('http://localhost/api/health')
    expect(beforeMigration.status).toBe(200)
    expect(await beforeMigration.json()).toEqual({ status: 'ok', database: 'ok' })
    const db = await mf.getD1Database('DB')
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

    // 验证 Worker 打包的迁移清单和账号路由可直接用于全新 D1。
    const cookie = setup.headers.get('set-cookie')?.split(';')[0]
    if (!cookie) throw new Error('setup did not return a session cookie')
    const account = await postJson('/api/accounts', { identifier: '001Worker' }, { cookie })
    expect(account.status).toBe(201)
    expect(await account.json()).toMatchObject({
      identifier: '001Worker',
      tags: [],
      is_active: true,
    })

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
    const finalLogin = await postJson(
      '/api/auth/login',
      { password: PASSWORD },
      {
        'cf-connecting-ip': '198.51.100.20',
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    )
    expect(finalLogin.status).toBe(200)

    // Worker 在响应返回前等待日志写入完成：账号创建的日志占 id 2，认证事件仍有 8 条
    // （初始化、同源登录、5 次密码失败与另一来源成功）。
    const logsResponse = await mf.dispatchFetch(
      'http://localhost/api/operation-logs?module=auth&range=7d',
      { headers: { cookie } },
    )
    expect(logsResponse.status).toBe(200)
    const logsBody = (await logsResponse.json()) as {
      total: number
      logs: Array<{
        id: number
        action: string
        result: string
        reason_code: string | null
        client_ip: string | null
        device_type: string | null
        browser: string | null
        browser_version: string | null
      }>
    }
    expect(logsBody.total).toBe(8)
    expect(logsBody.logs[0]).toMatchObject({
      id: 9,
      action: 'login',
      result: 'success',
      reason_code: null,
      client_ip: '198.51.100.20',
      device_type: 'desktop',
      browser: 'chrome',
      browser_version: '131.0.0.0',
    })
    expect(
      logsBody.logs.slice(1, 6).map((log) => ({
        action: log.action,
        result: log.result,
        reason_code: log.reason_code,
        client_ip: log.client_ip,
      })),
    ).toEqual(
      Array.from({ length: 5 }, () => ({
        action: 'login',
        result: 'failure',
        reason_code: 'invalid_credentials',
        client_ip: '203.0.113.10',
      })),
    )
    expect(logsBody.logs[6]).toMatchObject({
      id: 3,
      action: 'login',
      result: 'success',
      client_ip: '192.0.2.44',
    })
    expect(logsBody.logs[7]).toMatchObject({
      id: 1,
      action: 'setup',
      result: 'success',
      // 本地 Miniflare 自动为未显式指定来源的请求注入 CF-Connecting-IP: 127.0.0.1。
      client_ip: '127.0.0.1',
    })
    const accountLogResponse = await mf.dispatchFetch('http://localhost/api/operation-logs/2', {
      headers: { cookie },
    })
    expect(accountLogResponse.status).toBe(200)
    expect(await accountLogResponse.json()).toMatchObject({
      id: 2,
      module: 'accounts',
      action: 'create',
      result: 'success',
      object_id: 1,
      object_name: null,
      changed_fields: ['identifier'],
      targets: null,
    })
    const detailResponse = await mf.dispatchFetch('http://localhost/api/operation-logs/1', {
      headers: { cookie },
    })
    expect(detailResponse.status).toBe(200)
    expect(await detailResponse.json()).toMatchObject({
      id: 1,
      module: 'auth',
      action: 'setup',
      result: 'success',
      client_ip: '127.0.0.1',
      targets: null,
    })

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
