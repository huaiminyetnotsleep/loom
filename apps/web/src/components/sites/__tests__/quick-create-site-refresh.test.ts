import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SiteListRow } from '@/api'
import type { AllSitesResult } from '../site-all-pages'
import {
  cancelStaleUnfilteredSitesRequest,
  refreshSitesAfterQuickCreate,
} from '../site-quick-create-refresh'
import {
  SITES_CARD_STALE_TIME_MS,
  cardSitesQueryKey,
  getUnfilteredCardSitesUpdateCount,
  unfilteredCardSitesQueryKey,
} from '../use-site-all'

/** 可控 promise：手动决定 resolve/reject 的时机，模拟在途请求与迟到的旧快照。 */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 等待一个宏任务边界，让查询回调与缓存通知走完。 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function makeSiteRow(id: number, name: string): SiteListRow {
  return {
    id,
    name,
    url: `https://${name.toLowerCase()}.example`,
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
    account_count: 0,
  }
}

function makeSitesResult(rows: SiteListRow[]): AllSitesResult {
  return { sites: rows, total: rows.length }
}

const oldSnapshot = makeSitesResult([makeSiteRow(1, 'Old')])
const freshSnapshot = makeSitesResult([makeSiteRow(1, 'Old'), makeSiteRow(21, 'Fresh')])

