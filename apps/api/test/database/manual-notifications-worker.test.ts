import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Response as MiniflareResponse, type V4FetchHandler } from 'miniflare'
import { build } from 'tsup'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, formatExpiryDays } from '@loom/contracts/domains'
import { appSettings } from '@loom/database/notifications'
import { d1Database } from '../../src/platform/adapters.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import {
  addDomain,
  countTable,
  createWebhookChannel,
  insertPendingRecord,
  listTaskLogRows,
  setNotificationSettings,
} from '../helpers/automatic.js'
import { createD1Miniflare } from '../helpers/database.js'

const PASSWORD = 'correct-horse-battery'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const WEBHOOK_URL = 'https://hooks.example.com/worker'
const originalFetch = globalThis.fetch

interface WebhookPayload {
  id: string
  type: string
  created_at: string
  data: { title: string; lines: string[]; url?: string }
}

interface TaskLogBody {
  id: number
  task_type: string
  trigger_source: string
  runtime: string
  result: string
  error_code: string | null
  summary: {
    target_local_date: string | null
    domain_count: number | null
    sent: number | null
    failed: number | null
  } | null
  channels: Array<{
    channel_id: number
    type: string
    status: string
    error_code: string | null
  }> | null
}

describe('Worker local manual notifications', () => {
  let directory = ''
  let script = ''

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'loom-worker-manual-test-'))
    await build({
      entry: ['src/worker.ts'],
      format: ['esm'],
      platform: 'neutral',
      noExternal: ['hono', 'zod', '@loom/database', '@loom/contracts'],
      loader: { '.sql': 'text' },
      outDir: directory,
      silent: true,
    })
    script = readFileSync(join(directory, 'worker.js'), 'utf8')
  }, 30000)

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      throw new Error(`unexpected host outbound fetch: ${url}`)
    }
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('previews and executes both manual types through the bundled Worker without touching automatic queues', async () => {
    const deliveries: Array<{ url: string; body: string }> = []
    const outboundService: V4FetchHandler = async (request) => {
      deliveries.push({ url: request.url, body: await request.text() })
      return new MiniflareResponse('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const mf = createD1Miniflare(script, { LOOM_SETUP_TOKEN: SETUP_TOKEN }, { outboundService })
    try {
      const db = d1Database(await mf.getD1Database('DB'))
      const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
        mf.dispatchFetch(`http://localhost${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify(body),
        })
      const setup = await postJson('/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setup.status).toBe(201)
      const cookie = setup.headers.get('set-cookie')?.split(';')[0]
      if (!cookie) throw new Error('setup did not return a session cookie')

      const nowIso = new Date().toISOString()
      const today = nowIso.slice(0, 10)
      const channel = await createWebhookChannel(db, WEBHOOK_URL, true, nowIso)
      await setNotificationSettings(db, { enabled: false, siteUrl: null }, nowIso)
      await appSettings(db).set(SYSTEM_TIME_ZONE_KEY, JSON.stringify('UTC'), nowIso)
      await addDomain(db, 'worker-expiring.example', addDays(today, 30))

      // 1. 标准测试通知：总开关关闭时仍可预览和执行。
      const testPreviewResponse = await postJson(
        '/api/task-logs/manual/preview',
        { task_type: 'manual_notification_test', channel_ids: [channel.id] },
        { cookie },
      )
      expect(testPreviewResponse.status).toBe(200)
      expect(testPreviewResponse.headers.get('cache-control')).toContain('no-store')
      const testPreview = (await testPreviewResponse.json()) as {
        task_type: string
        channel_ids: number[]
        target_local_date: string | null
        domain_count: number | null
        skip_reason: string | null
        confirm_token: string
        channels: Array<{
          id: number
          type: string
          name: string
          hint: string
          content: { title: string; lines: string[]; url?: string } | null
        }>
      }
      expect(testPreview).toMatchObject({
        task_type: 'manual_notification_test',
        channel_ids: [channel.id],
        target_local_date: null,
        domain_count: null,
        skip_reason: null,
      })
      expect(testPreview.confirm_token).toMatch(/^v1\.[A-Za-z0-9_-]{43}$/)
      expect(testPreview.channels).toEqual([
        {
          id: channel.id,
          type: 'webhook',
          name: channel.name,
          hint: channel.hint,
          content: {
            title: 'Loom 测试消息',
            lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
          },
        },
      ])
      expect(await countTable(db, 'task_log')).toBe(0)
      expect(deliveries).toHaveLength(0)

      const testExecuteResponse = await postJson(
        '/api/task-logs/manual/execute',
        {
          task_type: 'manual_notification_test',
          channel_ids: [channel.id],
          request_id: 'worker-request-test-0001',
          confirm_token: testPreview.confirm_token,
        },
        { cookie },
      )
      expect(testExecuteResponse.status).toBe(200)
      expect(testExecuteResponse.headers.get('cache-control')).toContain('no-store')
      const testExecute = (await testExecuteResponse.json()) as {
        replayed: boolean
        task_log: TaskLogBody
      }
      expect(testExecute.replayed).toBe(false)
      expect(testExecute.task_log).toMatchObject({
        task_type: 'manual_notification_test',
        trigger_source: 'manual',
        runtime: 'worker',
        result: 'success',
        error_code: null,
        summary: {
          target_local_date: null,
          domain_count: null,
          sent: 1,
          failed: 0,
        },
      })
      expect(testExecute.task_log.channels).toEqual([
        { channel_id: channel.id, type: 'webhook', status: 'sent', error_code: null },
      ])
      expect(deliveries).toHaveLength(1)
      expect(deliveries[0]?.url).toBe(WEBHOOK_URL)
      const testPayload = JSON.parse(deliveries[0]?.body ?? '{}') as WebhookPayload
      expect(testPayload).toMatchObject({
        id: `manual-${testExecute.task_log.id}-${channel.id}`,
        type: 'test',
        data: {
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
        },
      })
      expect(Number.isFinite(Date.parse(testPayload.created_at))).toBe(true)

      // 2. 域名到期提醒：开启总开关并放入一条待派发哨兵记录，手动操作不得触碰它。
      await setNotificationSettings(
        db,
        {
          enabled: true,
          reminderTime: '23:59',
          siteUrl: 'https://loom.example',
        },
        new Date().toISOString(),
      )
      const sentinel = await insertPendingRecord(
        db,
        channel.id,
        'worker-sentinel-operation',
        new Date(Date.now() - 60_000).toISOString(),
      )
      const sentinelState = () =>
        db.all<{ status: string; attempts: number; sent_at: string | null }>(
          'SELECT status, attempts, sent_at FROM notification_records WHERE id = ?',
          [sentinel.id],
        )

      const digestPreviewResponse = await postJson(
        '/api/task-logs/manual/preview/',
        { task_type: 'manual_domain_expiry_reminder', channel_ids: [channel.id] },
        { cookie },
      )
      expect(digestPreviewResponse.status).toBe(200)
      expect(digestPreviewResponse.headers.get('cache-control')).toContain('no-store')
      const digestPreview = (await digestPreviewResponse.json()) as {
        target_local_date: string | null
        domain_count: number | null
        skip_reason: string | null
        confirm_token: string
        channels: Array<{ content: { title: string; lines: string[]; url?: string } | null }>
      }
      expect(digestPreview.target_local_date).toBe(today)
      expect(digestPreview.domain_count).toBe(1)
      expect(digestPreview.skip_reason).toBeNull()
      expect(digestPreview.channels[0]?.content).toEqual({
        title: '域名到期提醒（共 1 个）',
        lines: [`worker-expiring.example：${formatExpiryDays(30)}`],
        url: 'https://loom.example/',
      })
      expect(await countTable(db, 'task_log')).toBe(1)
      expect(deliveries).toHaveLength(1)
      expect(await sentinelState()).toEqual([{ status: 'pending', attempts: 0, sent_at: null }])

      const digestExecuteResponse = await postJson(
        '/api/task-logs/manual/execute',
        {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [channel.id],
          request_id: 'worker-request-digest-0001',
          confirm_token: digestPreview.confirm_token,
        },
        { cookie },
      )
      expect(digestExecuteResponse.status).toBe(200)
      const digestExecute = (await digestExecuteResponse.json()) as {
        replayed: boolean
        task_log: TaskLogBody
      }
      expect(digestExecute.replayed).toBe(false)
      expect(digestExecute.task_log).toMatchObject({
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'worker',
        result: 'success',
        error_code: null,
        summary: {
          target_local_date: today,
          domain_count: 1,
          sent: 1,
          failed: 0,
        },
      })
      expect(digestExecute.task_log.channels).toEqual([
        { channel_id: channel.id, type: 'webhook', status: 'sent', error_code: null },
      ])
      expect(deliveries).toHaveLength(2)
      expect(deliveries[1]?.url).toBe(WEBHOOK_URL)
      const digestPayload = JSON.parse(deliveries[1]?.body ?? '{}') as WebhookPayload
      expect(digestPayload).toMatchObject({
        id: `manual-${digestExecute.task_log.id}-${channel.id}`,
        type: 'domain_expiry_digest',
        data: {
          title: '域名到期提醒（共 1 个）',
          lines: [`worker-expiring.example：${formatExpiryDays(30)}`],
          url: 'https://loom.example/',
        },
      })
      expect(Number.isFinite(Date.parse(digestPayload.created_at))).toBe(true)
      expect(await sentinelState()).toEqual([{ status: 'pending', attempts: 0, sent_at: null }])

      // 同一请求 ID 经尾斜杠路径重放不再次外呼，也不触发哨兵派发。
      const replayResponse = await postJson(
        '/api/task-logs/manual/execute/',
        {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [channel.id],
          request_id: 'worker-request-digest-0001',
          confirm_token: digestPreview.confirm_token,
        },
        { cookie },
      )
      expect(replayResponse.status).toBe(200)
      const replay = (await replayResponse.json()) as {
        replayed: boolean
        task_log: { id: number }
      }
      expect(replay.replayed).toBe(true)
      expect(replay.task_log.id).toBe(digestExecute.task_log.id)
      expect(deliveries).toHaveLength(2)

      const lookupResponse = await mf.dispatchFetch(
        'http://localhost/api/task-logs/manual/requests/worker-request-digest-0001/',
        { headers: { cookie } },
      )
      expect(lookupResponse.status).toBe(200)
      expect(lookupResponse.headers.get('cache-control')).toContain('no-store')
      const lookup = (await lookupResponse.json()) as TaskLogBody
      expect(lookup).toMatchObject({
        id: digestExecute.task_log.id,
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'worker',
        result: 'success',
        summary: { target_local_date: today, domain_count: 1, sent: 1, failed: 0 },
      })
      expect(JSON.stringify(lookup)).not.toContain('worker-request-digest-0001')

      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(await sentinelState()).toEqual([{ status: 'pending', attempts: 0, sent_at: null }])
      const rows = await listTaskLogRows(db)
      expect(rows).toHaveLength(2)
      expect(rows[0]).toMatchObject({
        task_type: 'manual_notification_test',
        trigger_source: 'manual',
        runtime: 'worker',
        result: 'success',
        request_id: 'worker-request-test-0001',
        planned_at: null,
        channels: expect.any(String) as string,
        steps: null,
      })
      expect(rows[1]).toMatchObject({
        task_type: 'manual_domain_expiry_reminder',
        trigger_source: 'manual',
        runtime: 'worker',
        result: 'success',
        request_id: 'worker-request-digest-0001',
        planned_at: null,
        channels: expect.any(String) as string,
        steps: null,
      })
      expect(await countTable(db, 'notification_records')).toBe(1)
      expect(deliveries.map((item) => item.url)).toEqual([WEBHOOK_URL, WEBHOOK_URL])
    } finally {
      await mf.dispose()
    }
  }, 45000)
})
