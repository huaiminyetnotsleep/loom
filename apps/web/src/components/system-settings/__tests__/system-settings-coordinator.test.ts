import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query'
import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import { ApiError } from '@/api/client'
import {
  InvalidSystemSettingsResponseError,
  SystemSettingsRequestTimeoutError,
  systemSettingsQueryKey,
} from '@/api/system-settings'
import { useAuthStore } from '@/stores/auth'
import { getSystemSettingsCoordinator, saveSystemTimeZone } from '../system-settings-coordinator'
import { deriveSystemTimeZoneState } from '../system-time-zone-state'
import { deriveSystemTimeZoneView } from '../system-time-zone-view'
import { systemSettingsQueryOptions } from '../use-system-settings'

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getSystemSettings: mocks.getSettings,
    updateSystemSettings: mocks.updateSettings,
  }
})

const SHANGHAI: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'Asia/Shanghai' } }
const TOKYO: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'Asia/Tokyo' } }
const UTC: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'UTC' } }

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason?: unknown) => void = () => {}
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const flush = async () => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function observe(client: QueryClient) {
  const observer = new QueryObserver(client, {
    ...systemSettingsQueryOptions(true),
    gcTime: Infinity,
  })
  let latest = observer.getCurrentResult()
  const unsubscribe = observer.subscribe((result) => {
    latest = result
  })
  return {
    observer,
    unsubscribe,
    get latest() {
      return latest
    },
  }
}

function derived(
  client: QueryClient,
  query: Parameters<typeof deriveSystemTimeZoneState>[0]['query'],
) {
  const coordinator = getSystemSettingsCoordinator(client)
  return deriveSystemTimeZoneState({
    query,
    sync: coordinator.getSnapshot().query,
    sessionEpoch: useAuthStore.getState().sessionEpoch,
    manualRetrying: false,
  })
}

let clients: QueryClient[] = []
function newClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  })
  clients.push(client)
  return client
}

beforeEach(() => {
  onlineManager.setOnline(true)
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: true,
    sessionEpoch: 1,
  })
  mocks.getSettings.mockReset()
  mocks.updateSettings.mockReset()
})

afterEach(() => {
  onlineManager.setOnline(true)
  for (const client of clients) {
    client.clear()
  }
  clients = []
  vi.restoreAllMocks()
})

