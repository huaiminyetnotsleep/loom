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
  NOTIFICATION_TICK_INTERVAL_MS,
  OPERATION_LOG_CLEANUP_INTERVAL_MS,
  parseTrustProxy,
  startNotificationTick,
  startOperationLogCleanup,
} from '../src/platform/node-runtime.js'
import { startNodeBackgroundTasks } from '../src/node-background.js'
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

  it('runs the afterRun hook after each cleanup and swallows its failures', async () => {
    vi.useFakeTimers()
    const order: string[] = []
    const run = vi.fn(async () => {
      order.push('cleanup')
      return { ok: true }
    })
    const afterRun = vi.fn(async () => {
      order.push('after')
      throw new Error('after failure')
    })
    const stop = startOperationLogCleanup({ run }, { afterRun })
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['cleanup', 'after'])
    expect(afterRun).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(OPERATION_LOG_CLEANUP_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(2)
    expect(afterRun).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['cleanup', 'after', 'cleanup', 'after'])
    stop()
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

describe('startNodeBackgroundTasks', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('wires startup operation log cleanup, notification cleanup and hourly UTC ticks', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T10:32:00.000Z'))
    const fixture = await sqliteFixture()
    try {
      await applyFixtureMigrations(fixture.db)
      const nowMs = Date.parse('2026-12-27T10:32:00.000Z')
      const nowIso = new Date(nowMs).toISOString()
      const oldIso = new Date(nowMs - 31 * OPERATION_LOG_DAY_MS).toISOString()
      const stuckIso = new Date(nowMs - 6 * 60 * 1000).toISOString()
      await fixture.db.run(
        `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
         VALUES ('webhook', 'Webhook', 'v1:AAAA', '****1234', 1, ?, ?)`,
        [nowIso, nowIso],
      )
      const [channel] = await fixture.db.all<{ id: number }>(
        'SELECT id FROM notification_channels ORDER BY id LIMIT 1',
      )
      if (!channel) throw new Error('channel missing')
      const payload = JSON.stringify({ title: '记录', lines: [] })
      const insertRecord = (eventKey: string, status: string, attempts: number, at: string) =>
        fixture.db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, 'operation', ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
          [channel.id, eventKey, payload, status, attempts, at, at, at],
        )
      await insertRecord('old-record', 'sent', 1, oldIso)
      await insertRecord('stuck-record', 'sending', 1, stuckIso)

      const cleanupRun = vi.fn(async () => ({ ok: true }))
      const stop = startNodeBackgroundTasks(fixture.db, { run: cleanupRun })
      // 自动任务先写入一条 running 任务日志，再执行操作日志清理，因此让出一拍再断言。
      await vi.advanceTimersByTimeAsync(0)
      expect(cleanupRun).toHaveBeenCalledTimes(1)

      const events = () =>
        fixture.db.all<{ event_key: string; status: string; updated_at: string }>(
          'SELECT event_key, status, updated_at FROM notification_records ORDER BY id',
        )
      expect(await events()).toEqual([
        { event_key: 'stuck-record', status: 'sending', updated_at: stuckIso },
      ])

      await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
      // 启动时没有立刻跑一遍通知扫描：过了旧版 5 分钟节拍仍不释放卡住的记录。
      expect(await events()).toEqual([
        { event_key: 'stuck-record', status: 'sending', updated_at: stuckIso },
      ])
      expect(cleanupRun).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(25 * 60 * 1000)
      expect(await events()).toEqual([
        {
          event_key: 'stuck-record',
          status: 'pending',
          updated_at: '2026-12-27T11:00:00.000Z',
        },
      ])
      expect(cleanupRun).toHaveBeenCalledTimes(1)

      stop()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      await fixture.close()
    }
  })
})

