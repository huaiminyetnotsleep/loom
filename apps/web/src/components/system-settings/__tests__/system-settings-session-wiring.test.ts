import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryObserver } from '@tanstack/react-query'
import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import { setUnauthorizedHandler } from '@/api/client'
import { SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS, systemSettingsQueryKey } from '@/api/system-settings'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'
import { getSystemSettingsCoordinator, saveSystemTimeZone } from '../system-settings-coordinator'
import { deriveSystemTimeZoneState } from '../system-time-zone-state'
import { systemSettingsQueryOptions } from '../use-system-settings'

const mocks = vi.hoisted(() => ({
  dismissToasts: vi.fn(),
}))

vi.mock('@/components/shared/app-toast', () => ({ dismiss: mocks.dismissToasts }))

const SHANGHAI: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'Asia/Shanghai' } }
const PARIS: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'Europe/Paris' } }
const TOKYO: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'Asia/Tokyo' } }
const UTC: SystemSettingsDto = { timeZone: { kind: 'iana', name: 'UTC' } }

const ALLOWED_URLS = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/setup',
  '/api/system-settings',
])

interface ControlledRequest {
  readonly url: string
  readonly method: string
  readonly init: RequestInit
  readonly signal: AbortSignal | undefined
  aborted: boolean
  settled: boolean
  respond: (status: number, body: unknown) => void
  reject: (error: unknown) => void
}

interface FetchHarness {
  readonly fetchMock: ReturnType<typeof vi.fn>
  readonly requests: ControlledRequest[]
  nextRequest: (url: string, method?: string) => ControlledRequest
  rejectAll: (error: unknown) => void
}

function createFetchHarness(options: { ignoreAbort?: boolean } = {}): FetchHarness {
  const requests: ControlledRequest[] = []
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!ALLOWED_URLS.has(url)) {
      throw new Error(`Unexpected fetch outside system-settings/auth wiring: ${url}`)
    }
    const signal = init?.signal ?? undefined
    let settleResponse: ((response: Response) => void) | undefined
    let settleError: ((error: unknown) => void) | undefined
    const promise = new Promise<Response>((resolve, reject) => {
      settleResponse = resolve
      settleError = reject
    })
    const record: ControlledRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      init: init ?? {},
      signal,
      aborted: signal?.aborted ?? false,
      settled: false,
      respond(status, body) {
        if (record.settled) return
        record.settled = true
        settleResponse?.(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      },
      reject(error) {
        if (record.settled) return
        record.settled = true
        settleError?.(error)
      },
    }
    if (signal) {
      const onAbort = () => {
        record.aborted = true
        if (!options.ignoreAbort) record.reject(new DOMException('Aborted', 'AbortError'))
      }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    requests.push(record)
    return promise
  })
  return {
    fetchMock,
    requests,
    nextRequest(url, method = 'GET') {
      const request = requests.find(
        (candidate) =>
          !candidate.settled && candidate.url === url && candidate.method === method.toUpperCase(),
      )
      if (!request) throw new Error(`No pending ${method} request recorded for ${url}`)
      return request
    },
    rejectAll(error) {
      for (const request of requests) {
        request.reject(error)
      }
    },
  }
}

function createSystemSettingsObserver() {
  getSystemSettingsCoordinator(queryClient)
  return new QueryObserver(queryClient, {
    ...systemSettingsQueryOptions(true),
    gcTime: Infinity,
  })
}

type SystemSettingsObserver = ReturnType<typeof createSystemSettingsObserver>
type SystemSettingsObserverResult = ReturnType<SystemSettingsObserver['getCurrentResult']>

interface ObservedSystemSettings {
  readonly observer: SystemSettingsObserver
  readonly unsubscribe: () => void
  readonly latest: SystemSettingsObserverResult
}

let harness: FetchHarness | undefined
let observers: (() => void)[] = []
let sessionBase = 0
let unauthorizedCalls = 0