describe('shared query failure memory with a real QueryClient/QueryObserver', () => {
  it('keeps a corrupted repair entry and failure kind across retry pending and later network failures', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const first = deferred<SystemSettingsDto>()
    const second = deferred<SystemSettingsDto>()
    const third = deferred<SystemSettingsDto>()
    mocks.getSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const observed = observe(client)
    await flush()
    expect(mocks.getSettings).toHaveBeenCalledTimes(1)

    first.reject(new ApiError(500, 'system_timezone_corrupted'))
    await flush()
    expect(observed.latest.status).toBe('error')
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 1,
      fatalErrorKind: 'corrupted',
      lastErrorKind: 'corrupted',
    })
    const corrupted = derived(client, observed.latest)
    expect(corrupted).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      stale: false,
      refreshErrorKind: null,
      showError: true,
      retrying: false,
    })
    expect(deriveSystemTimeZoneView({ ...corrupted, draft: 'Asia/Tokyo' })).toMatchObject({
      mode: 'repair',
      pickerValue: 'Asia/Tokyo',
      canSave: true,
    })

    const retryPending = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    // 重试变成 pending 时错误记忆仍在：保留修复表单、草稿与焦点，不回到骨架或不可用页。
    expect(observed.latest.status).toBe('pending')
    expect(coordinator.getSnapshot().query.fatalErrorKind).toBe('corrupted')
    const retrying = derived(client, observed.latest)
    expect(retrying).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      retrying: true,
      showError: true,
    })
    expect(deriveSystemTimeZoneView({ ...retrying, draft: 'Asia/Tokyo' }).mode).toBe('repair')

    second.reject(new TypeError('Failed to fetch'))
    await retryPending
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 1,
      fatalErrorKind: 'corrupted',
      lastErrorKind: 'network',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      showError: true,
    })

    const recoveredRetry = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    third.resolve(TOKYO)
    await recoveredRetry
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 1,
      fatalErrorKind: null,
      lastErrorKind: null,
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: TOKYO.timeZone,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      showError: false,
    })
    observed.unsubscribe()
  })

  it('keeps the unavailable error and retry button state across a no-data manual retry', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const first = deferred<SystemSettingsDto>()
    const second = deferred<SystemSettingsDto>()
    const third = deferred<SystemSettingsDto>()
    mocks.getSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const observed = observe(client)
    await flush()

    first.reject(new ApiError(500, 'system_timezone_unavailable'))
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 1,
      fatalErrorKind: null,
      lastErrorKind: 'unavailable',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      retrying: false,
      showError: true,
    })

    const retryPending = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    expect(observed.latest.status).toBe('pending')
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      retrying: true,
      showError: true,
    })

    second.reject(new SystemSettingsRequestTimeoutError())
    await retryPending
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      fatalErrorKind: null,
      lastErrorKind: 'timeout',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'timeout',
      retrying: false,
      showError: true,
    })

    const finalRetry = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    third.resolve(UTC)
    await finalRetry
    await flush()
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: UTC.timeZone,
      errorKind: null,
      showError: false,
    })
    observed.unsubscribe()
  })

  it('keeps cached data on recoverable background failure but marks it stale with the failure kind', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const first = deferred<SystemSettingsDto>()
    const second = deferred<SystemSettingsDto>()
    const third = deferred<SystemSettingsDto>()
    mocks.getSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const observed = observe(client)
    await flush()
    first.resolve(SHANGHAI)
    await flush()
    expect(observed.latest.status).toBe('success')
    const initialUpdatedAt = derived(client, observed.latest).updatedAt
    expect(initialUpdatedAt).toBeGreaterThan(0)

    const failedRefresh = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    second.reject(new ApiError(503, 'service_down'))
    await failedRefresh
    await flush()
    expect(observed.latest.status).toBe('error')
    expect(observed.latest.data).toEqual(SHANGHAI)
    expect(coordinator.getSnapshot().query).toMatchObject({
      fatalErrorKind: null,
      lastErrorKind: 'unavailable',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: SHANGHAI.timeZone,
      errorKind: null,
      stale: true,
      refreshErrorKind: 'unavailable',
      updatedAt: initialUpdatedAt,
      showError: true,
    })

    const retryPending = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    third.resolve(TOKYO)
    await retryPending
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      fatalErrorKind: null,
      lastErrorKind: null,
    })
    const recovered = derived(client, observed.latest)
    expect(recovered).toMatchObject({
      status: 'ready',
      timeZone: TOKYO.timeZone,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      showError: false,
    })
    expect(recovered.updatedAt).toBeGreaterThan(0)
    observed.unsubscribe()
  })

  it('does not resurrect cached data once corruption happens, even while retrying or on a later network error', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const first = deferred<SystemSettingsDto>()
    const second = deferred<SystemSettingsDto>()
    const third = deferred<SystemSettingsDto>()
    const fourth = deferred<SystemSettingsDto>()
    mocks.getSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
      .mockReturnValueOnce(fourth.promise)
    const observed = observe(client)
    await flush()
    first.resolve(SHANGHAI)
    await flush()
    expect(derived(client, observed.latest).status).toBe('ready')

    const corruptedRefresh = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    second.reject(new ApiError(500, 'system_timezone_corrupted'))
    await corruptedRefresh
    await flush()
    expect(observed.latest.data).toEqual(SHANGHAI)
    expect(coordinator.getSnapshot().query).toMatchObject({
      fatalErrorKind: 'corrupted',
      lastErrorKind: 'corrupted',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
    })

    const retryPending = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      retrying: true,
    })

    third.reject(new TypeError('offline'))
    await retryPending
    await flush()
    expect(coordinator.getSnapshot().query).toMatchObject({
      fatalErrorKind: 'corrupted',
      lastErrorKind: 'network',
    })
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      retrying: false,
    })

    const finalRetry = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    fourth.resolve(TOKYO)
    await finalRetry
    await flush()
    expect(derived(client, observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: TOKYO.timeZone,
      stale: false,
    })
    observed.unsubscribe()
  })

  it.each([
    ['invalid response', 'invalid', new InvalidSystemSettingsResponseError()],
    ['unauthorized', 'unauthorized', new ApiError(401, 'unauthorized')],
    ['unknown', 'unknown', new ApiError(404, 'not_found')],
  ] as const)(
    'does not treat cached data as valid after a fatal %s',
    async (_label, expectedKind, error) => {
      const client = newClient()
      const first = deferred<SystemSettingsDto>()
      const second = deferred<SystemSettingsDto>()
      mocks.getSettings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const observed = observe(client)
      await flush()
      first.resolve(SHANGHAI)
      await flush()

      const refresh = observed.observer.refetch({ cancelRefetch: false })
      await flush()
      second.reject(error)
      await refresh
      await flush()
      expect(observed.latest.data).toEqual(SHANGHAI)
      expect(derived(client, observed.latest)).toMatchObject({
        status: 'error',
        timeZone: null,
        errorKind: expectedKind,
        stale: false,
        refreshErrorKind: null,
        updatedAt: null,
        showError: true,
      })
      observed.unsubscribe()
    },
  )

  it('resets failure memory and ignores old data when the session cache is cleared', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const first = deferred<SystemSettingsDto>()
    mocks.getSettings.mockReturnValueOnce(first.promise)
    const observed = observe(client)
    await flush()
    first.reject(new ApiError(500, 'system_timezone_corrupted'))
    await flush()
    expect(coordinator.getSnapshot().query.fatalErrorKind).toBe('corrupted')

    useAuthStore.setState({ sessionEpoch: 2, isAuthenticated: true })
    client.clear()
    expect(coordinator.getSnapshot().query).toMatchObject({
      epoch: 2,
      fatalErrorKind: null,
      lastErrorKind: null,
    })
    expect(client.getQueryData(systemSettingsQueryKey)).toBeUndefined()

    const newSessionFetch = deferred<SystemSettingsDto>()
    mocks.getSettings.mockReturnValueOnce(newSessionFetch.promise)
    const newObserved = observe(client)
    await flush()
    expect(derived(client, newObserved.latest)).toMatchObject({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
    })
    newSessionFetch.resolve(UTC)
    await flush()
    expect(derived(client, newObserved.latest)).toMatchObject({
      status: 'ready',
      timeZone: UTC.timeZone,
      stale: false,
    })
    observed.unsubscribe()
    newObserved.unsubscribe()
  })
})

