import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type {
  ManualNotificationExecuteDto,
  ManualNotificationExecuteRequest,
  TaskLogDetailDto,
} from '@loom/contracts/task-logs'
import { ApiError } from '@/api/client'
import {
  InvalidTaskLogRequestError,
  InvalidTaskLogResponseError,
  taskLogDetailQueryKey,
  taskLogListQueryKey,
  taskLogsQueryKey,
  type ManualNotificationRequestOptions,
} from '@/api/task-logs'
import { deferred, makeManualTestDetail, makeTaskLogSummaryFields } from './fixtures'
import {
  createManualExecutionStore,
  isValidManualChannelIdList,
  type ManualExecutionSnapshot,
  type ManualExecutionDependencies,
  type ManualStartExecutionInput,
} from '../manual-execution-controller'

const TOKEN = `v1.${'A'.repeat(43)}`
const OTHER_TOKEN = `v1.${'Z'.repeat(43)}`
const REQUEST_ID_1 = 'manual-0123456789abcdef0123456789abcdef'
const REQUEST_ID_2 = 'manual-fedcba9876543210fedcba9876543210'
const ACTIVE_PARAMS = { range: '7d' as const, page: 2, pageSize: 20, type: 'cleanup' as const }
const ACTIVE_BASIS = { localDate: '2026-12-29', timeZoneKey: 'iana:Asia/Shanghai' }

async function flush() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