const flush = async () => {
  for (let index = 0; index < 3; index += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
}

function setupHarness(options?: { ignoreAbort?: boolean }): FetchHarness {
  harness = createFetchHarness(options)
  vi.stubGlobal('fetch', harness.fetchMock)
  return harness
}

function observeSystemSettings(): ObservedSystemSettings {
  const observer = createSystemSettingsObserver()
  let latest = observer.getCurrentResult()
  const unsubscribe = observer.subscribe((result) => {
    latest = result
  })
  let active = true
  const dispose = () => {
    if (!active) return
    active = false
    unsubscribe()
  }
  observers.push(dispose)
  return {
    observer,
    unsubscribe: dispose,
    get latest() {
      return latest
    },
  }
}

function derive(latest: SystemSettingsObserverResult) {
  const coordinator = getSystemSettingsCoordinator(queryClient)
  return deriveSystemTimeZoneState({
    query: latest,
    sync: coordinator.getSnapshot().query,
    sessionEpoch: useAuthStore.getState().sessionEpoch,
    manualRetrying: false,
  })
}

async function loginSuccess(current: FetchHarness, password = 's3cret-pass') {
  const pending = useAuthStore.getState().login(password, false)
  const request = current.nextRequest('/api/auth/login', 'POST')
  request.respond(200, { ok: true })
  await pending
  await flush()
}

async function setupSuccess(current: FetchHarness) {
  const pending = useAuthStore.getState().setup('setup-token', 's3cret-pass', false)
  const request = current.nextRequest('/api/auth/setup', 'POST')
  request.respond(200, { ok: true })
  await pending
  await flush()
}

async function logoutSuccess(current: FetchHarness) {
  const pending = useAuthStore.getState().logout()
  const request = current.nextRequest('/api/auth/logout', 'POST')
  request.respond(200, { ok: true })
  await pending
  await flush()
  // 登出自身会清理提示；清空记录，后续断言只检查旧会话迟到响应是否又触发过清理。
  mocks.dismissToasts.mockClear()
}

beforeEach(() => {
  sessionBase += 100
  observers = []
  harness = undefined
  unauthorizedCalls = 0
  mocks.dismissToasts.mockClear()
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: false,
    sessionEpoch: sessionBase,
  })
  queryClient.clear()
  getSystemSettingsCoordinator(queryClient)
  setUnauthorizedHandler(() => {
    unauthorizedCalls += 1
    useAuthStore.getState().expire()
  })
})

