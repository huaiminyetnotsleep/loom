import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountsQueryKey } from '@/api'
import type { AccountRow } from '@/api'
import type { AllPagesResult } from '@/components/shared/all-pages'
import { makeAccount } from './account-fixture'
import {
  cancelStaleUnfilteredAccountsRequest,
  refreshAccountsAfterQuickCreate,
} from '../account-quick-create-refresh'
import {
  ACCOUNTS_ALL_STALE_TIME_MS,
  allAccountsQueryKey,
  getUnfilteredAccountsUpdateCount,
} from '../use-account-all'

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

function makeAccountsResult(rows: AccountRow[]): AllPagesResult<AccountRow> {
  return { rows, total: rows.length }
}

const oldSnapshot = makeAccountsResult([makeAccount({ id: 1, name: 'Old' })])
const freshSnapshot = makeAccountsResult([
  makeAccount({ id: 1, name: 'Old' }),
  makeAccount({ id: 21, name: 'Fresh', site_ids: [7] }),
])

function observeUnfiltered(
  client: QueryClient,
  queryFn: () => Promise<AllPagesResult<AccountRow>>,
) {
  const observer = new QueryObserver<AllPagesResult<AccountRow>>(client, {
    queryKey: allAccountsQueryKey,
    queryFn,
    staleTime: ACCOUNTS_ALL_STALE_TIME_MS,
  })
  const unsubscribe = observer.subscribe(() => {})
  return { observer, unsubscribe }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('quick-create account table refresh', () => {
  it('cancels an in-flight unfiltered request, starts a fresh read, and ignores the stale late response', async () => {
    const client = createClient()
    const oldFetch = deferred<AllPagesResult<AccountRow>>()
    const freshFetch = deferred<AllPagesResult<AccountRow>>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      return fetchCount === 1 ? oldFetch.promise : freshFetch.promise
    })
    const { observer, unsubscribe } = observeUnfiltered(client, queryFn)

    // 无缓存时 R1 已在途。
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(allAccountsQueryKey)).toBeUndefined()

    // 快捷创建成功：先精确取消旧请求并等它结束，记录基线，再启动创建后的刷新。
    await cancelStaleUnfilteredAccountsRequest(client)
    const baseline = getUnfilteredAccountsUpdateCount(client)
    expect(baseline).toBe(0)
    const refresh = refreshAccountsAfterQuickCreate(client)

    // 取消让失效刷新发出全新的 R2，而不是复用在途的 R1。
    expect(queryFn).toHaveBeenCalledTimes(2)

    // R1 的旧快照迟到：不能写入缓存，也不能被当成创建后的权威结果。
    oldFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(allAccountsQueryKey)).toBeUndefined()
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baseline)
    expect(observer.getCurrentResult().isFetching).toBe(true)

    freshFetch.resolve(freshSnapshot)
    await refresh
    expect(client.getQueryData(allAccountsQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baseline + 1)
    expect(observer.getCurrentResult().data).toEqual(freshSnapshot)
    expect(observer.getCurrentResult().isFetching).toBe(false)
    unsubscribe()
  })

  it('cancels only the exact unfiltered table query and leaves other account list queries alone', async () => {
    const client = createClient()
    const listKey = [...accountsQueryKey, 'list', { q: 'ops', page: 1 }] as const
    const listFetch = deferred<AllPagesResult<AccountRow>>()
    let listSignal: AbortSignal | undefined
    const listObserver = new QueryObserver<AllPagesResult<AccountRow>>(client, {
      queryKey: listKey,
      queryFn: ({ signal }) => {
        listSignal = signal
        return listFetch.promise
      },
      staleTime: ACCOUNTS_ALL_STALE_TIME_MS,
    })
    const unsubscribeList = listObserver.subscribe(() => {})

    const unfilteredFetch = deferred<AllPagesResult<AccountRow>>()
    const { unsubscribe: unsubscribeUnfiltered } = observeUnfiltered(
      client,
      () => unfilteredFetch.promise,
    )

    await cancelStaleUnfilteredAccountsRequest(client)

    expect(listSignal?.aborted).toBe(false)
    expect(client.getQueryState(listKey)?.fetchStatus).toBe('fetching')
    expect(client.getQueryState(allAccountsQueryKey)?.fetchStatus).not.toBe('fetching')

    listFetch.resolve(makeAccountsResult([makeAccount({ id: 2, name: 'Filtered' })]))
    await flush()
    expect(client.getQueryData(listKey)).toEqual(
      makeAccountsResult([makeAccount({ id: 2, name: 'Filtered' })]),
    )
    unsubscribeList()
    unsubscribeUnfiltered()
  })

  it('keeps the success-count baseline when the post-create refresh fails, then advances after retry succeeds', async () => {
    const client = createClient()
    const oldFetch = deferred<AllPagesResult<AccountRow>>()
    const failedFetch = deferred<AllPagesResult<AccountRow>>()
    const retryFetch = deferred<AllPagesResult<AccountRow>>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return oldFetch.promise
      if (fetchCount === 2) return failedFetch.promise
      return retryFetch.promise
    })
    const { observer, unsubscribe } = observeUnfiltered(client, queryFn)

    await cancelStaleUnfilteredAccountsRequest(client)
    const baseline = getUnfilteredAccountsUpdateCount(client)
    const refresh = refreshAccountsAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(2)

    failedFetch.reject(new Error('accounts refresh failed'))
    await refresh
    // 刷新失败：错误态保留，成功更新次数仍等于创建基线，本地候选不会被错误退役。
    expect(client.getQueryState(allAccountsQueryKey)?.status).toBe('error')
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baseline)
    expect(client.getQueryData(allAccountsQueryKey)).toBeUndefined()
    expect(observer.getCurrentResult().isError).toBe(true)

    // 重试（错误行的 refetch）成功后才算创建后的权威快照。
    const retry = observer.refetch()
    expect(queryFn).toHaveBeenCalledTimes(3)
    retryFetch.resolve(freshSnapshot)
    await retry
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baseline + 1)
    expect(client.getQueryData(allAccountsQueryKey)).toEqual(freshSnapshot)
    expect(observer.getCurrentResult().isError).toBe(false)
    unsubscribe()
  })

  it('cancels an earlier refresh before a later creation so the earlier snapshot cannot clear it', async () => {
    const client = createClient()
    const initialFetch = deferred<AllPagesResult<AccountRow>>()
    const firstRefreshFetch = deferred<AllPagesResult<AccountRow>>()
    const secondRefreshFetch = deferred<AllPagesResult<AccountRow>>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return initialFetch.promise
      if (fetchCount === 2) return firstRefreshFetch.promise
      return secondRefreshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    // 创建甲：取消初始 R1，基线 0，启动刷新 R甲。
    await cancelStaleUnfilteredAccountsRequest(client)
    const baselineFirst = getUnfilteredAccountsUpdateCount(client)
    const firstRefresh = refreshAccountsAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(2)

    // 甲刷新未返回时创建乙：取消 R甲，基线仍是 0，启动刷新 R乙。
    await cancelStaleUnfilteredAccountsRequest(client)
    const baselineSecond = getUnfilteredAccountsUpdateCount(client)
    expect(baselineSecond).toBe(baselineFirst)
    const secondRefresh = refreshAccountsAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(3)

    // 甲的刷新即使迟到返回只含旧数据的快照，也不能写入或推进计数而误清乙。
    firstRefreshFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(allAccountsQueryKey)).toBeUndefined()
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baselineSecond)

    // 乙的刷新成功后才把两条创建一起视为已同步。
    secondRefreshFetch.resolve(freshSnapshot)
    await Promise.all([firstRefresh, secondRefresh])
    expect(client.getQueryData(allAccountsQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredAccountsUpdateCount(client)).toBeGreaterThan(baselineFirst)
    expect(getUnfilteredAccountsUpdateCount(client)).toBeGreaterThan(baselineSecond)

    // 最初的 R1 更晚才返回也不能覆盖已落地的权威快照。
    initialFetch.resolve(oldSnapshot)
    await flush()
    expect(client.getQueryData(allAccountsQueryKey)).toEqual(freshSnapshot)
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baselineSecond + 1)
    unsubscribe()
  })

  it('baselines a later creation on an earlier successful refresh so a failed later refresh keeps it pending', async () => {
    const client = createClient()
    const initialFetch = deferred<AllPagesResult<AccountRow>>()
    const firstRefreshFetch = deferred<AllPagesResult<AccountRow>>()
    const secondRefreshFetch = deferred<AllPagesResult<AccountRow>>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      if (fetchCount === 1) return initialFetch.promise
      if (fetchCount === 2) return firstRefreshFetch.promise
      return secondRefreshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    // 创建甲并等它的刷新成功：计数从 0 推进到 1。
    await cancelStaleUnfilteredAccountsRequest(client)
    const baselineFirst = getUnfilteredAccountsUpdateCount(client)
    const firstRefresh = refreshAccountsAfterQuickCreate(client)
    firstRefreshFetch.resolve(makeAccountsResult([makeAccount({ id: 21, name: 'First' })]))
    await firstRefresh
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baselineFirst + 1)

    // 创建乙：基线取自甲刷新成功后的计数 1。
    await cancelStaleUnfilteredAccountsRequest(client)
    const baselineSecond = getUnfilteredAccountsUpdateCount(client)
    expect(baselineSecond).toBe(baselineFirst + 1)
    const secondRefresh = refreshAccountsAfterQuickCreate(client)
    expect(queryFn).toHaveBeenCalledTimes(3)

    secondRefreshFetch.reject(new Error('later refresh failed'))
    await secondRefresh
    // 甲（基线 0）已由甲的刷新覆盖；乙（基线 1）仍等于当前计数，保持本地候选不被清除。
    const count = getUnfilteredAccountsUpdateCount(client)
    expect(count).toBe(baselineSecond)
    expect(count > baselineFirst).toBe(true)
    expect(count > baselineSecond).toBe(false)
    expect(client.getQueryState(allAccountsQueryKey)?.status).toBe('error')
    unsubscribe()
  })

  it('works when creation and table responses share the same millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(5_000)
    const client = createClient()
    const oldFetch = deferred<AllPagesResult<AccountRow>>()
    const freshFetch = deferred<AllPagesResult<AccountRow>>()
    let fetchCount = 0
    const queryFn = vi.fn(() => {
      fetchCount += 1
      return fetchCount === 1 ? oldFetch.promise : freshFetch.promise
    })
    const { unsubscribe } = observeUnfiltered(client, queryFn)

    await cancelStaleUnfilteredAccountsRequest(client)
    const baseline = getUnfilteredAccountsUpdateCount(client)
    const refresh = refreshAccountsAfterQuickCreate(client)

    oldFetch.resolve(oldSnapshot)
    await flush()
    freshFetch.resolve(freshSnapshot)
    await refresh

    // 所有写入的 dataUpdatedAt 都是同一毫秒，仍以有序的成功更新次数区分创建前后。
    expect(client.getQueryState(allAccountsQueryKey)?.dataUpdatedAt).toBe(5_000)
    expect(getUnfilteredAccountsUpdateCount(client)).toBe(baseline + 1)
    expect(client.getQueryData(allAccountsQueryKey)).toEqual(freshSnapshot)
    unsubscribe()
  })
})