function makeDetail(overrides: Partial<TaskLogDetailDto> = {}): TaskLogDetailDto {
  return makeManualTestDetail(
    [
      { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
      { channel_id: 5, type: 'telegram', status: 'sent', error_code: null },
    ],
    { id: 801, ...overrides },
  )
}

function makeExecuteResponse(
  overrides: Partial<ManualNotificationExecuteDto> = {},
): ManualNotificationExecuteDto {
  return { task_log: makeDetail(), replayed: false, ...overrides }
}

type ExecuteMock = ReturnType<
  typeof vi.fn<
    (
      input: ManualNotificationExecuteRequest,
      options?: ManualNotificationRequestOptions,
    ) => Promise<ManualNotificationExecuteDto>
  >
>
type LookupMock = ReturnType<
  typeof vi.fn<
    (requestId: string, options?: ManualNotificationRequestOptions) => Promise<TaskLogDetailDto>
  >
>

let queryClient: QueryClient
let executeMock: ExecuteMock
let lookupMock: LookupMock
let generateRequestId: ReturnType<typeof vi.fn<() => string>>
let auth: { epoch: number; isAuthenticated: boolean }
let onRecordChange: ReturnType<typeof vi.fn<(snapshot: ManualExecutionSnapshot) => void>>
let store: ReturnType<typeof createManualExecutionStore>

function setup(
  overrides: Partial<
    Pick<ManualExecutionDependencies, 'executeTimeoutMs' | 'lookupTimeoutMs'>
  > = {},
) {
  executeMock = vi.fn()
  lookupMock = vi.fn()
  let generated = 0
  generateRequestId = vi.fn<() => string>(() => {
    generated += 1
    if (generated === 1) return REQUEST_ID_1
    if (generated === 2) return REQUEST_ID_2
    return `manual-${String(generated).padStart(16, '0')}`
  })
  auth = { epoch: 1, isAuthenticated: true }
  onRecordChange = vi.fn<(snapshot: ManualExecutionSnapshot) => void>()
  store = createManualExecutionStore({
    execute: executeMock,
    lookup: lookupMock,
    generateRequestId,
    getAuth: () => auth,
    onRecordChange,
    executeTimeoutMs: overrides.executeTimeoutMs ?? 60_000,
    lookupTimeoutMs: overrides.lookupTimeoutMs ?? 15_000,
  })
  store.syncEpoch(1)
}

function listInput(overrides: Partial<ManualStartExecutionInput> = {}) {
  return {
    taskType: 'manual_notification_test' as const,
    channelIds: [5, 2],
    confirmToken: TOKEN,
    ...overrides,
  }
}

function start(input: ManualStartExecutionInput = listInput()) {
  const result = store.startExecution(input, queryClient)
  expect(result.accepted).toBe(true)
  if (!result.accepted) throw new Error('execution was unexpectedly rejected')
  return result
}

function setupActiveList(
  queryFn: ReturnType<typeof vi.fn> = vi.fn(async () => ({
    marker: 'fresh',
  })),
) {
  const key = taskLogListQueryKey(ACTIVE_PARAMS, ACTIVE_BASIS)
  queryClient.setQueryData(key, { marker: 'old' })
  const observer = new QueryObserver(queryClient, {
    queryKey: key,
    queryFn: queryFn as never,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const unsubscribe = observer.subscribe(() => {})
  return { key, observer, unsubscribe, queryFn }
}

beforeEach(() => {
  vi.useFakeTimers()
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  setup()
})

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe('manual execution start locks and request identity', () => {
  it('locks synchronously against same-tick duplicate confirms and executes only the explicit sorted list', async () => {
    const response = makeExecuteResponse()
    const pending = deferred<ManualNotificationExecuteDto>()
    executeMock.mockReturnValueOnce(pending.promise)

    const started = start()
    expect(started.requestId).toBe(REQUEST_ID_1)
    expect(store.startExecution(listInput(), queryClient)).toEqual({
      accepted: false,
      reason: 'busy',
    })
    expect(
      store.startExecution({ ...listInput(), confirmToken: OTHER_TOKEN }, queryClient),
    ).toEqual({
      accepted: false,
      reason: 'busy',
    })
    expect(executeMock).toHaveBeenCalledTimes(0)
    await flush()
    expect(executeMock).toHaveBeenCalledTimes(1)
    const [request, options] = executeMock.mock.calls[0]
    expect(request).toEqual({
      task_type: 'manual_notification_test',
      channel_ids: [2, 5],
      request_id: REQUEST_ID_1,
      confirm_token: TOKEN,
    })
    expect(options?.signal).toBeInstanceOf(AbortSignal)
    expect(options?.shouldTriggerUnauthorized?.()).toBe(true)
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      taskType: 'manual_notification_test',
      channelIds: [2, 5],
      phase: 'executing',
      lookupAvailable: false,
      detail: null,
    })

    expect(executeMock).toHaveBeenCalledTimes(1)

    pending.resolve(response)
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: response.task_log,
      replayed: false,
      lookupAvailable: false,
      lookup: { status: 'idle', errorCode: null, errorMessage: null },
    })
    expect(onRecordChange.mock.calls.map(([snapshot]) => snapshot.record?.phase)).toEqual([
      'executing',
      'detail',
    ])
    expect(store.startExecution(listInput(), queryClient)).toEqual({
      accepted: false,
      reason: 'existing_record',
    })
  })

  it('generates a fresh independent request id only after an explicit new task', async () => {
    executeMock.mockResolvedValueOnce(makeExecuteResponse()).mockResolvedValueOnce(
      makeExecuteResponse({
        replayed: true,
        task_log: makeDetail({
          id: 802,
          summary: makeTaskLogSummaryFields({
            target_local_date: null,
            domain_count: null,
            sent: 1,
            failed: 0,
          }),
          channels: [{ channel_id: 2, type: 'webhook', status: 'sent', error_code: null }],
        }),
      }),
    )
    const first = start()
    await first.completion
    expect(store.startNewTask()).toBe(true)
    expect(store.getSnapshot(1).record).toBeNull()

    const second = start({ ...listInput(), channelIds: [2], confirmToken: OTHER_TOKEN })
    await second.completion
    expect(second.requestId).toBe(REQUEST_ID_2)
    expect(executeMock).toHaveBeenCalledTimes(2)
    expect(executeMock.mock.calls[1][0]).toMatchObject({
      request_id: REQUEST_ID_2,
      channel_ids: [2],
      confirm_token: OTHER_TOKEN,
    })
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_2,
      phase: 'detail',
      replayed: true,
      detail: { id: 802 },
    })
  })

  it('rejects unauthenticated, invalid input and invalid generated request ids without calling execute', () => {
    auth.isAuthenticated = false
    expect(store.startExecution(listInput(), queryClient)).toEqual({
      accepted: false,
      reason: 'unauthenticated',
    })
    expect(executeMock).not.toHaveBeenCalled()
    auth.isAuthenticated = true

    const invalidInputs = [
      { ...listInput(), taskType: 'notification_tick' as never },
      { ...listInput(), taskType: 'manual_cleanup' as never },
      { ...listInput(), channelIds: [] },
      { ...listInput(), channelIds: [1, 1] },
      { ...listInput(), channelIds: [0] },
      { ...listInput(), channelIds: [1.5] },
      { ...listInput(), channelIds: Array.from({ length: 21 }, (_, index) => index + 1) },
      { ...listInput(), confirmToken: 'bad-token' },
    ]
    for (const input of invalidInputs) {
      expect(store.startExecution(input, queryClient)).toEqual({
        accepted: false,
        reason: 'invalid_input',
      })
    }
    expect(generateRequestId).not.toHaveBeenCalled()

    generateRequestId.mockReset()
    generateRequestId.mockReturnValueOnce('short')
    expect(store.startExecution(listInput(), queryClient)).toEqual({
      accepted: false,
      reason: 'invalid_request_id',
    })
    generateRequestId.mockImplementationOnce(() => {
      throw new Error('entropy unavailable')
    })
    expect(store.startExecution(listInput(), queryClient)).toEqual({
      accepted: false,
      reason: 'invalid_request_id',
    })
    expect(executeMock).not.toHaveBeenCalled()
    expect(store.getSnapshot(1).record).toBeNull()
  })

  it('validates channel lists strictly', () => {
    expect(isValidManualChannelIdList([1])).toBe(true)
    expect(isValidManualChannelIdList(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(true)
    expect(isValidManualChannelIdList([])).toBe(false)
    expect(isValidManualChannelIdList([1, 1])).toBe(false)
    expect(isValidManualChannelIdList(['1'])).toBe(false)
    expect(isValidManualChannelIdList([0])).toBe(false)
    expect(isValidManualChannelIdList(Array.from({ length: 21 }, (_, i) => i + 1))).toBe(false)
  })
})