afterEach(async () => {
  for (const dispose of observers) dispose()
  observers = []
  harness?.rejectAll(new Error('test cleanup'))
  await flush()
  queryClient.clear()
  setUnauthorizedHandler(() => {})
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('system settings session-bound 401 and cancellation wiring', () => {
  it('ignores a late 401 from an old-session PUT while a new-session GET is in flight', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)
    const oldEpoch = useAuthStore.getState().sessionEpoch

    const oldSave = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
    const oldPut = current.nextRequest('/api/system-settings', 'PUT')
    expect(oldEpoch).toBeGreaterThan(sessionBase)
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save.activeEpoch).toBe(oldEpoch)

    await logoutSuccess(current)
    await loginSuccess(current)
    const newEpoch = useAuthStore.getState().sessionEpoch
    expect(newEpoch).toBeGreaterThan(oldEpoch + 1)

    const observed = observeSystemSettings()
    await flush()
    const initialGet = current.nextRequest('/api/system-settings', 'GET')
    initialGet.respond(200, PARIS)
    await flush()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(derive(observed.latest)).toMatchObject({ status: 'ready', timeZone: PARIS.timeZone })

    const refresh = observed.observer.refetch({ cancelRefetch: false })
    await flush()
    const pendingRefresh = current.requests.filter(
      (request) =>
        request.url === '/api/system-settings' &&
        request.method === 'GET' &&
        request !== initialGet,
    )[0]
    if (!pendingRefresh) throw new Error('Expected a pending refresh GET request')
    expect(pendingRefresh.aborted).toBe(false)

    oldPut.respond(401, { error: 'unauthorized' })
    await flush()

    await expect(oldSave).resolves.toBe(false)
    expect(unauthorizedCalls).toBe(0)
    expect(mocks.dismissToasts).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: newEpoch,
    })
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(pendingRefresh.aborted).toBe(false)
    expect(oldPut.aborted).toBe(true)
    expect(derive(observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: PARIS.timeZone,
      stale: false,
      showError: false,
    })

    pendingRefresh.respond(200, PARIS)
    await refresh
    await flush()
  })

  it('ignores a late 401 from an old-session PUT while the new session holds the save lock', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)
    const oldEpoch = useAuthStore.getState().sessionEpoch

    const oldSave = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
    const oldPut = current.nextRequest('/api/system-settings', 'PUT')

    await logoutSuccess(current)
    await loginSuccess(current)
    const newEpoch = useAuthStore.getState().sessionEpoch

    const observed = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, PARIS)
    await flush()

    const newSave = saveSystemTimeZone(queryClient, 'UTC')
    const newPut = current.requests.filter(
      (request) =>
        request.url === '/api/system-settings' && request.method === 'PUT' && request !== oldPut,
    )[0]
    if (!newPut) throw new Error('Expected the new-session PUT request')
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save.activeEpoch).toBe(newEpoch)
    expect(newEpoch).toBeGreaterThan(oldEpoch + 1)

    oldPut.respond(401, { error: 'unauthorized' })
    await flush()

    await expect(oldSave).resolves.toBe(false)
    expect(unauthorizedCalls).toBe(0)
    expect(mocks.dismissToasts).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: newEpoch,
    })
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(newPut.aborted).toBe(false)
    expect(oldPut.aborted).toBe(true)
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save.activeEpoch).toBe(newEpoch)

    newPut.respond(200, UTC)
    await expect(newSave).resolves.toBe(true)
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(UTC)
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save.activeEpoch).toBeNull()
    expect(derive(observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: UTC.timeZone,
      stale: false,
    })
  })

  it('ignores a late 401 from an old-session GET and aborts that old GET on session switch', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)

    const oldObserved = observeSystemSettings()
    await flush()
    const oldGet = current.nextRequest('/api/system-settings', 'GET')

    await logoutSuccess(current)
    oldObserved.unsubscribe()
    expect(oldGet.aborted).toBe(true)

    await loginSuccess(current)
    const newEpoch = useAuthStore.getState().sessionEpoch
    const newObserved = observeSystemSettings()
    await flush()
    const firstNewGet = current.requests.filter(
      (request) =>
        request.url === '/api/system-settings' && request.method === 'GET' && request !== oldGet,
    )[0]
    if (!firstNewGet) throw new Error('Expected the new-session GET request')
    firstNewGet.respond(200, PARIS)
    await flush()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)

    const refresh = newObserved.observer.refetch({ cancelRefetch: false })
    await flush()
    const refreshGet = current.requests.filter(
      (request) =>
        request.url === '/api/system-settings' &&
        request.method === 'GET' &&
        request !== oldGet &&
        request !== firstNewGet,
    )[0]
    if (!refreshGet) throw new Error('Expected the new-session refresh GET request')

    oldGet.respond(401, { error: 'unauthorized' })
    await flush()

    expect(unauthorizedCalls).toBe(0)
    expect(mocks.dismissToasts).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: newEpoch,
    })
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(refreshGet.aborted).toBe(false)
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'ready',
      timeZone: PARIS.timeZone,
      stale: false,
    })

    refreshGet.respond(200, PARIS)
    await refresh
    await flush()
  })

  it('drops a late success from an old-session PUT without touching the new cache or invalidation', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)
    const oldSave = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
    const oldPut = current.nextRequest('/api/system-settings', 'PUT')

    await logoutSuccess(current)
    expect(oldPut.aborted).toBe(true)
    await expect(oldSave).resolves.toBe(false)

    await loginSuccess(current)
    const newEpoch = useAuthStore.getState().sessionEpoch
    const observed = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, PARIS)
    await flush()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    oldPut.respond(200, TOKYO)
    await flush()

    await expect(oldSave).resolves.toBe(false)
    expect(invalidateSpy).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: newEpoch,
    })
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(derive(observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: PARIS.timeZone,
      stale: false,
    })
  })

  it('drops a late error from an old-session PUT without touching the new cache or state', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)
    const oldSave = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
    const oldPut = current.nextRequest('/api/system-settings', 'PUT')

    await logoutSuccess(current)
    expect(oldPut.aborted).toBe(true)
    await expect(oldSave).resolves.toBe(false)

    await loginSuccess(current)
    const newEpoch = useAuthStore.getState().sessionEpoch
    const observed = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, PARIS)
    await flush()

    oldPut.reject(new TypeError('offline after abort'))
    await flush()

    await expect(oldSave).resolves.toBe(false)
    expect(unauthorizedCalls).toBe(0)
    expect(mocks.dismissToasts).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: newEpoch,
    })
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(PARIS)
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save).toMatchObject({
      activeEpoch: null,
      lastErrorEpoch: null,
      lastErrorKind: null,
    })
    expect(derive(observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: PARIS.timeZone,
      stale: false,
    })
  })

  it('cancels an old-session hanging PUT on session switch and clears its timeout', async () => {
    vi.useFakeTimers()
    try {
      const current = setupHarness({ ignoreAbort: true })
      const firstLogin = useAuthStore.getState().login('s3cret-pass', false)
      current.nextRequest('/api/auth/login', 'POST').respond(200, { ok: true })
      await firstLogin

      const oldSave = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
      const oldPut = current.nextRequest('/api/system-settings', 'PUT')
      expect(vi.getTimerCount()).toBe(1)

      const logout = useAuthStore.getState().logout()
      current.nextRequest('/api/auth/logout', 'POST').respond(200, { ok: true })
      await logout
      await expect(oldSave).resolves.toBe(false)
      expect(oldPut.aborted).toBe(true)
      // 会话切换已清理旧保存的超时定时器，不会在新会话中迟发 timeout 错误。
      expect(vi.getTimerCount()).toBe(0)

      const secondLogin = useAuthStore.getState().login('s3cret-pass', false)
      current.nextRequest('/api/auth/login', 'POST').respond(200, { ok: true })
      await secondLogin
      const newEpoch = useAuthStore.getState().sessionEpoch
      await vi.advanceTimersByTimeAsync(SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS)

      expect(unauthorizedCalls).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(useAuthStore.getState()).toMatchObject({
        isAuthenticated: true,
        sessionEpoch: newEpoch,
      })
      expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save).toMatchObject({
        activeEpoch: null,
        lastErrorEpoch: null,
        lastErrorKind: null,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('still expires once and clears caches when the current-session GET returns 401', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const epoch = useAuthStore.getState().sessionEpoch
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])
    const observed = observeSystemSettings()
    await flush()
    const getRequest = current.nextRequest('/api/system-settings', 'GET')

    getRequest.respond(401, { error: 'unauthorized' })
    await flush()

    expect(unauthorizedCalls).toBe(1)
    expect(mocks.dismissToasts).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: false,
      sessionEpoch: epoch + 1,
    })
    expect(queryClient.getQueryData(['domains'])).toBeUndefined()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    observed.unsubscribe()
  })

  it('still expires once and clears caches when the current-session PUT returns 401', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const epoch = useAuthStore.getState().sessionEpoch
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])
    const saving = saveSystemTimeZone(queryClient, 'Asia/Tokyo')
    const putRequest = current.nextRequest('/api/system-settings', 'PUT')

    putRequest.respond(401, { error: 'unauthorized' })
    await expect(saving).resolves.toBe(false)
    await flush()

    expect(unauthorizedCalls).toBe(1)
    expect(mocks.dismissToasts).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: false,
      sessionEpoch: epoch + 1,
    })
    expect(queryClient.getQueryData(['domains'])).toBeUndefined()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().save.activeEpoch).toBeNull()
  })
})

