import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildTaskLogListSearchParams,
  getTaskLog,
  InvalidTaskLogResponseError,
  listTaskLogs,
  taskLogDetailQueryKey,
  taskLogListQueryKey,
  taskLogsQueryKey,
} from '../task-logs'
import { setUnauthorizedHandler } from '../client'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'
import { makeTaskLogSummaryFields } from '@/components/task-logs/__tests__/fixtures'

vi.mock('@/components/shared/app-toast', () => ({ dismiss: vi.fn() }))

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const unauthorized = vi.fn()

const validSummary = {
  id: 501,
  task_type: 'notification_tick',
  trigger_source: 'schedule',
  runtime: 'worker',
  result: 'success',
  error_code: null,
  planned_at: '2026-12-25T12:00:00.000Z',
  started_at: '2026-12-25T12:00:00.000Z',
  finished_at: '2026-12-25T12:00:02.500Z',
  duration_ms: 2500,
  summary: makeTaskLogSummaryFields(),
} as const

function makeListBody(overrides: Record<string, unknown> = {}) {
  return {
    logs: [validSummary],
    total: 1,
    page: 1,
    pageSize: 20,
    range: '7d',
    from: '2026-12-18T12:00:00.000Z',
    to: '2026-12-25T12:00:00.000Z',
    ...overrides,
  }
}

const validManualDetail = {
  ...validSummary,
  id: 601,
  task_type: 'manual_domain_expiry_reminder',
  trigger_source: 'manual',
  runtime: 'node',
  steps: null,
  channels: [{ channel_id: 9, type: 'webhook', status: 'sent', error_code: null }],
}

beforeEach(() => {
  queryClient.clear()
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: true,
  })
  setUnauthorizedHandler(unauthorized)
  unauthorized.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('task log query keys', () => {
  it('shares one prefix for list and detail keys and distinguishes conditions, pages and ids', () => {
    const paramsA = { range: '7d' as const, page: 1, pageSize: 20 }
    const paramsB = { range: '7d' as const, page: 2, pageSize: 20 }
    const paramsC = { range: 'today' as const, type: 'cleanup' as const, page: 1, pageSize: 20 }
    const listA = taskLogListQueryKey(paramsA)
    const listB = taskLogListQueryKey(paramsB)
    const listC = taskLogListQueryKey(paramsC)
    const detailOne = taskLogDetailQueryKey(1)
    const detailTwo = taskLogDetailQueryKey(2)

    expect(listA.slice(0, taskLogsQueryKey.length)).toEqual([...taskLogsQueryKey])
    expect(detailOne.slice(0, taskLogsQueryKey.length)).toEqual([...taskLogsQueryKey])
    expect(listA).not.toEqual(listB)
    expect(listA).not.toEqual(listC)
    expect(detailOne).not.toEqual(detailTwo)
    expect(listA).not.toEqual(detailOne)
  })

  it('isolates list caches by system local date and effective time zone even with identical params', () => {
    const params = { range: 'today' as const, page: 1, pageSize: 20 }
    const base = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const nextDay = { ...base, localDate: '2026-12-26' }
    const sameDateOtherZone = { ...base, timeZoneKey: 'fixed:0' }
    const key = taskLogListQueryKey(params, base)

    expect(taskLogListQueryKey(params, base)).toEqual(key)
    expect(taskLogListQueryKey(params, nextDay)).not.toEqual(key)
    expect(taskLogListQueryKey(params, sameDateOtherZone)).not.toEqual(key)
    expect(taskLogListQueryKey(params)).not.toEqual(key)
  })

  it('leaves caches clearable through the shared query client on logout/session expiry', () => {
    const client = new QueryClient()
    const listKey = taskLogListQueryKey({ range: '7d', page: 1, pageSize: 20 })
    client.setQueryData(listKey, { logs: [], total: 0 })
    client.setQueryData(taskLogDetailQueryKey(7), { id: 7 })
    client.clear()
    expect(client.getQueryData(listKey)).toBeUndefined()
    expect(client.getQueryData(taskLogDetailQueryKey(7))).toBeUndefined()
  })
})