describe('manual execution outcome and failure mapping', () => {
  async function runFailing(error: unknown, options: { timeoutMs?: number } = {}) {
    setup({ executeTimeoutMs: options.timeoutMs ?? 60_000 })
    executeMock.mockRejectedValueOnce(error)
    const started = start()
    await started.completion
    return store.getSnapshot(1)
  }

  it.each([
    ['confirmation_stale', new ApiError(409, 'confirmation_stale')],
    ['channel_not_found', new ApiError(404, 'channel_not_found')],
    ['channel_disabled', new ApiError(400, 'channel_disabled')],
  ] as const)(
    'discards the record and asks for re-preview on %s while refreshing logs',
    async (code, error) => {
      const active = setupActiveList()
      try {
        const snapshot = await runFailing(error)
        expect(snapshot.record).toBeNull()
        expect(snapshot.staleNotice).toBe(true)
        expect(active.queryFn).toHaveBeenCalledTimes(1)
        expect(store.lookup(queryClient)).toBe(false)
        store.acknowledgeStaleNotice()
        expect(store.getSnapshot(1)).toEqual({ record: null, staleNotice: false })
        expect(executeMock).toHaveBeenCalledTimes(1)
      } finally {
        active.unsubscribe()
      }
    },
  )

  it.each([
    ['request_in_progress', new ApiError(409, 'request_in_progress'), 'request_in_progress', true],
    ['result_unknown', new ApiError(500, 'result_unknown'), 'result_unknown', true],
  ] as const)(
    'maps %s to an uncertain state with lookup available and refreshes logs',
    async (_label, error, reason, lookupAvailable) => {
      const active = setupActiveList()
      try {
        const snapshot = await runFailing(error)
        expect(snapshot.record).toMatchObject({
          phase: 'uncertain',
          uncertainReason: reason,
          errorCode: reason,
          lookupAvailable,
          detail: null,
        })
        expect(snapshot.record?.errorMessage).not.toContain('ApiError')
        expect(active.queryFn).toHaveBeenCalledTimes(1)
        expect(lookupMock).not.toHaveBeenCalled()
      } finally {
        active.unsubscribe()
      }
    },
  )

  it('maps request_conflict to a non-success error without lookup or log invalidation', async () => {
    const active = setupActiveList()
    const inactiveKey = taskLogListQueryKey({ range: '30d', page: 1 })
    queryClient.setQueryData(inactiveKey, { marker: 'inactive' })
    try {
      const snapshot = await runFailing(new ApiError(409, 'request_conflict'))
      expect(snapshot.record).toMatchObject({
        phase: 'error',
        errorCode: 'request_conflict',
        uncertainReason: null,
        lookupAvailable: false,
        detail: null,
      })
      expect(snapshot.record?.errorMessage).toContain('未执行发送')
      expect(active.queryFn).not.toHaveBeenCalled()
      expect(queryClient.getQueryState(inactiveKey)?.isInvalidated).toBe(false)
      expect(store.lookup(queryClient)).toBe(false)
      expect(lookupMock).not.toHaveBeenCalled()
    } finally {
      active.unsubscribe()
    }
  })

  it('maps invalid_input and InvalidTaskLogRequestError to non-executed errors without lookup', async () => {
    const snapshot = await runFailing(new ApiError(400, 'invalid_input'))
    expect(snapshot.record).toMatchObject({
      phase: 'error',
      errorCode: 'invalid_input',
      lookupAvailable: false,
    })

    const snapshot2 = await runFailing(new InvalidTaskLogRequestError('请求编号格式无效'))
    expect(snapshot2.record).toMatchObject({
      phase: 'error',
      errorCode: 'invalid_input',
      lookupAvailable: false,
    })
  })

  it('maps 401 to an unauthorized error and scopes the global 401 guard to the initiating session', async () => {
    const pending = deferred<ManualNotificationExecuteDto>()
    executeMock.mockReturnValueOnce(pending.promise)
    const started = start()
    await flush()
    const guard = executeMock.mock.calls[0][1]?.shouldTriggerUnauthorized
    expect(guard?.()).toBe(true)
    auth.epoch = 2
    expect(guard?.()).toBe(false)
    auth.epoch = 1
    pending.reject(new ApiError(401, 'unauthorized'))
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'error',
      errorCode: 'unauthorized',
      lookupAvailable: false,
    })
  })

  it.each([
    ['network', new TypeError('Failed to fetch Bearer secret'), 'uncertain', 'network', true],
    ['invalid response', new InvalidTaskLogResponseError(), 'uncertain', 'invalid_response', true],
    [
      'abort-like error',
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
      'uncertain',
      'aborted',
      true,
    ],
    ['storage error', new ApiError(500, 'storage_error'), 'error', null, true],
    ['settings error', new ApiError(500, 'settings_unavailable'), 'error', null, true],
  ] as const)(
    'maps %s safely and keeps lookup available where trace may exist',
    async (_label, error, phase, uncertainReason, lookupAvailable) => {
      const active = setupActiveList()
      try {
        const snapshot = await runFailing(error)
        expect(snapshot.record).toMatchObject({
          phase,
          uncertainReason,
          lookupAvailable,
        })
        expect(snapshot.record?.errorMessage).not.toContain('Bearer')
        expect(snapshot.record?.errorMessage).not.toContain('secret')
        expect(active.queryFn).toHaveBeenCalledTimes(1)
        expect(executeMock).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(120_000)
        expect(executeMock).toHaveBeenCalledTimes(1)
        expect(lookupMock).not.toHaveBeenCalled()
      } finally {
        active.unsubscribe()
      }
    },
  )

  it('bounds execute waits with the configured timeout even when the request ignores abort', async () => {
    setup({ executeTimeoutMs: 1000 })
    let capturedSignal: AbortSignal | undefined
    executeMock.mockImplementation(
      (_input, options) =>
        new Promise<ManualNotificationExecuteDto>(() => {
          capturedSignal = options?.signal
        }),
    )
    const started = start()
    await flush()
    await vi.advanceTimersByTimeAsync(999)
    expect(store.getSnapshot(1).record?.phase).toBe('executing')
    await vi.advanceTimersByTimeAsync(1)
    await started.completion
    expect(capturedSignal?.aborted).toBe(true)
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      uncertainReason: 'timeout',
      errorCode: 'timeout',
      lookupAvailable: true,
    })
    expect(executeMock).toHaveBeenCalledTimes(1)
  })
})

