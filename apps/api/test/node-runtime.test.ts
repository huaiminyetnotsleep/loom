import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono, type Context } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OPERATION_LOG_DAY_MS } from '@loom/contracts/operation-logs'
import {
  createOperationLogCleanup,
  createOperationLogService,
  OPERATION_LOG_CLEANUP_FAILURE_WARNING,
} from '../src/modules/operation-logs/service.js'
import {
  isSecureRequest,
  lastForwardedFor,
  loadDotEnv,
  nodeAppOptions,
  OPERATION_LOG_CLEANUP_INTERVAL_MS,
  parseTrustProxy,
  startOperationLogCleanup,
} from '../src/platform/node-runtime.js'
import { applyFixtureMigrations, sqliteFixture } from './helpers/database.js'

/** 构造一个真实请求上下文，供平台辅助函数直接调用。 */
const probe = async (headers: Record<string, string> = {}): Promise<Context> => {
  const captured: Context[] = []
  const app = new Hono()
  app.use('*', async (c, next) => {
    captured.push(c)
    await next()
  })
  app.get('/probe', (c) => c.text('ok'))
  await app.request('/probe', { headers })
  return captured[0]
}

describe('loadDotEnv', () => {
  it('loads a file without overriding existing environment values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'loom-env-'))
    const first = 'LOOM_TEST_ENV_NEW'
    const second = 'LOOM_TEST_ENV_EXISTING'
    const oldFirst = process.env[first]
    const oldSecond = process.env[second]
    try {
      delete process.env[first]
      process.env[second] = 'shell'
      expect(loadDotEnv(join(dir, 'missing'))).toEqual([])
      writeFileSync(join(dir, '.env'), `${first}=file\n${second}=file\n`)
      expect(loadDotEnv(join(dir, '.env'))).toContain(first)
      expect(process.env[first]).toBe('file')
      expect(process.env[second]).toBe('shell')
    } finally {
      if (oldFirst === undefined) delete process.env[first]
      else process.env[first] = oldFirst
      if (oldSecond === undefined) delete process.env[second]
      else process.env[second] = oldSecond
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('parseTrustProxy', () => {
  it('is enabled only for the literal 1', () => {
    expect(parseTrustProxy('1')).toBe(true)
    expect(parseTrustProxy('0')).toBe(false)
    expect(parseTrustProxy('')).toBe(false)
    expect(parseTrustProxy(undefined)).toBe(false)
  })

  it('warns and disables on unknown values', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(parseTrustProxy('maybe')).toBe(false)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe('request helpers', () => {
  it('detects HTTPS from the request itself or the proxy announcement', async () => {
    expect(isSecureRequest(await probe())).toBe(false)
    expect(isSecureRequest(await probe({ 'x-forwarded-proto': 'https' }))).toBe(true)
    expect(isSecureRequest(await probe({ 'x-forwarded-proto': 'https, http' }))).toBe(true)
    expect(isSecureRequest(await probe({ 'x-forwarded-proto': 'http' }))).toBe(false)
  })

  it('takes the last X-Forwarded-For entry', async () => {
    expect(lastForwardedFor(await probe())).toBeUndefined()
    expect(lastForwardedFor(await probe({ 'x-forwarded-for': '203.0.113.7, 198.51.100.9' }))).toBe(
      '198.51.100.9',
    )
    expect(lastForwardedFor(await probe({ 'x-forwarded-for': ' ' }))).toBeUndefined()
  })
})

describe('nodeAppOptions', () => {
  it('warns about the removed LOOM_SECURE_COOKIES variable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    nodeAppOptions({ LOOM_TRUST_PROXY: undefined, LOOM_SECURE_COOKIES: '1' })
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('uses the forwarded address when the proxy is trusted', async () => {
    const identity = nodeAppOptions({ LOOM_TRUST_PROXY: '1' }).clientIdentity
    const address = await identity?.(
      await probe({ 'x-forwarded-for': '203.0.113.7, 198.51.100.9' }),
    )
    expect(address).toBe('198.51.100.9')
  })

  it('hints once about proxy headers while untrusted', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const identity = nodeAppOptions({ LOOM_TRUST_PROXY: undefined }).clientIdentity
    const context = await probe({ 'x-forwarded-for': '203.0.113.7' })
    // 未受信时回退到真实连接地址；测试上下文没有底层连接，直接调用会抛错。
    expect(() => identity?.(context)).toThrow()
    expect(warn).toHaveBeenCalledOnce()
    try {
      identity?.(context)
    } catch {
      // 测试环境无连接，忽略预期错误。
    }
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe('startOperationLogCleanup', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('runs once immediately and then every 24 hours until stopped', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async () => ({ ok: true }))
    const stop = startOperationLogCleanup({ run })
    expect(run).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(OPERATION_LOG_CLEANUP_INTERVAL_MS - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(OPERATION_LOG_CLEANUP_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(3)

    stop()
    await vi.advanceTimersByTimeAsync(OPERATION_LOG_CLEANUP_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(3)
    expect(OPERATION_LOG_CLEANUP_INTERVAL_MS).toBe(OPERATION_LOG_DAY_MS)
  })

  it('unrefs the timer so it does not keep the process alive and ignores rejected runs', async () => {
    const unref = vi.fn()
    const timer = { unref } as unknown as NodeJS.Timeout
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockReturnValue(timer)
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {})
    const run = vi.fn(async () => {
      throw new Error('runner rejected')
    })
    const stop = startOperationLogCleanup({ run }, { intervalMs: 1234 })
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 1234)
    expect(unref).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    stop()
    expect(clearIntervalSpy).toHaveBeenCalledWith(timer)
  })

  it('cleans a migrated SQLite database at startup and again on the next day using the controller clock', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const nowMs = Date.parse('2026-12-25T12:00:00.000Z')
    const fixture = await sqliteFixture()
    try {
      await applyFixtureMigrations(fixture.db)
      const record = (occurredAtMs: number, name: string, id: number) =>
        createOperationLogService(fixture.db, {
          now: () => new Date(occurredAtMs),
        }).record({
          module: 'domains',
          action: 'update',
          result: 'success',
          object_id: id,
          object_name: name,
          changed_fields: ['name'],
        })
      await expect(
        record(nowMs - OPERATION_LOG_DAY_MS * 30 - 1, 'startup-old.example', 1),
      ).resolves.toBe(true)
      await expect(record(nowMs - OPERATION_LOG_DAY_MS * 30, 'next-day.example', 2)).resolves.toBe(
        true,
      )
      await expect(record(nowMs, 'fresh.example', 3)).resolves.toBe(true)

      let currentMs = nowMs
      const cleanup = createOperationLogCleanup(fixture.db, {
        now: () => new Date(currentMs),
      })
      const names = async () =>
        (
          await fixture.db.all<{ object_name: string }>(
            'SELECT object_name FROM operation_log ORDER BY id',
          )
        ).map((row) => row.object_name)

      const stop = startOperationLogCleanup(cleanup)
      await vi.advanceTimersByTimeAsync(0)
      expect(await names()).toEqual(['next-day.example', 'fresh.example'])

      currentMs += OPERATION_LOG_DAY_MS
      await vi.advanceTimersByTimeAsync(OPERATION_LOG_DAY_MS - 1)
      expect(await names()).toEqual(['next-day.example', 'fresh.example'])
      await vi.advanceTimersByTimeAsync(1)
      expect(await names()).toEqual(['fresh.example'])

      currentMs += OPERATION_LOG_DAY_MS
      await vi.advanceTimersByTimeAsync(OPERATION_LOG_DAY_MS)
      expect(await names()).toEqual(['fresh.example'])
      expect(console.warn).not.toHaveBeenCalledWith(OPERATION_LOG_CLEANUP_FAILURE_WARNING)
      stop()
    } finally {
      await fixture.close()
    }
  })
})