describe('startNotificationTick', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const captureTimers = () => {
    const timers: Array<{ callback: () => void; delay: number; unref: ReturnType<typeof vi.fn> }> =
      []
    const handles: Array<ReturnType<typeof setTimeout>> = []
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      callback: () => void,
      delay?: number,
    ) => {
      const unref = vi.fn()
      timers.push({ callback, delay: Number(delay), unref })
      const handle = { unref } as unknown as ReturnType<typeof setTimeout>
      handles.push(handle)
      return handle
    }) as typeof setTimeout)
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => undefined)
    return { timers, handles, setTimeoutSpy, clearTimeoutSpy }
  }

  it('waits for the next UTC whole hour and then runs every hour until stopped', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T10:32:00.000Z'))
    const run = vi.fn(async () => undefined)
    const stop = startNotificationTick(run)
    expect(run).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(27 * 60 * 1000 + 59 * 1000)
    expect(run).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(Date.now()).toBe(Date.parse('2026-12-27T11:00:00.000Z'))

    await vi.advanceTimersByTimeAsync(NOTIFICATION_TICK_INTERVAL_MS - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)
    expect(Date.now()).toBe(Date.parse('2026-12-27T12:00:00.000Z'))

    stop()
    await vi.advanceTimersByTimeAsync(2 * NOTIFICATION_TICK_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(NOTIFICATION_TICK_INTERVAL_MS).toBe(60 * 60 * 1000)
  })

  it('starts exactly at the next whole hour when launched on an hour boundary', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T11:00:00.000Z'))
    const run = vi.fn(async () => undefined)
    const stop = startNotificationTick(run)

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - 1)
    expect(run).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(1)
    expect(Date.now()).toBe(Date.parse('2026-12-27T12:00:00.000Z'))
    stop()
  })

  it('recomputes the next whole hour after a late run so drift does not accumulate', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T10:32:00.000Z'))
    let firstRun = true
    const run = vi.fn(async () => {
      if (firstRun) {
        firstRun = false
        // 模拟事件循环把 11:00 的回调延迟了 7 秒才执行。
        vi.setSystemTime(new Date('2026-12-27T11:00:07.000Z'))
      }
    })
    const stop = startNotificationTick(run)

    await vi.advanceTimersByTimeAsync(28 * 60 * 1000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(Date.now()).toBe(Date.parse('2026-12-27T11:00:07.000Z'))

    await vi.advanceTimersByTimeAsync(59 * 60 * 1000 + 52 * 1000)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(2)
    expect(Date.now()).toBe(Date.parse('2026-12-27T12:00:00.000Z'))
    stop()
  })

  it('does not run an early wake-up and reschedules to the planned UTC whole hour', () => {
    const { timers } = captureTimers()
    let nowMs = Date.parse('2026-12-27T10:32:00.000Z')
    const run = vi.fn()
    const stop = startNotificationTick(run, { now: () => new Date(nowMs) })

    expect(timers.map((timer) => timer.delay)).toEqual([28 * 60 * 1000])
    expect(timers[0]?.unref).toHaveBeenCalledOnce()

    // 模拟定时器提前 1ms 唤醒：实际时钟 10:59:59.999，未到 11:00，不执行扫描。
    nowMs = Date.parse('2026-12-27T10:59:59.999Z')
    timers[0]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers.map((timer) => timer.delay)).toEqual([28 * 60 * 1000, 1])
    expect(timers[1]?.unref).toHaveBeenCalledOnce()

    // 真正到达 11:00 后执行一次；传给业务的是无参调用，下一趟对齐 12:00。
    nowMs = Date.parse('2026-12-27T11:00:00.000Z')
    timers[1]?.callback()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]).toEqual([])
    expect(timers.map((timer) => timer.delay)).toEqual([28 * 60 * 1000, 1, 60 * 60 * 1000])
    expect(timers[2]?.unref).toHaveBeenCalledOnce()
    stop()
  })

  it('cancels the rescheduled timer when stopped after an early wake-up', () => {
    const { timers, handles, clearTimeoutSpy } = captureTimers()
    const nowMs = Date.parse('2026-12-27T10:59:59.999Z')
    const run = vi.fn()
    const stop = startNotificationTick(run, { now: () => new Date(nowMs) })

    expect(timers.map((timer) => timer.delay)).toEqual([1])
    timers[0]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers.map((timer) => timer.delay)).toEqual([1, 1])

    stop()
    expect(clearTimeoutSpy).toHaveBeenCalledWith(handles[1])
    timers[1]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers).toHaveLength(2)
  })

  it('runs once on a late callback using actual time and realigns without catch-up runs', () => {
    const { timers } = captureTimers()
    let nowMs = Date.parse('2026-12-27T10:32:00.000Z')
    const run = vi.fn()
    const stop = startNotificationTick(run, { now: () => new Date(nowMs) })

    // 11:00 的回调迟到 7 秒：按实际时间执行一次，下一次按当前时钟对齐到 12:00。
    nowMs = Date.parse('2026-12-27T11:00:07.000Z')
    timers[0]?.callback()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]).toEqual([])
    expect(timers[1]?.delay).toBe(59 * 60 * 1000 + 53 * 1000)

    // 12:00 的回调迟到 30 分钟：只执行一趟，不补跑错过的趟次，下一趟为 13:00。
    nowMs = Date.parse('2026-12-27T12:30:00.000Z')
    timers[1]?.callback()
    expect(run).toHaveBeenCalledTimes(2)
    expect(timers[2]?.delay).toBe(30 * 60 * 1000)
    stop()
  })

  it('realigns from the current clock without busy looping after a clock rollback', () => {
    const { timers } = captureTimers()
    let nowMs = Date.parse('2026-12-27T10:32:00.000Z')
    const run = vi.fn()
    const stop = startNotificationTick(run, { now: () => new Date(nowMs) })

    expect(timers.map((timer) => timer.delay)).toEqual([28 * 60 * 1000])
    // 原定 11:00 的回调触发时时钟已回拨到 09:30：未到目标不执行，按当前时钟重排到 10:00。
    nowMs = Date.parse('2026-12-27T09:30:00.000Z')
    timers[0]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers.map((timer) => timer.delay)).toEqual([28 * 60 * 1000, 30 * 60 * 1000])

    // 到达回拨后的 10:00 才执行一次，下一趟对齐 11:00。
    nowMs = Date.parse('2026-12-27T10:00:00.000Z')
    timers[1]?.callback()
    expect(run).toHaveBeenCalledTimes(1)
    expect(timers[2]?.delay).toBe(60 * 60 * 1000)
    stop()
  })

  it('reschedules by a finite full interval without running when the clock is invalid', () => {
    const { timers } = captureTimers()
    let now = new Date(Number.NaN)
    const run = vi.fn()
    const stop = startNotificationTick(run, { now: () => now })

    expect(timers.map((timer) => timer.delay)).toEqual([NOTIFICATION_TICK_INTERVAL_MS])
    expect(Number.isFinite(timers[0]?.delay)).toBe(true)
    // 无效时钟下回调仍不执行、不忙等，继续按完整间隔重排。
    timers[0]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers.map((timer) => timer.delay)).toEqual([
      NOTIFICATION_TICK_INTERVAL_MS,
      NOTIFICATION_TICK_INTERVAL_MS,
    ])

    // 时钟恢复后本次不执行旧计划，按当前时钟对齐下一个整点（10:32 → 11:00）。
    now = new Date('2026-12-27T10:32:00.000Z')
    timers[1]?.callback()
    expect(run).not.toHaveBeenCalled()
    expect(timers[2]?.delay).toBe(28 * 60 * 1000)

    now = new Date('2026-12-27T11:00:00.000Z')
    timers[2]?.callback()
    expect(run).toHaveBeenCalledTimes(1)
    expect(timers[3]?.delay).toBe(60 * 60 * 1000)
    stop()
  })

  it('stops scheduling future ticks when stopped from inside a run', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T10:32:00.000Z'))
    const controller: { stop: () => void } = { stop: () => undefined }
    const run = vi.fn(() => {
      controller.stop()
    })
    controller.stop = startNotificationTick(run)

    await vi.advanceTimersByTimeAsync(28 * 60 * 1000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(3 * NOTIFICATION_TICK_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('unrefs its timer so it does not keep the process alive', () => {
    const unref = vi.fn()
    const timer = { unref } as unknown as ReturnType<typeof setTimeout>
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockReturnValue(timer)
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => {})
    const stop = startNotificationTick(() => undefined, {
      now: () => new Date('2026-12-27T10:32:00.000Z'),
    })
    expect(setTimeoutSpy).toHaveBeenCalledOnce()
    expect(setTimeoutSpy.mock.calls[0]?.[1]).toBe(28 * 60 * 1000)
    expect(unref).toHaveBeenCalledOnce()
    stop()
    expect(clearTimeoutSpy).toHaveBeenCalledWith(timer)
  })

  it('keeps ticking when a run throws synchronously or rejects', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T10:59:59.000Z'))
    let calls = 0
    const run = vi.fn(() => {
      calls += 1
      if (calls === 1) throw new Error('sync failure')
      if (calls === 2) return Promise.reject(new Error('async failure'))
      return Promise.resolve()
    })
    const stop = startNotificationTick(run)

    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(NOTIFICATION_TICK_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(NOTIFICATION_TICK_INTERVAL_MS)
    expect(run).toHaveBeenCalledTimes(3)
    stop()
  })
})