describe('manual execution lookup and new task flow', () => {
  async function getUncertainRecord(queryClientOverride: QueryClient = queryClient) {
    executeMock.mockRejectedValueOnce(new ApiError(500, 'result_unknown'))
    const started = store.startExecution(listInput(), queryClientOverride)
    expect(started.accepted).toBe(true)
    if (!started.accepted) throw new Error('unreachable')
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      requestId: REQUEST_ID_1,
    })
  }

  it('looks up once only on explicit request using the same request id, then shows the real detail', async () => {
    await getUncertainRecord()
    const active = setupActiveList()
    try {
      const pending = deferred<TaskLogDetailDto>()
      lookupMock.mockReturnValueOnce(pending.promise)
      expect(lookupMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(120_000)
      expect(lookupMock).not.toHaveBeenCalled()

      expect(store.lookup(queryClient)).toBe(true)
      expect(store.lookup(queryClient)).toBe(false)
      await flush()
      expect(lookupMock).toHaveBeenCalledTimes(1)
      const [requestId, options] = lookupMock.mock.calls[0]
      expect(requestId).toBe(REQUEST_ID_1)
      expect(options?.signal).toBeInstanceOf(AbortSignal)
      expect(options?.shouldTriggerUnauthorized?.()).toBe(true)
      expect(store.getSnapshot(1).record?.lookup.status).toBe('loading')
      expect(active.queryFn).not.toHaveBeenCalled()

      const detail = makeDetail({
        id: 901,
        result: 'partial',
        channels: [
          { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: 5, type: 'telegram', status: 'failed', error_code: 'timeout' },
        ],
      })
      pending.resolve(detail)
      await flush()
      await flush()
      expect(store.getSnapshot(1).record).toMatchObject({
        phase: 'detail',
        detail,
        uncertainReason: null,
        errorCode: null,
        lookupAvailable: false,
        lookup: { status: 'idle' },
      })
      expect(active.queryFn).toHaveBeenCalledTimes(1)
      expect(store.lookup(queryClient)).toBe(false)
      expect(lookupMock).toHaveBeenCalledTimes(1)
    } finally {
      active.unsubscribe()
    }
  })

  it('keeps not_found separate from not-sent and permits an explicit re-query', async () => {
    await getUncertainRecord()
    lookupMock
      .mockRejectedValueOnce(new ApiError(404, 'not_found'))
      .mockResolvedValueOnce(makeDetail({ id: 902, result: 'success' }))
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      lookup: { status: 'not_found', errorCode: 'not_found' },
    })
    expect(store.getSnapshot(1).record?.lookup.errorMessage).toContain('不代表请求未发送')
    expect(store.getSnapshot(1).record?.detail).toBeNull()

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(lookupMock).toHaveBeenCalledTimes(2)
    expect(lookupMock.mock.calls[1][0]).toBe(REQUEST_ID_1)
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 902 },
    })
  })

  it('reports lookup errors safely and permits retry after timeout', async () => {
    setup({ lookupTimeoutMs: 500 })
    await getUncertainRecord()
    lookupMock.mockRejectedValueOnce(new TypeError('offline Bearer secret'))
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      lookup: { status: 'error' },
    })
    expect(store.getSnapshot(1).record?.lookup.errorMessage).not.toContain('secret')

    let capturedSignal: AbortSignal | undefined
    lookupMock.mockImplementationOnce(
      (_id, options) =>
        new Promise<TaskLogDetailDto>(() => {
          capturedSignal = options?.signal
        }),
    )
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await vi.advanceTimersByTimeAsync(500)
    await flush()
    expect(capturedSignal?.aborted).toBe(true)
    expect(store.getSnapshot(1).record?.lookup).toMatchObject({
      status: 'error',
      errorCode: 'timeout',
    })
    expect(lookupMock).toHaveBeenCalledTimes(2)

    lookupMock.mockResolvedValueOnce(makeDetail({ id: 903, result: 'success' }))
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(lookupMock).toHaveBeenCalledTimes(3)
    expect(store.getSnapshot(1).record?.phase).toBe('detail')
  })

  it('rejects a lookup detail whose task type does not match the record and keeps it uncertain', async () => {
    await getUncertainRecord()
    lookupMock.mockResolvedValueOnce(
      makeDetail({
        task_type: 'manual_domain_expiry_reminder',
        id: 904,
      }),
    )
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      detail: null,
      lookup: { status: 'error', errorCode: 'invalid_response' },
    })
  })

  it('allows lookup for a running detail record but not for a terminal success detail', async () => {
    executeMock.mockResolvedValueOnce(
      makeExecuteResponse({ task_log: makeDetail({ result: 'running', channels: null }) }),
    )
    const started = start()
    await started.completion
    expect(store.getSnapshot(1).record?.phase).toBe('detail')
    lookupMock.mockResolvedValueOnce(makeDetail({ id: 801, result: 'success' }))
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 801, result: 'success' },
    })
    expect(store.lookup(queryClient)).toBe(false)

    store.startNewTask()
    executeMock.mockResolvedValueOnce(makeExecuteResponse())
    const second = start()
    await second.completion
    expect(store.lookup(queryClient)).toBe(false)
  })

  it('blocks new task while executing, then clears and aborts a pending lookup when allowed', async () => {
    const executing = deferred<ManualNotificationExecuteDto>()
    executeMock.mockReturnValueOnce(executing.promise)
    const started = start()
    expect(store.startNewTask()).toBe(false)
    expect(store.getSnapshot(1).record?.phase).toBe('executing')
    executing.resolve(makeExecuteResponse())
    await started.completion

    await getUncertainRecordAfterNew()
    const lookupPending = deferred<TaskLogDetailDto>()
    lookupMock.mockReturnValueOnce(lookupPending.promise)
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    const lookupSignal = lookupMock.mock.calls[0][1]?.signal
    expect(lookupSignal?.aborted).toBe(false)
    expect(store.startNewTask()).toBe(true)
    expect(lookupSignal?.aborted).toBe(true)
    expect(store.getSnapshot(1).record).toBeNull()
    lookupPending.resolve(makeDetail({ id: 999 }))
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toBeNull()
    expect(store.lookup(queryClient)).toBe(false)
  })

  async function getUncertainRecordAfterNew() {
    store.startNewTask()
    executeMock.mockRejectedValueOnce(new ApiError(500, 'result_unknown'))
    const newTask = start()
    await newTask.completion
    expect(store.getSnapshot(1).record?.phase).toBe('uncertain')
  }

  it('acknowledges stale notice without changing records', async () => {
    store.acknowledgeStaleNotice()
    executeMock.mockRejectedValueOnce(new ApiError(409, 'confirmation_stale'))
    const started = start()
    await started.completion
    expect(store.getSnapshot(1).staleNotice).toBe(true)
    store.acknowledgeStaleNotice()
    expect(store.getSnapshot(1)).toEqual({ record: null, staleNotice: false })
  })
})

