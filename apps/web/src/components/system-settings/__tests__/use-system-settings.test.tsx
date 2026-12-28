import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import { ApiError } from '@/api/client'
import { systemSettingsQueryKey } from '@/api/system-settings'
import {
  shouldRefetchSystemSettingsOnFocus,
  useSystemSettingsQuery,
  useSystemTimeZone,
  useUpdateSystemTimeZone,
  type SystemTimeZoneState,
  type UpdateSystemTimeZoneState,
} from '../use-system-settings'

interface CapturedQueryOptions {
  queryKey: readonly unknown[]
  queryFn: (context: { signal: AbortSignal }) => Promise<SystemSettingsDto>
  enabled: boolean
  retry: boolean
  staleTime: number
  networkMode: string
  refetchOnWindowFocus: (query: { state: { data: unknown; status: string } }) => boolean
  refetchOnReconnect: boolean
}

interface QueryResultMock {
  status: 'pending' | 'error' | 'success'
  data: SystemSettingsDto | undefined
  error: unknown
  fetchStatus: 'fetching' | 'paused' | 'idle'
  dataUpdatedAt: number
  isSuccess: boolean
  isError: boolean
  isPending: boolean
  refetch: (options?: { cancelRefetch?: boolean }) => Promise<unknown>
}

interface AuthStateMock {
  isAuthenticated: boolean
  sessionEpoch: number
}

const mocks = vi.hoisted(() => ({
  authState: { isAuthenticated: true, sessionEpoch: 1 } as AuthStateMock,
  queryClient: undefined as QueryClient | undefined,
  queryOptions: undefined as CapturedQueryOptions | undefined,
  queryResult: undefined as QueryResultMock | undefined,
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: Object.assign(
    (selector?: (state: AuthStateMock) => unknown) =>
      selector ? selector(mocks.authState) : mocks.authState,
    {
      getState: () => mocks.authState,
      subscribe: () => () => {},
    },
  ),
}))

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQueryClient: () => mocks.queryClient,
    useQuery: (options: CapturedQueryOptions) => {
      mocks.queryOptions = options
      return mocks.queryResult
    },
  }
})

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getSystemSettings: mocks.getSettings,
    updateSystemSettings: mocks.updateSettings,
  }
})

let capturedState: SystemTimeZoneState | undefined
let capturedUpdate: UpdateSystemTimeZoneState | undefined

function TimeZoneConsumer() {
  capturedState = useSystemTimeZone()
  return null
}

function UpdateConsumer() {
  capturedUpdate = useUpdateSystemTimeZone()
  return null
}

function QueryConsumer() {
  useSystemSettingsQuery()
  return null
}

const readyDto: SystemSettingsDto = {
  timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
}
const tokyoDto: SystemSettingsDto = {
  timeZone: { kind: 'iana', name: 'Asia/Tokyo' },
}

function result(overrides: Partial<QueryResultMock> = {}): QueryResultMock {
  return {
    status: 'pending',
    data: undefined,
    error: null,
    fetchStatus: 'idle',
    dataUpdatedAt: 0,
    isSuccess: false,
    isError: false,
    isPending: true,
    refetch: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason?: unknown) => void = () => {}
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  mocks.queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  })
  mocks.queryOptions = undefined
  mocks.queryResult = result()
  mocks.getSettings.mockReset()
  mocks.updateSettings.mockReset()
  capturedState = undefined
  capturedUpdate = undefined
  mocks.authState = { isAuthenticated: true, sessionEpoch: 1 }
})

afterEach(() => {
  mocks.queryClient?.clear()
  vi.restoreAllMocks()
})

describe('useSystemSettingsQuery', () => {
  it('uses the shared bounded offline-safe query config and only enables it when authenticated', async () => {
    renderToStaticMarkup(<QueryConsumer />)

    expect(mocks.queryOptions).toMatchObject({
      queryKey: systemSettingsQueryKey,
      enabled: true,
      retry: false,
      staleTime: 0,
      networkMode: 'always',
      refetchOnReconnect: true,
    })
    expect(mocks.queryOptions?.refetchOnWindowFocus).toBe(shouldRefetchSystemSettingsOnFocus)
    expect(
      shouldRefetchSystemSettingsOnFocus({ state: { data: undefined, status: 'error' } }),
    ).toBe(false)
    expect(shouldRefetchSystemSettingsOnFocus({ state: { data: readyDto, status: 'error' } })).toBe(
      true,
    )

    const controller = new AbortController()
    mocks.getSettings.mockResolvedValue(readyDto)
    await expect(mocks.queryOptions?.queryFn({ signal: controller.signal })).resolves.toEqual(
      readyDto,
    )
    expect(mocks.getSettings).toHaveBeenCalledWith(controller.signal)

    mocks.authState = { ...mocks.authState, isAuthenticated: false }
    renderToStaticMarkup(<QueryConsumer />)
    expect(mocks.queryOptions?.enabled).toBe(false)
  })
})

