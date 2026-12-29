import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MANUAL_NOTIFICATION_EXECUTE_PATH,
  MANUAL_NOTIFICATION_PREVIEW_PATH,
  MANUAL_NOTIFICATION_REQUESTS_PATH,
} from '@loom/contracts/task-logs'
import {
  executeManualNotification,
  InvalidTaskLogRequestError,
  InvalidTaskLogResponseError,
  lookupManualNotification,
  previewManualNotification,
} from '../task-logs'
import { ApiError, setUnauthorizedHandler } from '../client'
import { makeTaskLogSummaryFields } from '@/components/task-logs/__tests__/fixtures'

const TOKEN = `v1.${'A'.repeat(43)}`
const REQUEST_ID = 'manual-0123456789abcdef0123456789abcdef'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makePreviewBody(overrides: Record<string, unknown> = {}) {
  return {
    task_type: 'manual_notification_test',
    channel_ids: [3, 9],
    channels: [
      {
        id: 3,
        type: 'webhook',
        name: '运维 Webhook',
        hint: 'https://hooks.example.com/••••',
        content: {
          title: '测试通知',
          lines: ['这是一条测试消息'],
          url: 'https://example.com/a'.repeat(50),
        },
      },
      {
        id: 9,
        type: 'telegram',
        name: 'Telegram 群',
        hint: 'chat ••••',
        content: { title: 'Loom 测试', lines: ['渠道预算不同', '第一行'] },
      },
    ],
    target_local_date: null,
    domain_count: null,
    skip_reason: null,
    confirm_token: TOKEN,
    ...overrides,
  }
}

function makeManualDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 701,
    task_type: 'manual_notification_test',
    trigger_source: 'manual',
    runtime: 'worker',
    result: 'success',
    error_code: null,
    planned_at: '2026-12-29T10:00:00.000Z',
    started_at: '2026-12-29T10:00:00.000Z',
    finished_at: '2026-12-29T10:00:01.000Z',
    duration_ms: 1000,
    summary: makeTaskLogSummaryFields({
      target_local_date: null,
      domain_count: null,
      sent: 2,
      failed: 0,
    }),
    steps: null,
    channels: [
      { channel_id: 3, type: 'webhook', status: 'sent', error_code: null },
      { channel_id: 9, type: 'telegram', status: 'sent', error_code: null },
    ],
    ...overrides,
  }
}