describe('manual execution and lookup detail ownership validation', () => {
  async function getUncertainTask(
    input: ManualStartExecutionInput = listInput(),
    failure: unknown = new ApiError(500, 'result_unknown'),
  ) {
    executeMock.mockRejectedValueOnce(failure)
    const started = start(input)
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'uncertain',
      requestId: REQUEST_ID_1,
    })
  }

  it.each([
    ['wrong task type', makeDetail({ task_type: 'manual_domain_expiry_reminder', id: 811 })],
    ['wrong trigger source', makeDetail({ trigger_source: 'schedule', id: 812 })],
    [
      'extra channel id',
      makeDetail({
        id: 813,
        channels: [
          { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: 5, type: 'telegram', status: 'sent', error_code: null },
          { channel_id: 9, type: 'discord', status: 'sent', error_code: null },
        ],
      }),
    ],
    [
      'missing channel id',
      makeDetail({
        id: 814,
        channels: [{ channel_id: 2, type: 'webhook', status: 'sent', error_code: null }],
      }),
    ],
    [
      'wrong channel id only',
      makeDetail({
        id: 815,
        channels: [{ channel_id: 9, type: 'discord', status: 'sent', error_code: null }],
      }),
    ],
    [
      'duplicate channel id',
      makeDetail({
        id: 816,
        channels: [
          { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: 5, type: 'telegram', status: 'sent', error_code: null },
        ],
      }),
    ],
    ['success without channel results', makeDetail({ id: 817, channels: null })],
    ['partial without channel results', makeDetail({ id: 818, result: 'partial', channels: null })],
  ] as const)(
    'rejects execute response with %s as mismatched uncertain result without exposing detail or resending',
    async (_label, detail) => {
      const active = setupActiveList()
      try {
        executeMock.mockResolvedValueOnce(makeExecuteResponse({ task_log: detail }))
        const started = start()
        await started.completion
        expect(started.requestId).toBe(REQUEST_ID_1)
        expect(store.getSnapshot(1).record).toMatchObject({
          requestId: REQUEST_ID_1,
          taskType: 'manual_notification_test',
          channelIds: [2, 5],
          phase: 'uncertain',
          uncertainReason: 'result_mismatch',
          errorCode: 'invalid_response',
          lookupAvailable: true,
          detail: null,
          replayed: false,
          lookup: { status: 'idle', errorCode: null, errorMessage: null },
        })
        expect(store.getSnapshot(1).record?.errorMessage).not.toContain('ApiError')
        expect(executeMock).toHaveBeenCalledTimes(1)
        expect(lookupMock).not.toHaveBeenCalled()
        expect(active.queryFn).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(120_000)
        expect(executeMock).toHaveBeenCalledTimes(1)
        expect(lookupMock).not.toHaveBeenCalled()
      } finally {
        active.unsubscribe()
      }
    },
  )

  it('rejects a mismatched replayed execute response without treating it as success', async () => {
    executeMock.mockResolvedValueOnce(
      makeExecuteResponse({
        replayed: true,
        task_log: makeDetail({
          id: 819,
          channels: [{ channel_id: 9, type: 'discord', status: 'sent', error_code: null }],
        }),
      }),
    )
    const started = start()
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      phase: 'uncertain',
      uncertainReason: 'result_mismatch',
      lookupAvailable: true,
      detail: null,
      replayed: false,
    })
  })

  it.each([
    ['running', 'manual_notification_test', null],
    ['unknown', 'manual_notification_test', null],
    ['no_work', 'manual_domain_expiry_reminder', null],
    ['skipped', 'manual_domain_expiry_reminder', null],
    ['failed', 'manual_domain_expiry_reminder', 'settings_unavailable'],
  ] as const)(
    'accepts legal no-detail %s results with channels:null on execute and lookup',
    async (result, taskType, errorCode) => {
      const input = listInput({ taskType })
      const detail = makeDetail({
        id: 820,
        task_type: taskType,
        result,
        error_code: errorCode,
        channels: null,
      })
      executeMock.mockResolvedValueOnce(makeExecuteResponse({ task_log: detail }))
      const started = start(input)
      await started.completion
      expect(store.getSnapshot(1).record).toMatchObject({
        phase: 'detail',
        detail: { id: 820, result, channels: null },
      })

      setup()
      await getUncertainTask(input)
      lookupMock.mockResolvedValueOnce(detail)
      expect(store.lookup(queryClient)).toBe(true)
      await flush()
      await flush()
      expect(lookupMock).toHaveBeenCalledTimes(1)
      expect(store.getSnapshot(1).record).toMatchObject({
        requestId: REQUEST_ID_1,
        phase: 'detail',
        detail: { id: 820, result, channels: null },
      })
    },
  )

  it('keeps the original request id for lookup after execute mismatch and recovers only on a later matching detail', async () => {
    executeMock.mockResolvedValueOnce(
      makeExecuteResponse({
        task_log: makeDetail({
          id: 821,
          channels: [{ channel_id: 9, type: 'discord', status: 'sent', error_code: null }],
        }),
      }),
    )
    const started = start()
    await started.completion
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      phase: 'uncertain',
      uncertainReason: 'result_mismatch',
      lookupAvailable: true,
      detail: null,
    })

    lookupMock
      .mockResolvedValueOnce(
        makeDetail({
          id: 822,
          result: 'success',
          channels: [{ channel_id: 9, type: 'discord', status: 'sent', error_code: null }],
        }),
      )
      .mockResolvedValueOnce(makeDetail({ id: 823, trigger_source: 'schedule' }))
      .mockResolvedValueOnce(
        makeDetail({
          id: 824,
          channels: [
            { channel_id: 5, type: 'telegram', status: 'sent', error_code: null },
            { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
          ],
        }),
      )

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      phase: 'uncertain',
      detail: null,
      lookup: { status: 'error', errorCode: 'invalid_response' },
    })
    expect(store.getSnapshot(1).record?.lookup.errorMessage).toContain('不一致')
    expect(store.getSnapshot(1).record?.lookup.errorMessage).not.toContain('未发送')

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      phase: 'uncertain',
      detail: null,
      lookup: { status: 'error', errorCode: 'invalid_response' },
    })

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(lookupMock).toHaveBeenCalledTimes(3)
    expect(lookupMock.mock.calls.map(([requestId]) => requestId)).toEqual([
      REQUEST_ID_1,
      REQUEST_ID_1,
      REQUEST_ID_1,
    ])
    expect(store.getSnapshot(1).record).toMatchObject({
      requestId: REQUEST_ID_1,
      phase: 'detail',
      detail: { id: 824, task_type: 'manual_notification_test' },
      lookupAvailable: false,
    })
    expect(executeMock).toHaveBeenCalledTimes(1)
    expect(generateRequestId).toHaveBeenCalledTimes(1)
  })

  it('rejects lookup mismatches for trigger source, channels, missing detail and known log id, then recovers', async () => {
    await getUncertainTask()
    const primary = makeDetail({ id: 830, result: 'success' })
    lookupMock
      .mockResolvedValueOnce(makeDetail({ id: 830, trigger_source: 'schedule' }))
      .mockResolvedValueOnce(
        makeDetail({
          id: 830,
          channels: [{ channel_id: 9, type: 'discord', status: 'sent', error_code: null }],
        }),
      )
      .mockResolvedValueOnce(makeDetail({ id: 830, channels: null }))
      .mockResolvedValueOnce(
        makeDetail({
          id: 830,
          channels: [
            { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
            { channel_id: 2, type: 'webhook', status: 'sent', error_code: null },
            { channel_id: 5, type: 'telegram', status: 'sent', error_code: null },
          ],
        }),
      )
      .mockResolvedValueOnce(primary)

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(store.lookup(queryClient)).toBe(true)
      await flush()
      await flush()
      expect(store.getSnapshot(1).record).toMatchObject({
        requestId: REQUEST_ID_1,
        phase: 'uncertain',
        detail: null,
        lookup: { status: 'error', errorCode: 'invalid_response' },
      })
      expect(store.getSnapshot(1).record?.lookup.errorMessage).toContain('不一致')
    }

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(lookupMock).toHaveBeenCalledTimes(5)
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: primary,
      lookup: { status: 'idle' },
    })
    expect(executeMock).toHaveBeenCalledTimes(1)
  })

  it('rejects a lookup detail with a different known log id and recovers on the same log id without replacing the running detail', async () => {
    executeMock.mockResolvedValueOnce(
      makeExecuteResponse({
        task_log: makeDetail({ id: 840, result: 'running', channels: null }),
      }),
    )
    const started = start()
    await started.completion
    const running = store.getSnapshot(1).record?.detail
    expect(running).toMatchObject({ id: 840, result: 'running', channels: null })

    lookupMock
      .mockResolvedValueOnce(makeDetail({ id: 841, result: 'success' }))
      .mockResolvedValueOnce(makeDetail({ id: 841, result: 'success' }))
      .mockResolvedValueOnce(makeDetail({ id: 840, result: 'unknown', channels: null }))
      .mockResolvedValueOnce(makeDetail({ id: 840, result: 'success' }))

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 840, result: 'running', channels: null },
      lookup: { status: 'error', errorCode: 'invalid_response' },
    })
    expect(store.getSnapshot(1).record?.detail).toBe(running)

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 840, result: 'running', channels: null },
      lookup: { status: 'error', errorCode: 'invalid_response' },
    })

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 840, result: 'unknown', channels: null },
      lookup: { status: 'idle' },
    })

    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    await flush()
    expect(store.getSnapshot(1).record).toMatchObject({
      phase: 'detail',
      detail: { id: 840, result: 'success' },
      lookupAvailable: false,
    })
    expect(store.lookup(queryClient)).toBe(false)
  })
})