describe('buildTaskLogListSearchParams', () => {
  it('serializes supported filters and pagination without browser time zone offsets', () => {
    const search = buildTaskLogListSearchParams({
      range: 'today',
      type: 'notification_tick',
      trigger: 'schedule',
      result: 'partial',
      page: 2,
      pageSize: 50,
    })

    expect(Object.fromEntries(search.entries())).toEqual({
      range: 'today',
      type: 'notification_tick',
      trigger: 'schedule',
      result: 'partial',
      page: '2',
      pageSize: '50',
    })
    expect(search.has('tzOffset')).toBe(false)
    expect(search.has('q')).toBe(false)
    expect(buildTaskLogListSearchParams({ range: 'today', page: 1 }).get('page')).toBe('1')
  })

  it('omits undefined fields', () => {
    const search = buildTaskLogListSearchParams({
      range: undefined,
      type: undefined,
      trigger: undefined,
      result: undefined,
      page: undefined,
      pageSize: undefined,
    })
    expect(search.toString()).toBe('')
  })
})

describe('task log requests and response validation', () => {
  it('GETs the list with query params and returns validated data', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, makeListBody()))
    vi.stubGlobal('fetch', fetchMock)

    const data = await listTaskLogs({
      range: '7d',
      type: 'notification_tick',
      trigger: 'schedule',
      result: 'partial',
      page: 2,
      pageSize: 50,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      '/api/task-logs?range=7d&type=notification_tick&trigger=schedule&result=partial&page=2&pageSize=50',
    )
    expect(url).not.toContain('tzOffset')
    expect(init.credentials).toBe('same-origin')
    expect(data.logs[0]?.id).toBe(501)
    expect(data.range).toBe('7d')
    expect(data.today).toBeUndefined()
  })

  it('falls back to the bare list endpoint and keeps a valid today snapshot only for today range', async () => {
    const today = {
      timeZone: { kind: 'fixed-offset', offsetMinutes: 480 },
      localDate: '2026-12-25',
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(200, makeListBody({ range: 'today', today })))
    vi.stubGlobal('fetch', fetchMock)

    const data = await listTaskLogs()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/task-logs')
    expect(data.today).toEqual(today)

    // 滚动范围响应里多出的 today 不进入业务数据。
    fetchMock.mockResolvedValueOnce(jsonResponse(200, makeListBody({ today })))
    const rolling = await listTaskLogs({ range: '7d' })
    expect(rolling.today).toBeUndefined()
  })

  it('normalizes missing legacy summary fields to null, including 0 vs null counting', async () => {
    const legacy = {
      ...validSummary,
      result: 'partial',
      summary: {
        reason_code: null,
        target_local_date: '2026-12-25',
        domain_count: 0,
        inserted: 0,
        released: null,
        sent: 0,
        failed: null,
        retried: null,
        expired: null,
        skipped: null,
        deleted: null,
        batches: null,
        complete: null,
      },
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, makeListBody({ logs: [legacy] }))),
    )

    const data = await listTaskLogs({ range: '7d' })
    expect(data.logs[0]?.summary?.domain_count).toBe(0)
    expect(data.logs[0]?.summary?.failed).toBeNull()
    expect(data.logs[0]?.summary?.processing_errors).toBeNull()
    expect(data.logs[0]?.summary?.exhausted).toBeNull()
  })

  it.each([
    ['missing today snapshot for today range', makeListBody({ range: 'today' })],
    [
      'invalid today snapshot',
      makeListBody({
        range: 'today',
        today: { timeZone: { kind: 'iana', name: 'Not/AZone' }, localDate: '2026-12-25' },
      }),
    ],
    ['unknown result enum', makeListBody({ logs: [{ ...validSummary, result: 'done' }] })],
    [
      'telemetry raw error code',
      makeListBody({ logs: [{ ...validSummary, result: 'failed', error_code: 'sqlite busy' }] }),
    ],
    [
      'invalid timestamp',
      makeListBody({ logs: [{ ...validSummary, started_at: '2026-12-25 12:00:00' }] }),
    ],
    [
      'invalid trigger/type matrix',
      makeListBody({ logs: [{ ...validSummary, trigger_source: 'manual' }] }),
    ],
    [
      'invalid summary field type',
      makeListBody({
        logs: [{ ...validSummary, summary: { ...makeTaskLogSummaryFields(), sent: -1 } }],
      }),
    ],
    [
      'extra summary field',
      makeListBody({
        logs: [{ ...validSummary, summary: { ...makeTaskLogSummaryFields(), raw: 'x' } }],
      }),
    ],
    ['invalid pagination', makeListBody({ page: 0 })],
    ['invalid total', makeListBody({ total: -1 })],
    [
      'from after to',
      makeListBody({ from: '2026-12-26T00:00:00.000Z', to: '2026-12-25T00:00:00.000Z' }),
    ],
  ])('rejects malformed list response: %s', async (_label, body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)))
    await expect(listTaskLogs({ range: '7d' })).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
  })

  it('GETs and validates automatic task detail with allowed unique steps', async () => {
    const detail = {
      ...validSummary,
      steps: [
        {
          name: 'expiry_scan',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { domain_count: 3, inserted: 2 },
        },
      ],
      channels: null,
    }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, detail))
    vi.stubGlobal('fetch', fetchMock)

    const data = await getTaskLog(501)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/task-logs/501')
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('same-origin')
    expect(data.steps?.[0]?.name).toBe('expiry_scan')
    expect(data.channels).toBeNull()
  })

  it('GETs and validates manual task detail with channel results and no steps', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, validManualDetail)))
    const data = await getTaskLog(601)
    expect(data.channels?.[0]).toMatchObject({
      channel_id: 9,
      type: 'webhook',
      status: 'sent',
      error_code: null,
    })
    expect(data.steps).toBeNull()
  })

  it.each([
    ['id mismatch', { ...validSummary, id: 502, steps: [], channels: null }],
    ['manual task with steps', { ...validSummary, steps: [], channels: null }],
    [
      'automatic task with channels',
      {
        ...validSummary,
        steps: null,
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent', error_code: null }],
      },
    ],
    [
      'step not allowed for task type',
      {
        ...validSummary,
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1 },
          },
        ],
        channels: null,
      },
    ],
    [
      'duplicate step name',
      {
        ...validSummary,
        steps: [
          {
            name: 'expiry_scan',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: null,
          },
          {
            name: 'expiry_scan',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: null,
          },
        ],
        channels: null,
      },
    ],
    [
      'failed step without error code',
      {
        ...validSummary,
        steps: [
          {
            name: 'expiry_scan',
            result: 'failed',
            error_code: null,
            reason_code: null,
            stats: null,
          },
        ],
        channels: null,
      },
    ],
    [
      'duplicate channel ids',
      {
        ...validManualDetail,
        channels: [
          { channel_id: 9, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: 9, type: 'telegram', status: 'sent', error_code: null },
        ],
      },
    ],
    [
      'failed channel without error code',
      {
        ...validManualDetail,
        channels: [{ channel_id: 9, type: 'webhook', status: 'failed', error_code: null }],
      },
    ],
    [
      'raw channel type',
      {
        ...validManualDetail,
        channels: [{ channel_id: 9, type: 'smtp', status: 'sent', error_code: null }],
      },
    ],
  ])('rejects malformed detail response: %s', async (_label, body) => {
    const id = body.id
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)))
    await expect(getTaskLog(501)).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
    // 即使 id 匹配请求，非法结构也要拒绝。
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)))
    if (id === 501) {
      await expect(getTaskLog(501)).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
    }
  })

  it('expires the session and clears cached task logs when list or detail returns 401', async () => {
    setUnauthorizedHandler(() => useAuthStore.getState().expire())
    const listKey = taskLogListQueryKey({ range: '7d', page: 1, pageSize: 20 })
    const detailKey = taskLogDetailQueryKey(501)
    queryClient.setQueryData(listKey, { logs: [{ id: 501 }], total: 1 })
    queryClient.setQueryData(detailKey, { id: 501 })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(() => Promise.resolve(jsonResponse(401, { error: 'unauthorized' }))),
    )

    await expect(listTaskLogs({ range: '7d', page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 401,
    })
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(queryClient.getQueryData(listKey)).toBeUndefined()
    expect(queryClient.getQueryData(detailKey)).toBeUndefined()
  })
})