const unauthorized = vi.fn()
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  setUnauthorizedHandler(unauthorized)
  unauthorized.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('manual notification preview API', () => {
  it('POSTs only task type and explicit channel ids, forwards options and parses channel-specific content', async () => {
    const body = makePreviewBody()
    fetchMock.mockResolvedValue(jsonResponse(200, body))
    const controller = new AbortController()
    const shouldTriggerUnauthorized = () => false

    const result = await previewManualNotification(
      { task_type: 'manual_notification_test', channel_ids: [9, 3, 9] },
      { signal: controller.signal, shouldTriggerUnauthorized },
    )

    expect(result).toEqual(body)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(MANUAL_NOTIFICATION_PREVIEW_PATH)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      task_type: 'manual_notification_test',
      channel_ids: [9, 3, 9],
    })
    expect(JSON.parse(init.body as string)).not.toHaveProperty('time_zone')
    expect(init.signal).toBe(controller.signal)
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' })
  })

  it('accepts digest skip previews with all-null contents and rejects mixed content', async () => {
    const disabled = makePreviewBody({
      task_type: 'manual_domain_expiry_reminder',
      target_local_date: null,
      domain_count: null,
      skip_reason: 'disabled',
      channels: makePreviewBody().channels.map((channel) => ({ ...channel, content: null })),
    })
    fetchMock.mockResolvedValueOnce(jsonResponse(200, disabled))
    await expect(
      previewManualNotification({
        task_type: 'manual_domain_expiry_reminder',
        channel_ids: [3, 9],
      }),
    ).resolves.toEqual(disabled)

    const noDue = {
      ...disabled,
      target_local_date: '2026-12-29',
      domain_count: 0,
      skip_reason: 'no_due_domains',
    }
    fetchMock.mockResolvedValueOnce(jsonResponse(200, noDue))
    await expect(
      previewManualNotification({
        task_type: 'manual_domain_expiry_reminder',
        channel_ids: [3, 9],
      }),
    ).resolves.toEqual(noDue)

    const mixed = makePreviewBody({
      task_type: 'manual_domain_expiry_reminder',
      target_local_date: '2026-12-29',
      domain_count: 1,
      skip_reason: null,
      channels: [
        { ...makePreviewBody().channels[0], content: null },
        makePreviewBody().channels[1],
      ],
    })
    fetchMock.mockResolvedValueOnce(jsonResponse(200, mixed))
    await expect(
      previewManualNotification({
        task_type: 'manual_domain_expiry_reminder',
        channel_ids: [3, 9],
      }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
  })

  it.each([
    ['extra top-level key', () => ({ ...makePreviewBody(), debug: 'secret' })],
    [
      'extra channel key',
      () => ({
        ...makePreviewBody(),
        channels: [
          { ...makePreviewBody().channels[0], url: 'https://evil.example' },
          makePreviewBody().channels[1],
        ],
      }),
    ],
    [
      'extra content key',
      () => ({
        ...makePreviewBody(),
        channels: [
          {
            ...makePreviewBody().channels[0],
            content: { ...makePreviewBody().channels[0].content, html: '<b>x</b>' },
          },
          makePreviewBody().channels[1],
        ],
      }),
    ],
    [
      'channel order mismatch',
      () => ({
        ...makePreviewBody(),
        channel_ids: [9, 3],
      }),
    ],
    ['duplicate channel ids', () => ({ ...makePreviewBody(), channel_ids: [3, 3] })],
    [
      'unsorted channel ids',
      () => ({
        ...makePreviewBody(),
        channel_ids: [9, 3],
        channels: [...makePreviewBody().channels].reverse(),
      }),
    ],
    ['bad confirm token', () => ({ ...makePreviewBody(), confirm_token: 'v1.short' })],
    ['unknown task type', () => ({ ...makePreviewBody(), task_type: 'notification_tick' })],
    ['test preview with skip reason', () => ({ ...makePreviewBody(), skip_reason: 'disabled' })],
    [
      'disabled digest with target date',
      () => ({
        ...makePreviewBody(),
        task_type: 'manual_domain_expiry_reminder',
        target_local_date: '2026-12-29',
        domain_count: null,
        skip_reason: 'disabled',
        channels: makePreviewBody().channels.map((channel) => ({ ...channel, content: null })),
      }),
    ],
    [
      'digest without skip or target date',
      () => ({
        ...makePreviewBody(),
        task_type: 'manual_domain_expiry_reminder',
      }),
    ],
    [
      'content with wrong url type',
      () => ({
        ...makePreviewBody(),
        channels: [
          {
            ...makePreviewBody().channels[0],
            content: { title: 't', lines: [], url: 123 },
          },
          makePreviewBody().channels[1],
        ],
      }),
    ],
    [
      'content with unsafe url scheme',
      () => ({
        ...makePreviewBody(),
        channels: [
          {
            ...makePreviewBody().channels[0],
            content: { title: 't', lines: [], url: 'javascript:alert(1)' },
          },
          makePreviewBody().channels[1],
        ],
      }),
    ],
    [
      'content with whitespace-only title',
      () => ({
        ...makePreviewBody(),
        channels: [
          {
            ...makePreviewBody().channels[0],
            content: { title: '   ', lines: [] },
          },
          makePreviewBody().channels[1],
        ],
      }),
    ],
  ])('strictly rejects preview response with %s', async (_label, build) => {
    fetchMock.mockResolvedValue(jsonResponse(200, build()))
    await expect(
      previewManualNotification({ task_type: 'manual_notification_test', channel_ids: [3, 9] }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
  })

  it('maps API errors, keeps old-session 401 from expiring the current session and supports abort', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: 'confirmation_stale' }))
    await expect(
      previewManualNotification({ task_type: 'manual_notification_test', channel_ids: [3] }),
    ).rejects.toMatchObject({ status: 409, code: 'confirmation_stale' })

    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'unauthorized' }))
    let guardCalls = 0
    await expect(
      previewManualNotification(
        { task_type: 'manual_notification_test', channel_ids: [3] },
        {
          shouldTriggerUnauthorized: () => {
            guardCalls += 1
            return false
          },
        },
      ),
    ).rejects.toMatchObject({ status: 401 })
    expect(guardCalls).toBe(1)
    expect(unauthorized).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'unauthorized' }))
    await expect(
      previewManualNotification(
        { task_type: 'manual_notification_test', channel_ids: [3] },
        { shouldTriggerUnauthorized: () => true },
      ),
    ).rejects.toBeInstanceOf(ApiError)
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })
})