describe('manual execution session scope and task log cache refresh', () => {
  it('invalidates only the task log prefix, keeping filters/pages and not clearing unrelated caches', async () => {
    const active = setupActiveList()
    const inactiveKey = taskLogListQueryKey({ range: '30d', page: 3, result: 'failed' })
    queryClient.setQueryData(inactiveKey, { marker: 'inactive' })
    const detailKey = taskLogDetailQueryKey(777)
    queryClient.setQueryData(detailKey, { id: 777 })
    const otherKey = ['notification-channels'] as const
    queryClient.setQueryData(otherKey, { channels: [1] })
    executeMock.mockResolvedValueOnce(makeExecuteResponse())

    try {
      const started = start()
      await started.completion
      expect(active.queryFn).toHaveBeenCalledTimes(1)
      expect(active.observer.getCurrentResult().data).toEqual({ marker: 'fresh' })
      expect(queryClient.getQueryState(active.key)?.isInvalidated).toBe(false)
      expect(queryClient.getQueryState(inactiveKey)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryData(inactiveKey)).toEqual({ marker: 'inactive' })
      expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(otherKey)?.isInvalidated).toBe(false)
      expect(queryClient.getQueryData(otherKey)).toEqual({ channels: [1] })
      expect(queryClient.getQueryCache().findAll({ queryKey: taskLogsQueryKey })).toHaveLength(3)
    } finally {
      active.unsubscribe()
    }
  })

  it('invalidates logs after an error that may have left a trace and when confirmation becomes stale', async () => {
    for (const error of [
      new ApiError(500, 'result_unknown'),
      new ApiError(409, 'confirmation_stale'),
      new ApiError(500, 'storage_error'),
    ]) {
      store.startNewTask()
      const active = setupActiveList()
      executeMock.mockRejectedValueOnce(error)
      const started = start()
      await started.completion
      expect(active.queryFn).toHaveBeenCalledTimes(1)
      active.unsubscribe()
    }
  })

  it('cancels an in-flight active list request and refetches it after execution completes', async () => {
    vi.useRealTimers()
    const key = taskLogListQueryKey(ACTIVE_PARAMS, ACTIVE_BASIS)
    queryClient.setQueryData(key, { marker: 'old' })
    const calls: AbortSignal[] = []
    const queryFn = vi.fn((context: { signal: AbortSignal }) => {
      calls.push(context.signal)
      if (calls.length === 1) {
        return new Promise<{ marker: string }>((resolve, reject) => {
          context.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      }
      return Promise.resolve({ marker: 'fresh' })
    })
    const observer = new QueryObserver(queryClient, {
      queryKey: key,
      queryFn: queryFn as never,
      staleTime: Number.POSITIVE_INFINITY,
    })
    const unsubscribe = observer.subscribe(() => {})
    try {
      const inFlight = observer.refetch().catch(() => undefined)
      await flush()
      expect(queryFn).toHaveBeenCalledTimes(1)
      expect(calls[0].aborted).toBe(false)

      executeMock.mockResolvedValueOnce(makeExecuteResponse())
      const started = start()
      await started.completion
      await inFlight
      expect(calls[0].aborted).toBe(true)
      expect(queryFn).toHaveBeenCalledTimes(2)
      expect(observer.getCurrentResult().data).toEqual({ marker: 'fresh' })
      expect(store.getSnapshot(1).record?.phase).toBe('detail')
    } finally {
      unsubscribe()
    }
  })

  it('clears the old session on epoch change, ignores late responses and prevents old 401 from affecting the new session', async () => {
    const pending = deferred<ManualNotificationExecuteDto>()
    executeMock.mockReturnValueOnce(pending.promise)
    const started = start()
    await flush()
    const oldGuard = executeMock.mock.calls[0][1]?.shouldTriggerUnauthorized
    const oldSignal = executeMock.mock.calls[0][1]?.signal
    expect(store.getSnapshot(1).record?.phase).toBe('executing')

    auth.epoch = 2
    expect(oldGuard?.()).toBe(false)
    store.syncEpoch(2)
    expect(oldSignal?.aborted).toBe(true)
    expect(store.getSnapshot(1).record).toBeNull()
    expect(store.getSnapshot(2).record).toBeNull()

    generateRequestId.mockReturnValueOnce(REQUEST_ID_2)
    executeMock.mockResolvedValueOnce(makeExecuteResponse({ task_log: makeDetail({ id: 1001 }) }))
    const next = store.startExecution(listInput(), queryClient)
    expect(next.accepted).toBe(true)
    if (next.accepted) {
      expect(next.requestId).toBe(REQUEST_ID_2)
      await next.completion
      expect(store.getSnapshot(2).record?.detail?.id).toBe(1001)
    }

    pending.reject(new ApiError(401, 'unauthorized'))
    await started.completion
    await flush()
    expect(store.getSnapshot(2).record).toMatchObject({
      requestId: REQUEST_ID_2,
      phase: 'detail',
      detail: { id: 1001 },
    })
    expect(store.getSnapshot(1).record).toBeNull()
  })

  it('aborts a pending lookup on session change and ignores its late response', async () => {
    executeMock.mockRejectedValueOnce(new ApiError(500, 'result_unknown'))
    const started = start()
    await started.completion
    const lookupPending = deferred<TaskLogDetailDto>()
    lookupMock.mockReturnValueOnce(lookupPending.promise)
    expect(store.lookup(queryClient)).toBe(true)
    await flush()
    const signal = lookupMock.mock.calls[0][1]?.signal
    auth = { epoch: 2, isAuthenticated: true }
    store.syncEpoch(2)
    expect(signal?.aborted).toBe(true)
    lookupPending.resolve(makeDetail({ id: 1002 }))
    await flush()
    await flush()
    expect(store.getSnapshot(2).record).toBeNull()
    expect(store.getSnapshot(1).record).toBeNull()
  })

  it('does not expose another epoch snapshot through getSnapshot', async () => {
    executeMock.mockResolvedValueOnce(makeExecuteResponse())
    const started = start()
    await started.completion
    expect(store.getSnapshot(1).record).not.toBeNull()
    expect(store.getSnapshot(2)).toEqual({ record: null, staleNotice: false })
    store.syncEpoch(2)
    expect(store.getSnapshot(1)).toEqual({ record: null, staleNotice: false })
    expect(store.getSnapshot(2)).toEqual({ record: null, staleNotice: false })
  })
})