describe('system settings isolation on session switch without logout', () => {
  it('removes the old system-settings query on login success while keeping unrelated caches', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const firstEpoch = useAuthStore.getState().sessionEpoch
    const oldObserved = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, SHANGHAI)
    await flush()
    expect(derive(oldObserved.latest)).toMatchObject({
      status: 'ready',
      timeZone: SHANGHAI.timeZone,
    })
    oldObserved.unsubscribe()
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])

    await loginSuccess(current, 'second-password')
    const secondEpoch = useAuthStore.getState().sessionEpoch
    expect(secondEpoch).toBeGreaterThan(firstEpoch)

    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(queryClient.getQueryData(['domains'])).toEqual([{ name: 'private.example' }])
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().query).toEqual({
      epoch: secondEpoch,
      fatalErrorKind: null,
      lastErrorKind: null,
      dataEpoch: null,
    })

    const newObserved = observeSystemSettings()
    await flush()
    const newGet = current.nextRequest('/api/system-settings', 'GET')
    expect(newObserved.latest.data).toBeUndefined()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      showError: false,
    })

    newGet.reject(new TypeError('Failed to fetch'))
    await flush()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'network',
      stale: false,
      refreshErrorKind: null,
      showError: true,
    })
    newObserved.unsubscribe()
  })

  it('aborts an old-session in-flight GET on login success and ignores its late response', async () => {
    const current = setupHarness({ ignoreAbort: true })
    await loginSuccess(current)
    const oldObserved = observeSystemSettings()
    await flush()
    const oldGet = current.nextRequest('/api/system-settings', 'GET')
    oldObserved.unsubscribe()

    await loginSuccess(current, 'second-password')
    const secondEpoch = useAuthStore.getState().sessionEpoch
    expect(oldGet.aborted).toBe(true)
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().query).toEqual({
      epoch: secondEpoch,
      fatalErrorKind: null,
      lastErrorKind: null,
      dataEpoch: null,
    })

    const newObserved = observeSystemSettings()
    await flush()
    const newGet = current.requests.find(
      (request) =>
        request.url === '/api/system-settings' && request.method === 'GET' && request !== oldGet,
    )
    if (!newGet) throw new Error('Expected the new-session GET request')

    // 旧请求在 abort 之后仍迟到返回成功，也不能填充或覆盖新会话缓存。
    oldGet.respond(200, SHANGHAI)
    await flush()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'loading',
      timeZone: null,
      stale: false,
    })

    newGet.respond(200, PARIS)
    await flush()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'ready',
      timeZone: PARIS.timeZone,
      stale: false,
    })
    newObserved.unsubscribe()
  })

  it('isolates a cached old-session fatal failure from the new session on login', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const oldObserved = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, SHANGHAI)
    await flush()

    const corruptedRefresh = oldObserved.observer.refetch({ cancelRefetch: false })
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(500, {
      error: 'system_timezone_corrupted',
    })
    await expect(corruptedRefresh).resolves.toBeDefined()
    await flush()
    expect(oldObserved.latest.data).toEqual(SHANGHAI)
    expect(derive(oldObserved.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
    })
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().query.fatalErrorKind).toBe(
      'corrupted',
    )
    oldObserved.unsubscribe()
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])

    await loginSuccess(current, 'second-password')
    const secondEpoch = useAuthStore.getState().sessionEpoch
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(queryClient.getQueryData(['domains'])).toEqual([{ name: 'private.example' }])
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().query).toEqual({
      epoch: secondEpoch,
      fatalErrorKind: null,
      lastErrorKind: null,
      dataEpoch: null,
    })

    const newObserved = observeSystemSettings()
    await flush()
    const newGet = current.nextRequest('/api/system-settings', 'GET')
    expect(newObserved.latest.data).toBeUndefined()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      showError: false,
    })

    newGet.respond(503, { error: 'service_down' })
    await flush()
    expect(derive(newObserved.latest)).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      stale: false,
      refreshErrorKind: null,
      showError: true,
    })
    newObserved.unsubscribe()
  })

  it('isolates the old system-settings query on setup success without clearing unrelated caches', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const firstEpoch = useAuthStore.getState().sessionEpoch
    const oldObserved = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, SHANGHAI)
    await flush()
    oldObserved.unsubscribe()
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])

    await setupSuccess(current)
    const secondEpoch = useAuthStore.getState().sessionEpoch
    expect(secondEpoch).toBeGreaterThan(firstEpoch)

    expect(queryClient.getQueryData(systemSettingsQueryKey)).toBeUndefined()
    expect(queryClient.getQueryData(['domains'])).toEqual([{ name: 'private.example' }])
    expect(getSystemSettingsCoordinator(queryClient).getSnapshot().query).toEqual({
      epoch: secondEpoch,
      fatalErrorKind: null,
      lastErrorKind: null,
      dataEpoch: null,
    })
  })

  it('keeps the current session settings when login fails', async () => {
    const current = setupHarness()
    await loginSuccess(current)
    const epoch = useAuthStore.getState().sessionEpoch
    const observed = observeSystemSettings()
    await flush()
    current.nextRequest('/api/system-settings', 'GET').respond(200, SHANGHAI)
    await flush()
    queryClient.setQueryData(['domains'], [{ name: 'private.example' }])

    const attempt = useAuthStore.getState().login('wrong-password', false)
    current.nextRequest('/api/auth/login', 'POST').respond(401, { error: 'invalid_credentials' })
    await expect(attempt).rejects.toThrow('invalid_credentials')
    await flush()

    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      sessionEpoch: epoch,
    })
    expect(unauthorizedCalls).toBe(0)
    expect(mocks.dismissToasts).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(systemSettingsQueryKey)).toEqual(SHANGHAI)
    expect(queryClient.getQueryData(['domains'])).toEqual([{ name: 'private.example' }])
    expect(derive(observed.latest)).toMatchObject({
      status: 'ready',
      timeZone: SHANGHAI.timeZone,
      stale: false,
    })
    observed.unsubscribe()
  })
})