describe('useSystemTimeZone', () => {
  it('exposes loading without falling back to UTC or browser time zone', () => {
    mocks.queryResult = result({ status: 'pending', fetchStatus: 'fetching', isPending: true })
    renderToStaticMarkup(<TimeZoneConsumer />)
    expect(capturedState).toMatchObject({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: false,
      showError: false,
    })
  })

  it('exposes the shared effective time zone and update timestamp once loaded', () => {
    mocks.queryClient?.setQueryData(systemSettingsQueryKey, readyDto)
    mocks.queryResult = result({
      status: 'success',
      data: readyDto,
      dataUpdatedAt: 1234,
      isSuccess: true,
      isPending: false,
    })
    renderToStaticMarkup(<TimeZoneConsumer />)
    expect(capturedState).toMatchObject({
      status: 'ready',
      timeZone: readyDto.timeZone,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: 1234,
      showError: false,
    })
  })

  it('keeps cached data marked stale when a background refresh fails with a recoverable error', () => {
    mocks.queryClient?.setQueryData(systemSettingsQueryKey, readyDto)
    mocks.queryResult = result({
      status: 'error',
      data: readyDto,
      error: new TypeError('Failed to fetch'),
      dataUpdatedAt: 555,
      isError: true,
      isPending: false,
    })
    renderToStaticMarkup(<TimeZoneConsumer />)
    expect(capturedState).toMatchObject({
      status: 'ready',
      timeZone: readyDto.timeZone,
      errorKind: null,
      stale: true,
      refreshErrorKind: 'network',
      updatedAt: 555,
      showError: true,
    })
  })

  it('exposes a classified fatal error with null time zone and manual retry', () => {
    const refetch = vi.fn().mockResolvedValue(undefined)
    mocks.queryResult = result({
      status: 'error',
      data: readyDto,
      error: new ApiError(500, 'system_timezone_corrupted'),
      dataUpdatedAt: 555,
      isError: true,
      isPending: false,
      refetch,
    })
    renderToStaticMarkup(<TimeZoneConsumer />)
    expect(capturedState).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      showError: true,
    })

    capturedState?.retry()
    expect(refetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })
})

describe('useUpdateSystemTimeZone', () => {
  it('shares saving state across remounts, blocks concurrent saves and clears it after success', async () => {
    const put = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(put.promise)
    renderToStaticMarkup(<UpdateConsumer />)

    const first = capturedUpdate?.save('Asia/Tokyo')
    expect(mocks.updateSettings).toHaveBeenCalledWith({ timeZone: 'Asia/Tokyo' })
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(true)
    await expect(capturedUpdate?.save('UTC')).resolves.toBe(false)
    expect(mocks.updateSettings).toHaveBeenCalledTimes(1)

    put.resolve(tokyoDto)
    await expect(first).resolves.toBe(true)
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate).toMatchObject({
      saving: false,
      errorKind: null,
      errorMessage: null,
    })
  })

  it('normalizes valid aliases before sending and rejects invalid selections without a request', async () => {
    mocks.updateSettings.mockResolvedValue({ timeZone: { kind: 'iana', name: 'UTC' } })
    renderToStaticMarkup(<UpdateConsumer />)

    await expect(capturedUpdate?.save('GMT')).resolves.toBe(true)
    expect(mocks.updateSettings).toHaveBeenCalledWith({ timeZone: 'UTC' })

    mocks.updateSettings.mockClear()
    await expect(capturedUpdate?.save('+08:00')).resolves.toBe(false)
    expect(mocks.updateSettings).not.toHaveBeenCalled()
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.errorKind).toBe('invalid')
  })

  it('exposes fixed save error copy, clears saving and allows retry after failure', async () => {
    mocks.updateSettings.mockRejectedValueOnce(new ApiError(500, 'system_timezone_unavailable'))
    renderToStaticMarkup(<UpdateConsumer />)

    await expect(capturedUpdate?.save('Asia/Tokyo')).resolves.toBe(false)
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(false)
    expect(capturedUpdate?.errorKind).toBe('unavailable')
    expect(capturedUpdate?.errorMessage).toContain('暂时不可用')
    expect(capturedUpdate?.errorMessage).not.toContain('system_timezone_unavailable')
    expect(mocks.queryClient?.getQueryData(systemSettingsQueryKey)).toBeUndefined()

    mocks.updateSettings.mockResolvedValueOnce(tokyoDto)
    await expect(capturedUpdate?.save('Asia/Tokyo')).resolves.toBe(true)
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate).toMatchObject({ saving: false, errorKind: null })
  })

  it('drops a late old-session response, exposes no old saving lock and lets a new session save immediately', async () => {
    const oldPut = deferred<SystemSettingsDto>()
    const newPut = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(oldPut.promise).mockReturnValueOnce(newPut.promise)
    renderToStaticMarkup(<UpdateConsumer />)

    const oldSave = capturedUpdate?.save('Asia/Tokyo')
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(true)

    mocks.authState = { isAuthenticated: true, sessionEpoch: 2 }
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(false)
    const newSave = capturedUpdate?.save('UTC')
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2)

    oldPut.resolve(tokyoDto)
    await expect(oldSave).resolves.toBe(false)
    expect(mocks.queryClient?.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(true)

    newPut.resolve({ timeZone: { kind: 'iana', name: 'UTC' } })
    await expect(newSave).resolves.toBe(true)
    expect(mocks.queryClient?.getQueryData(systemSettingsQueryKey)).toEqual({
      timeZone: { kind: 'iana', name: 'UTC' },
    })
    renderToStaticMarkup(<UpdateConsumer />)
    expect(capturedUpdate?.saving).toBe(false)
  })
})