describe('shared save coordination', () => {
  it('locks across hook instances and same-tick calls until the first save settles', async () => {
    const client = newClient()
    const pending = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(pending.promise)

    const first = saveSystemTimeZone(client, 'Asia/Tokyo')
    expect(getSystemSettingsCoordinator(client).getSnapshot().save.activeEpoch).toBe(1)
    // 另一实例/重挂载看到同一个共享快照。
    expect(getSystemSettingsCoordinator(client).getSnapshot().save.activeEpoch).toBe(1)
    const second = saveSystemTimeZone(client, 'UTC')
    await expect(second).resolves.toBe(false)
    expect(mocks.updateSettings).toHaveBeenCalledTimes(1)
    expect(mocks.updateSettings).toHaveBeenCalledWith({ timeZone: 'Asia/Tokyo' })

    pending.resolve(TOKYO)
    await expect(first).resolves.toBe(true)
    expect(getSystemSettingsCoordinator(client).getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorKind: null,
    })
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(TOKYO)

    mocks.updateSettings.mockResolvedValueOnce(UTC)
    await expect(saveSystemTimeZone(client, 'UTC')).resolves.toBe(true)
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2)
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
  })

  it('normalizes aliases, rejects invalid selections without a request and clears locks after failures', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)

    await expect(saveSystemTimeZone(client, '+08:00')).resolves.toBe(false)
    expect(mocks.updateSettings).not.toHaveBeenCalled()
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: 1,
      lastErrorKind: 'invalid',
    })

    mocks.updateSettings.mockRejectedValueOnce(new ApiError(503, 'service_down'))
    await expect(saveSystemTimeZone(client, 'GMT')).resolves.toBe(false)
    expect(mocks.updateSettings).toHaveBeenCalledWith({ timeZone: 'UTC' })
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: 1,
      lastErrorKind: 'unavailable',
    })

    mocks.updateSettings.mockRejectedValueOnce(new SystemSettingsRequestTimeoutError())
    await expect(saveSystemTimeZone(client, 'UTC')).resolves.toBe(false)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorKind: 'timeout',
    })

    mocks.updateSettings.mockResolvedValueOnce(UTC)
    await expect(saveSystemTimeZone(client, 'UTC')).resolves.toBe(true)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: null,
      lastErrorKind: null,
    })
  })

  it('does not queue offline saves and releases the lock on failure', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    onlineManager.setOnline(false)
    mocks.updateSettings.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    await expect(saveSystemTimeZone(client, 'Asia/Tokyo')).resolves.toBe(false)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: 1,
      lastErrorKind: 'network',
    })

    onlineManager.setOnline(true)
    await flush()
    // 没有进入 TanStack 离线队列，重新联网后不会自动重发或等到下次登录。
    expect(mocks.updateSettings).toHaveBeenCalledTimes(1)
    expect(coordinator.getSnapshot().save.activeEpoch).toBeNull()
  })

  it('does not block a new session behind an old pending save, and discards late old responses without touching the new session', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const oldPut = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(oldPut.promise)
    const oldSave = saveSystemTimeZone(client, 'Asia/Tokyo')
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(1)

    useAuthStore.setState({ sessionEpoch: 2, isAuthenticated: true })
    const newGet = deferred<SystemSettingsDto>()
    mocks.getSettings.mockReturnValueOnce(newGet.promise)
    const observed = observe(client)
    await flush()
    expect(mocks.getSettings).toHaveBeenCalledTimes(1)

    const cancelSpy = vi.spyOn(client, 'cancelQueries')
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries')

    // 旧会话的迟到成功既不能写缓存，也不能取消新会话 GET 或触发失效。
    oldPut.resolve(TOKYO)
    await expect(oldSave).resolves.toBe(false)
    expect(client.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(cancelSpy).not.toHaveBeenCalled()
    expect(invalidateSpy).not.toHaveBeenCalled()
    expect(coordinator.getSnapshot().save.activeEpoch).toBeNull()

    // 新会话的保存不受旧锁影响，并且可立即开始。
    const newPut = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(newPut.promise)
    const newSave = saveSystemTimeZone(client, 'UTC')
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(2)
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2)

    // 新保存返回前旧会话的迟到错误也不会改动新会话状态。
    newPut.resolve(UTC)
    await expect(newSave).resolves.toBe(true)
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: null,
      lastErrorKind: null,
    })

    // 新会话 GET 的迟到响应不覆盖刚保存的权威值。
    newGet.resolve(SHANGHAI)
    await flush()
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
    observed.unsubscribe()
  })

  it('lets a new session save while the old session save is still pending and protects its lock', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const oldPut = deferred<SystemSettingsDto>()
    const newPut = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(oldPut.promise).mockReturnValueOnce(newPut.promise)
    const oldSave = saveSystemTimeZone(client, 'Asia/Tokyo')

    useAuthStore.setState({ sessionEpoch: 2, isAuthenticated: true })
    const newSave = saveSystemTimeZone(client, 'UTC')
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(2)
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2)

    const cancelSpy = vi.spyOn(client, 'cancelQueries')
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
    oldPut.resolve(TOKYO)
    await expect(oldSave).resolves.toBe(false)
    // 旧 finally 不会清掉新保存的锁，也不会写缓存或触发刷新。
    expect(coordinator.getSnapshot().save.activeEpoch).toBe(2)
    expect(client.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(cancelSpy).not.toHaveBeenCalled()
    expect(invalidateSpy).not.toHaveBeenCalled()

    newPut.resolve(UTC)
    await expect(newSave).resolves.toBe(true)
    expect(coordinator.getSnapshot().save.activeEpoch).toBeNull()
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
  })

  it('ignores an old session failure and leaves the new session free to save', async () => {
    const client = newClient()
    const coordinator = getSystemSettingsCoordinator(client)
    const oldPut = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(oldPut.promise)
    const oldSave = saveSystemTimeZone(client, 'Asia/Tokyo')
    useAuthStore.setState({ sessionEpoch: 2, isAuthenticated: true })
    oldPut.reject(new ApiError(503, 'service_down'))
    await expect(oldSave).resolves.toBe(false)
    expect(coordinator.getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: null,
      lastErrorKind: null,
    })

    mocks.updateSettings.mockResolvedValueOnce(UTC)
    await expect(saveSystemTimeZone(client, 'UTC')).resolves.toBe(true)
  })

  it('cancels an in-flight old GET before writing the saved value so late GET data cannot overwrite it', async () => {
    const client = newClient()
    const oldGet = deferred<SystemSettingsDto>()
    mocks.getSettings.mockReturnValueOnce(oldGet.promise)
    const observed = observe(client)
    await flush()
    const cancelSpy = vi.spyOn(client, 'cancelQueries')
    const put = deferred<SystemSettingsDto>()
    mocks.updateSettings.mockReturnValueOnce(put.promise)

    const saving = saveSystemTimeZone(client, 'Asia/Tokyo')
    put.resolve(TOKYO)
    await expect(saving).resolves.toBe(true)
    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: systemSettingsQueryKey })
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(TOKYO)

    oldGet.resolve(SHANGHAI)
    await flush()
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(TOKYO)
    observed.unsubscribe()
  })

  it('does not keep saving while invalidating other active queries hangs, and swallows only secondary invalidation failures', async () => {
    const client = newClient()
    const otherQuery = deferred<unknown>()
    const otherObserver = new QueryObserver<unknown, Error>(client, {
      queryKey: ['domains'],
      queryFn: () => otherQuery.promise,
      gcTime: Infinity,
      retry: false,
    })
    const unsubscribeOther = otherObserver.subscribe(() => {})
    mocks.updateSettings.mockResolvedValueOnce(TOKYO)

    const saving = saveSystemTimeZone(client, 'Asia/Tokyo')
    await expect(saving).resolves.toBe(true)
    expect(client.getQueryData(systemSettingsQueryKey)).toEqual(TOKYO)
    expect(getSystemSettingsCoordinator(client).getSnapshot().save.activeEpoch).toBeNull()
    unsubscribeOther()

    const rejectClient = newClient()
    const invalidateSpy = vi
      .spyOn(rejectClient, 'invalidateQueries')
      .mockRejectedValueOnce(new Error('secondary refresh failed'))
    mocks.updateSettings.mockResolvedValueOnce(UTC)
    await expect(saveSystemTimeZone(rejectClient, 'UTC')).resolves.toBe(true)
    await flush()
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(rejectClient.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
  })

  it('returns false without requesting when signed out', async () => {
    const client = newClient()
    useAuthStore.setState({ isAuthenticated: false, sessionEpoch: 2 })
    await expect(saveSystemTimeZone(client, 'UTC')).resolves.toBe(false)
    expect(mocks.updateSettings).not.toHaveBeenCalled()
  })
})
