import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query'
import { SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS, systemSettingsQueryKey } from '@/api/system-settings'
import { useAuthStore } from '@/stores/auth'
import { getSystemSettingsCoordinator, saveSystemTimeZone } from '../system-settings-coordinator'
import { deriveSystemTimeZoneState } from '../system-time-zone-state'
import {
  shouldRefetchSystemSettingsOnFocus,
  systemSettingsQueryOptions,
} from '../use-system-settings'

const SHANGHAI = { timeZone: { kind: 'iana', name: 'Asia/Shanghai' } } as const

beforeEach(() => {
  onlineManager.setOnline(true)
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: true,
    sessionEpoch: 1,
  })
})

afterEach(() => {
  onlineManager.setOnline(true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('system settings query under offline/hanging conditions', () => {
  it('still invokes the bounded GET while offline and releases into a retryable timeout error', async () => {
    vi.useFakeTimers()
    onlineManager.setOnline(false)
    const fetchMock = vi.fn((url: string, init: RequestInit) => {
      void url
      void init
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const observer = new QueryObserver(client, {
      ...systemSettingsQueryOptions(true),
      gcTime: Infinity,
    })
    let latest = observer.getCurrentResult()
    const unsubscribe = observer.subscribe((result) => {
      latest = result
    })
    await vi.advanceTimersByTimeAsync(0)

    // networkMode: 'always' 让离线查询真正发起并受 10 秒上限约束，而不是 paused 挂 75 分钟。
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(latest.fetchStatus).toBe('fetching')
    expect(latest.status).toBe('pending')
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS - 1)
    expect(latest.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()
    await Promise.resolve()

    expect(init.signal?.aborted).toBe(true)
    expect(latest.status).toBe('error')
    expect(latest.fetchStatus).toBe('idle')
    const coordinator = getSystemSettingsCoordinator(client)
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 1,
      fatalErrorKind: null,
      lastErrorKind: 'timeout',
    })
    const state = deriveSystemTimeZoneState({
      query: latest,
      sync: coordinator.getSnapshot().query,
      sessionEpoch: 1,
      manualRetrying: false,
    })
    expect(state).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'timeout',
      stale: false,
      retrying: false,
      showError: true,
    })
    unsubscribe()
    client.clear()
  })

  it('aborts a hanging GET when the active query is cancelled and does not leave a pending timer or listener', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((url: string, init: RequestInit) => {
      void url
      void init
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const observer = new QueryObserver(client, {
      ...systemSettingsQueryOptions(true),
      gcTime: Infinity,
    })
    let latest = observer.getCurrentResult()
    const unsubscribe = observer.subscribe((result) => {
      latest = result
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.signal?.aborted).toBe(false)

    const cancelling = client.cancelQueries({ queryKey: systemSettingsQueryKey })
    await vi.advanceTimersByTimeAsync(0)
    await cancelling

    expect(init.signal?.aborted).toBe(true)
    expect(latest.fetchStatus).toBe('idle')
    expect(latest.status).not.toBe('error')
    unsubscribe()
    client.clear()
  })

  it('bounds an offline save, releases the shared lock and does not queue it for reconnect/login', async () => {
    vi.useFakeTimers()
    onlineManager.setOnline(false)
    const fetchMock = vi.fn((url: string, init: RequestInit) => {
      void url
      void init
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const coordinator = getSystemSettingsCoordinator(client)

    const saving = saveSystemTimeZone(client, 'Asia/Tokyo')
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('PUT')

    await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS - 1)
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(saving).resolves.toBe(false)

    expect(init.signal?.aborted).toBe(true)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: 1,
      lastErrorKind: 'timeout',
    })

    onlineManager.setOnline(true)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    client.clear()
  })

  it('suppresses focus refetch for no-data errors but permits cached errors and normal states', () => {
    const options = systemSettingsQueryOptions(true)
    expect(options.networkMode).toBe('always')
    expect(options.retry).toBe(false)
    expect(options.refetchOnReconnect).toBe(true)
    expect(options.refetchOnWindowFocus).toBe(shouldRefetchSystemSettingsOnFocus)
    expect(
      shouldRefetchSystemSettingsOnFocus({ state: { data: undefined, status: 'error' } }),
    ).toBe(false)
    expect(shouldRefetchSystemSettingsOnFocus({ state: { data: SHANGHAI, status: 'error' } })).toBe(
      true,
    )
    expect(
      shouldRefetchSystemSettingsOnFocus({ state: { data: undefined, status: 'pending' } }),
    ).toBe(true)
    expect(
      shouldRefetchSystemSettingsOnFocus({ state: { data: SHANGHAI, status: 'success' } }),
    ).toBe(true)
  })
})