describe('manual notification execute API', () => {
  it('POSTs the exact execution payload with token and request id and parses replay state', async () => {
    const response = {
      task_log: makeManualDetail({ trigger_source: 'manual' }),
      replayed: true,
    }
    fetchMock.mockResolvedValue(jsonResponse(200, response))
    const controller = new AbortController()

    const result = await executeManualNotification(
      {
        task_type: 'manual_notification_test',
        channel_ids: [3, 9],
        request_id: REQUEST_ID,
        confirm_token: TOKEN,
      },
      { signal: controller.signal, shouldTriggerUnauthorized: () => false },
    )

    expect(result).toEqual(response)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(MANUAL_NOTIFICATION_EXECUTE_PATH)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      task_type: 'manual_notification_test',
      channel_ids: [3, 9],
      request_id: REQUEST_ID,
      confirm_token: TOKEN,
    })
    expect(init.signal).toBe(controller.signal)
  })

  it('rejects extra response keys, non-boolean replayed and non-manual task logs', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { task_log: makeManualDetail(), replayed: false, debug: true }),
    )
    await expect(
      executeManualNotification({
        task_type: 'manual_notification_test',
        channel_ids: [3],
        request_id: REQUEST_ID,
        confirm_token: TOKEN,
      }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { task_log: makeManualDetail(), replayed: 'no' }),
    )
    await expect(
      executeManualNotification({
        task_type: 'manual_notification_test',
        channel_ids: [3],
        request_id: REQUEST_ID,
        confirm_token: TOKEN,
      }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        task_log: makeManualDetail({ task_type: 'notification_tick' }),
        replayed: false,
      }),
    )
    await expect(
      executeManualNotification({
        task_type: 'manual_notification_test',
        channel_ids: [3],
        request_id: REQUEST_ID,
        confirm_token: TOKEN,
      }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        task_log: makeManualDetail({ trigger_source: 'schedule' }),
        replayed: false,
      }),
    )
    await expect(
      executeManualNotification({
        task_type: 'manual_notification_test',
        channel_ids: [3],
        request_id: REQUEST_ID,
        confirm_token: TOKEN,
      }),
    ).rejects.toBeInstanceOf(InvalidTaskLogResponseError)
  })

  it('propagates request_in_progress, request_conflict and result_unknown ApiErrors without retrying', async () => {
    for (const [status, error] of [
      [409, 'request_in_progress'],
      [409, 'request_conflict'],
      [500, 'result_unknown'],
    ] as const) {
      fetchMock.mockResolvedValueOnce(jsonResponse(status, { error }))
      await expect(
        executeManualNotification({
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [3, 4],
          request_id: REQUEST_ID,
          confirm_token: TOKEN,
        }),
      ).rejects.toMatchObject({ status, code: error })
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

describe('manual notification lookup API', () => {
  it('GETs the encoded request id path and validates a manual task detail', async () => {
    const detail = makeManualDetail({
      task_type: 'manual_domain_expiry_reminder',
      result: 'partial',
      channels: [
        { channel_id: 3, type: 'webhook', status: 'failed', error_code: 'http_error' },
        { channel_id: 4, type: 'discord', status: 'sent', error_code: null },
      ],
    })
    fetchMock.mockResolvedValue(jsonResponse(200, detail))
    const signal = new AbortController().signal

    const result = await lookupManualNotification('req_abc-123', {
      signal,
      shouldTriggerUnauthorized: () => false,
    })

    expect(result).toEqual(detail)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${MANUAL_NOTIFICATION_REQUESTS_PATH}/req_abc-123`)
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.body).toBeUndefined()
    expect(init.signal).toBe(signal)
  })

  it.each(['short', '../../etc/passwd', 'has space', 'x'.repeat(129), ''])(
    'rejects invalid request id %j before any fetch',
    async (requestId) => {
      await expect(lookupManualNotification(requestId)).rejects.toBeInstanceOf(
        InvalidTaskLogRequestError,
      )
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('maps 404 not_found and rejects malformed or non-manual lookup responses', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(404, { error: 'not_found' }))
    await expect(lookupManualNotification(REQUEST_ID)).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    })

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, makeManualDetail({ task_type: 'notification_tick' })),
    )
    await expect(lookupManualNotification(REQUEST_ID)).rejects.toBeInstanceOf(
      InvalidTaskLogResponseError,
    )

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, makeManualDetail({ trigger_source: 'schedule' })),
    )
    await expect(lookupManualNotification(REQUEST_ID)).rejects.toBeInstanceOf(
      InvalidTaskLogResponseError,
    )

    fetchMock.mockResolvedValueOnce(jsonResponse(200, makeManualDetail({ steps: [] })))
    await expect(lookupManualNotification(REQUEST_ID)).rejects.toBeInstanceOf(
      InvalidTaskLogResponseError,
    )
  })
})