function observeUnfiltered(client: QueryClient, queryFn: () => Promise<AllSitesResult>) {
  const observer = new QueryObserver<AllSitesResult>(client, {
    queryKey: unfilteredCardSitesQueryKey,
    queryFn,
    staleTime: SITES_CARD_STALE_TIME_MS,
  })
  const unsubscribe = observer.subscribe(() => {})
  return { observer, unsubscribe }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('quick-create site table refresh', () => {
  it('cancels an in-flight unfiltered request, starts a fresh read, and ignores the stale late response', async () => {
    const client = createClient()
    const oldFetch = deferred<AllSitesResult>()
    const freshFetch = deferred<AllSitesResult>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      return fetchCount === 1 ? oldFetch.promise : freshFetch.promise
    })
    const { observer, unsubscribe } = observeUnfiltered(client, queryFn)

    // 无缓存时 R1 已在途。
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toBeUndefined()

    // 快捷创建成功：先精确取消旧请求并等它结束，记录基线，再启动创建后的刷新。
    await cancelStaleUnfilteredSitesRequest(client)
    const baseline = getUnfilteredCardSitesUpdateCount(client)
    expect(baseline).toBe(0)
    const refresh = refreshSitesAfterQuickCreate(client)

    // 取消让失效刷新发出全新的 R2，而不是复用在途的 R1。
    expect(queryFn).toHaveBeenCalledTimes(2)

    // R1 的旧快照迟到：不能写入缓存，也不能被当成创建后的权威结果。
    oldFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toBeUndefined()
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baseline)
    expect(observer.getCurrentResult().isFetching).toBe(true)

    freshFetch.resolve(freshSnapshot)
    await refresh
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baseline + 1)
    expect(observer.getCurrentResult().data).toEqual(freshSnapshot)
    expect(observer.getCurrentResult().isFetching).toBe(false)
    unsubscribe()
  })

  it('cancels only the exact unfiltered table query and leaves filtered card queries alone', async () => {
    const client = createClient()
    const filteredKey = cardSitesQueryKey({ q: 'nas' })
    const filteredFetch = deferred<AllSitesResult>()
    let filteredSignal: AbortSignal | undefined
    const filteredObserver = new QueryObserver<AllSitesResult>(client, {
      queryKey: filteredKey,
      queryFn: ({ signal }) => {
        filteredSignal = signal
        return filteredFetch.promise
      },
      staleTime: SITES_CARD_STALE_TIME_MS,
    })
    const unsubscribeFiltered = filteredObserver.subscribe(() => {})

    const unfilteredFetch = deferred<AllSitesResult>()
    const { unsubscribe: unsubscribeUnfiltered } = observeUnfiltered(
      client,
      () => unfilteredFetch.promise,
    )

    await cancelStaleUnfilteredSitesRequest(client)

    expect(filteredSignal?.aborted).toBe(false)
    expect(client.getQueryState(filteredKey)?.fetchStatus).toBe('fetching')
    expect(client.getQueryState(unfilteredCardSitesQueryKey)?.fetchStatus).not.toBe('fetching')

    filteredFetch.resolve(makeSitesResult([makeSiteRow(2, 'Filtered')]))
    await flush()
    expect(client.getQueryData(filteredKey)).toEqual(makeSitesResult([makeSiteRow(2, 'Filtered')]))
    unsubscribeFiltered()
    unsubscribeUnfiltered()
  })

  it('keeps the success-count baseline when the post-create refresh fails, then advances after retry succeeds', async () => {
    const client = createClient()
    const oldFetch = deferred<AllSitesResult>()
    const failedFetch = deferred<AllSitesResult>()
    const retryFetch = deferred<AllSitesResult>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return oldFetch.promise
      if (fetchCount === 2) return failedFetch.promise
      return retryFetch.promise
    })
    const { observer, unsubscribe } = observeUnfiltered(client, queryFn)

    await cancelStaleUnfilteredSitesRequest(client)
    const baseline = getUnfilteredCardSitesUpdateCount(client)
    const refresh = refreshSitesAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(2)

    failedFetch.reject(new Error('sites refresh failed'))
    await refresh
    // 刷新失败：错误态保留，成功更新次数仍等于创建基线，本地候选不会被错误退役。
    expect(client.getQueryState(unfilteredCardSitesQueryKey)?.status).toBe('error')
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baseline)
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toBeUndefined()
    expect(observer.getCurrentResult().isError).toBe(true)

    // 重试（错误行的 refetch）成功后才算创建后的权威快照。
    const retry = observer.refetch()
    expect(queryFn).toHaveBeenCalledTimes(3)
    retryFetch.resolve(freshSnapshot)
    await retry
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baseline + 1)
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toEqual(freshSnapshot)
    expect(observer.getCurrentResult().isError).toBe(false)
    unsubscribe()
  })

  it('cancels an earlier refresh before a later creation so the earlier snapshot cannot clear it', async () => {
    const client = createClient()
    const initialFetch = deferred<AllSitesResult>()
    const firstRefreshFetch = deferred<AllSitesResult>()
    const secondRefreshFetch = deferred<AllSitesResult>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return initialFetch.promise
      if (fetchCount === 2) return firstRefreshFetch.promise
      return secondRefreshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    // 创建甲：取消初始 R1，基线 0，启动刷新 R甲。
    await cancelStaleUnfilteredSitesRequest(client)
    const baselineFirst = getUnfilteredCardSitesUpdateCount(client)
    const firstRefresh = refreshSitesAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(2)

    // 甲刷新未返回时创建乙：取消 R甲，基线仍是 0，启动刷新 R乙。
    await cancelStaleUnfilteredSitesRequest(client)
    const baselineSecond = getUnfilteredCardSitesUpdateCount(client)
    expect(baselineSecond).toBe(baselineFirst)
    const secondRefresh = refreshSitesAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(3)

    // 甲的刷新即使迟到返回只含旧数据的快照，也不能写入或推进计数而误清乙。
    firstRefreshFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toBeUndefined()
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baselineSecond)

    // 乙的刷新成功后才把两条创建一起视为已同步。
    secondRefreshFetch.resolve(freshSnapshot)
    await Promise.all([firstRefresh, secondRefresh])
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredCardSitesUpdateCount(client)).toBeGreaterThan(baselineFirst)
    expect(getUnfilteredCardSitesUpdateCount(client)).toBeGreaterThan(baselineSecond)

    // 最初的 R1 更晚才返回也不能覆盖已落地的权威快照。
    initialFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baselineSecond + 1)
    unsubscribe()
  })

  it('baselines a later creation on an earlier successful refresh so a failed later refresh keeps it pending', async () => {
    const client = createClient()
    const initialFetch = deferred<AllSitesResult>()
    const firstRefreshFetch = deferred<AllSitesResult>()
    const secondRefreshFetch = deferred<AllSitesResult>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return initialFetch.promise
      if (fetchCount === 2) return firstRefreshFetch.promise
      return secondRefreshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    // 创建甲并等它的刷新成功：计数从 0 推进到 1。
    await cancelStaleUnfilteredSitesRequest(client)
    const baselineFirst = getUnfilteredCardSitesUpdateCount(client)
    const firstRefresh = refreshSitesAfterQuickCreate(client)
    firstRefreshFetch.resolve(makeSitesResult([makeSiteRow(21, 'First')]))
    await firstRefresh
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baselineFirst + 1)

    // 创建乙：基线取自甲刷新成功后的计数 1。
    await cancelStaleUnfilteredSitesRequest(client)
    const baselineSecond = getUnfilteredCardSitesUpdateCount(client)
    expect(baselineSecond).toBe(baselineFirst + 1)
    const secondRefresh = refreshSitesAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(3)

    secondRefreshFetch.reject(new Error('later refresh failed'))
    await secondRefresh
    // 甲（基线 0）已由甲的刷新覆盖；乙（基线 1）仍等于当前计数，保持本地候选不被清除。
    const count = getUnfilteredCardSitesUpdateCount(client)
    expect(count).toBe(baselineSecond)
    expect(count > baselineFirst).toBe(true)
    expect(count > baselineSecond).toBe(false)
    expect(client.getQueryState(unfilteredCardSitesQueryKey)?.status).toBe('error')
    unsubscribe()
  })

  it('works when creation and table responses share the same millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(5_000)
    const client = createClient()
    const oldFetch = deferred<AllSitesResult>()
    const freshFetch = deferred<AllSitesResult>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      return fetchCount === 1 ? oldFetch.promise : freshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    await cancelStaleUnfilteredSitesRequest(client)
    const baseline = getUnfilteredCardSitesUpdateCount(client)
    const refresh = refreshSitesAfterQuickCreate(client)

    oldFetch.resolve(oldSnapshot)
    await flush()
    freshFetch.resolve(freshSnapshot)
    await refresh

    // 所有写入的 dataUpdatedAt 都是同一毫秒，仍以有序的成功更新次数区分创建前后。
    expect(client.getQueryState(unfilteredCardSitesQueryKey)?.dataUpdatedAt).toBe(5_000)
    expect(getUnfilteredCardSitesUpdateCount(client)).toBe(baseline + 1)
    expect(client.getQueryData(unfilteredCardSitesQueryKey)).toEqual(freshSnapshot)
    unsubscribe()
  })
})
