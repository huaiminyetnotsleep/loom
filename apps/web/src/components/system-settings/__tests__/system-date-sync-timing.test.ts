import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { localDateAt, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSystemDateSync,
  SYSTEM_DATE_RECHECK_DELAY_MS,
  type SystemDateSyncActions,
} from '../system-date-sync'

const ZONE: EffectiveTimeZone = { kind: 'fixed-offset', offsetMinutes: 480 }
const ZONE_KEY = 'fixed:480'
const CLIENT_AHEAD_MS = 1_000
const CLIENT_START = Date.UTC(2026, 11, 25, 15, 59, 59, 500) // 上海 2026-12-25 23:59:59.5

const localDateAtNow = () => localDateAt(Date.now(), ZONE)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type Mode = 'domains' | 'logs-today' | 'logs-rolling'
type LogsRange = 'today' | '7d'

interface ListData {
  today: string
}

interface RequestInfo {
  index: number
  serverToday: string
  key: readonly unknown[]
  filter: string
  range: string | null
}

async function settle() {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)
  }
}

function createHarness(options: { mode?: Mode; serverBehindMs?: number } = {}) {
  const mode = options.mode ?? 'domains'
  const serverBehindMs = options.serverBehindMs ?? CLIENT_AHEAD_MS
  const serverToday = () => localDateAt(Date.now() - serverBehindMs, ZONE)
  const requests: RequestInfo[] = []
  let filter = 'a'
  let range: LogsRange = mode === 'logs-today' ? 'today' : '7d'
  let responder: (info: RequestInfo) => Promise<ListData> = async (info) => ({
    today: info.serverToday,
  })

  const queryKeyFor = (localDate: string, filterValue = filter, rangeValue = range) =>
    mode === 'domains'
      ? (['domains', { page: 1, filter: filterValue }, localDate] as const)
      : ([
          'operation-logs',
          'list',
          { range: rangeValue, filter: filterValue },
          { localDate, timeZoneKey: ZONE_KEY },
        ] as const)

  const queryFn = (context: { queryKey: readonly unknown[] }): Promise<ListData> => {
    const info: RequestInfo = {
      index: requests.length + 1,
      serverToday: serverToday(),
      key: context.queryKey,
      filter,
      range: mode === 'domains' ? null : range,
    }
    requests.push(info)
    return responder(info)
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  let localDate = localDateAtNow()
  const observer = new QueryObserver<ListData>(client, {
    queryKey: queryKeyFor(localDate),
    queryFn,
    retry: false,
    staleTime: 0,
    gcTime: Infinity,
  })

  let systemRetryCalls = 0
  let freshRefetchCalls = 0
  const controller = createSystemDateSync({ refetchOnTimeZoneChange: mode === 'domains' })
  const actions: SystemDateSyncActions = {
    retrySystemDate: () => {
      systemRetryCalls += 1
    },
    refetchList: () => {
      void observer.refetch({ cancelRefetch: false })
    },
    refetchListFresh: () => {
      freshRefetchCalls += 1
      void observer.refetch({ cancelRefetch: true })
    },
  }

  const syncNow = () => {
    const result = observer.getCurrentResult()
    const snapshot =
      mode === 'domains'
        ? (result.data?.today ?? null)
        : range === 'today'
          ? (result.data?.today ?? null)
          : null
    controller.sync(
      {
        systemBlocked: false,
        localDate: localDateAtNow(),
        snapshot,
        snapshotTimeZoneKey: mode === 'domains' ? undefined : snapshot === null ? null : ZONE_KEY,
        timeZoneKey: ZONE_KEY,
        systemStale: false,
      },
      actions,
    )
  }
  let syncScheduled = false
  const scheduleSync = () => {
    if (syncScheduled) return
    syncScheduled = true
    queueMicrotask(() => {
      syncScheduled = false
      syncNow()
    })
  }
  const unsubscribe = observer.subscribe(() => {
    scheduleSync()
  })

  const applyOptions = () => {
    observer.setOptions({
      queryKey: queryKeyFor(localDate),
      queryFn,
      retry: false,
      staleTime: 0,
      gcTime: Infinity,
    })
  }

  return {
    client,
    observer,
    controller,
    requests,
    keyFor: queryKeyFor,
    get localDate() {
      return localDate
    },
    get systemRetryCalls() {
      return systemRetryCalls
    },
    get freshRefetchCalls() {
      return freshRefetchCalls
    },
    setResponder(next: (info: RequestInfo) => Promise<ListData>) {
      responder = next
    },
    syncNow,
    seedFilter(filterValue: string, data: ListData) {
      client.setQueryData(queryKeyFor(localDate, filterValue), data)
    },
    async applyClientClock() {
      const nextLocalDate = localDateAtNow()
      if (nextLocalDate === localDate) return
      localDate = nextLocalDate
      applyOptions()
      await settle()
    },
    async setFilter(next: string) {
      filter = next
      applyOptions()
      await settle()
    },
    async setRange(next: LogsRange) {
      range = next
      applyOptions()
      await settle()
    },
    async settle() {
      await settle()
      await settle()
    },
    dispose() {
      unsubscribe()
      controller.dispose()
      client.clear()
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(CLIENT_START)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('system date sync timing with real QueryClient and independent clocks', () => {
  it('pulls the new server day after client midnight even when the first retries still return yesterday', async () => {
    const harness = createHarness()
    await harness.settle()
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')
    expect(harness.requests).toHaveLength(1)
    expect(harness.systemRetryCalls).toBe(0)

    // 客户端时钟快 1 秒：客户端过零点触发新日期查询时，服务端仍是昨天。
    await vi.advanceTimersByTimeAsync(500)
    expect(localDateAtNow()).toBe('2026-12-26')
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.requests.map((request) => request.serverToday)).toEqual([
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
    ])
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.freshRefetchCalls).toBe(0)

    // 不聚焦、不点击：时间过去后自动复查并拿到服务端的新日期。
    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS - 1)
    await harness.settle()
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')
    expect(harness.freshRefetchCalls).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    await harness.settle()
    expect(harness.requests).toHaveLength(4)
    expect(harness.requests.at(-1)?.serverToday).toBe('2026-12-26')
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')
    expect(harness.systemRetryCalls).toBe(2)
    expect(harness.freshRefetchCalls).toBe(1)

    // 对齐后重置预算，长时间没有更多主动请求。
    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 5)
    await harness.settle()
    expect(harness.requests).toHaveLength(4)
    expect(harness.systemRetryCalls).toBe(2)
    expect(harness.freshRefetchCalls).toBe(1)
    harness.dispose()
  })

  it('applies the same delayed recovery to the operation-log today range', async () => {
    const harness = createHarness({ mode: 'logs-today' })
    await harness.settle()
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.requests).toHaveLength(3)
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')
    expect(harness.systemRetryCalls).toBe(1)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS)
    await harness.settle()
    expect(harness.requests.at(-1)?.serverToday).toBe('2026-12-26')
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')
    expect(harness.systemRetryCalls).toBe(2)
    expect(harness.freshRefetchCalls).toBe(1)
    harness.dispose()
  })

  it('does not date-calibrate rolling operation-log queries', async () => {
    const harness = createHarness({ mode: 'logs-rolling' })
    await harness.settle()
    expect(harness.requests).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.requests).toHaveLength(2)
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    await harness.settle()
    expect(harness.requests).toHaveLength(2)
    expect(harness.systemRetryCalls).toBe(0)
    expect(harness.freshRefetchCalls).toBe(0)
    harness.dispose()
  })

  it('cancels the pending recheck when switching from today to a rolling log range', async () => {
    const harness = createHarness({ mode: 'logs-today' })
    await harness.settle()

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(1)
    const beforeSwitch = harness.requests.length

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    await harness.setRange('7d')
    expect(harness.requests.length).toBe(beforeSwitch + 1)
    expect(harness.requests.at(-1)?.range).toBe('7d')

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    await harness.settle()
    expect(harness.requests.length).toBe(beforeSwitch + 1)
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.freshRefetchCalls).toBe(0)
    harness.dispose()
  })

  it('uses the fresh refetch when the immediate retry is still in flight so the delayed chance is not swallowed', async () => {
    const deferredImmediate = deferred<ListData>()
    const harness = createHarness()
    harness.setResponder((info) => {
      if (info.index === 3) return deferredImmediate.promise
      return Promise.resolve({ today: info.serverToday })
    })
    await harness.settle()

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    // 立即重试（第 3 次请求）仍挂起且响应尚未返回。
    expect(harness.requests).toHaveLength(3)
    expect(harness.observer.getCurrentResult().isFetching).toBe(true)
    expect(harness.freshRefetchCalls).toBe(0)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS)
    await harness.settle()
    // 删除在途旧请求后真正发出新请求，拿到服务端新日期。
    expect(harness.requests).toHaveLength(4)
    expect(harness.freshRefetchCalls).toBe(1)
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')

    // 迟到的旧响应落在旧状态上，不能覆盖已对齐的新日期。
    deferredImmediate.resolve({ today: '2026-12-25' })
    await harness.settle()
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')
    expect(harness.requests).toHaveLength(4)
    harness.dispose()
  })

  it('stops after the bounded attempts when the server date remains behind', async () => {
    const harness = createHarness({ serverBehindMs: 60_000 })
    await harness.settle()

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.requests).toHaveLength(3)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS)
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(2)
    expect(harness.freshRefetchCalls).toBe(1)
    expect(harness.requests).toHaveLength(4)
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')

    // 服务端最终过零点也不会再有自动请求：本客户端日本来只允许两次校准。
    await vi.advanceTimersByTimeAsync(60_000)
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(2)
    expect(harness.freshRefetchCalls).toBe(1)
    expect(harness.requests).toHaveLength(4)
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-25')
    harness.dispose()
  })

  it('does not schedule delayed recovery when the server snapshot is ahead of the client date', async () => {
    const harness = createHarness({ serverBehindMs: -1_000 })
    await harness.settle()
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.requests).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 4)
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.freshRefetchCalls).toBe(0)
    expect(harness.requests).toHaveLength(2)
    harness.dispose()
  })

  it('retargets the pending recheck to the current query after a same-snapshot filter change', async () => {
    const harness = createHarness()
    await harness.settle()

    await vi.advanceTimersByTimeAsync(500)
    await harness.applyClientClock()
    await harness.settle()
    expect(harness.systemRetryCalls).toBe(1)
    expect(harness.freshRefetchCalls).toBe(0)
    // 另一筛选在该客户端日期下已有旧快照缓存，切换时（服务端仍是昨天）快照不变。
    harness.seedFilter('b', { today: '2026-12-25' })

    const beforeSwitchMs = SYSTEM_DATE_RECHECK_DELAY_MS / 4
    await vi.advanceTimersByTimeAsync(beforeSwitchMs)
    await harness.setFilter('b')
    // 切筛选后新查询有缓存旧快照，旧定时器保留并改指向当前查询，不重置截止时间。
    expect(harness.requests.at(-1)?.filter).toBe('b')
    expect(harness.requests.at(-1)?.serverToday).toBe('2026-12-25')

    const remainingMs = SYSTEM_DATE_RECHECK_DELAY_MS - beforeSwitchMs
    await vi.advanceTimersByTimeAsync(remainingMs - 1)
    await harness.settle()
    expect(harness.freshRefetchCalls).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    await harness.settle()
    expect(harness.freshRefetchCalls).toBe(1)
    expect(harness.requests.at(-1)?.filter).toBe('b')
    expect(harness.requests.at(-1)?.serverToday).toBe('2026-12-26')
    expect(harness.observer.getCurrentResult().data?.today).toBe('2026-12-26')
    expect(harness.systemRetryCalls).toBe(2)
    harness.dispose()
  })
})
