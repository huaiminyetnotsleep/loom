import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQueryRetryStore } from '../use-query-retry'
import type { QueryRetryRefetch } from '../use-query-retry'

/** 可控 promise：手动决定 resolve/reject 的时机，模拟在途请求与迟到快照。 */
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

interface Snapshot {
  rows: string[]
}

interface DeferredFetch {
  deferred: ReturnType<typeof deferred<Snapshot>>
  signal?: AbortSignal
}

/** 按顺序排队的查询响应：每次请求取下一个受控 promise，并记录取消信号。 */
function createQueuedFetch() {
  const queue: DeferredFetch[] = []
  let callCount = 0
  const queryFn = vi.fn(({ signal }: { signal: AbortSignal }) => {
    const entry = queue[callCount]
    callCount += 1
    if (!entry) throw new Error(`unexpected fetch #${callCount}`)
    entry.signal = signal
    return entry.deferred.promise
  })
  const enqueue = () => {
    const entry: DeferredFetch = { deferred: deferred<Snapshot>() }
    queue.push(entry)
    return entry
  }
  return { queryFn, enqueue, queue }
}

function observeSites(
  client: QueryClient,
  queryKey: readonly unknown[],
  queryFn: (context: { signal: AbortSignal }) => Promise<Snapshot>,
) {
  const observer = new QueryObserver<Snapshot>(client, {
    queryKey,
    queryFn,
    retry: false,
    staleTime: 30_000,
  })
  const unsubscribe = observer.subscribe(() => {})
  return { observer, unsubscribe }
}

function recordRefetch(observer: QueryObserver<Snapshot>) {
  const calls: ({ cancelRefetch?: boolean } | undefined)[] = []
  const refetch: QueryRetryRefetch = vi.fn((options) => {
    calls.push(options)
    return observer.refetch(options)
  })
  return { refetch, calls }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createQueryRetryStore with QueryObserver', () => {
  it('retries a no-cache initial failure once, keeps retrying across the isError dip, and allows retry after failure', async () => {
    const client = createClient()
    const fetch = createQueuedFetch()
    const first = fetch.enqueue()
    const second = fetch.enqueue()
    const third = fetch.enqueue()
    const { observer, unsubscribe } = observeSites(client, ['no-cache'], fetch.queryFn)

    first.deferred.reject(new Error('initial failed'))
    await flush()
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(fetch.queryFn).toHaveBeenCalledTimes(1)

    const store = createQueryRetryStore()
    const notifications: boolean[] = []
    store.subscribe(() => notifications.push(store.isRetrying('accounts')))
    const { refetch, calls } = recordRefetch(observer)

    // 同一轮尚未重新渲染的间隙连续触发：只发出一次重试请求。
    store.retry('accounts', refetch)
    store.retry('accounts', refetch)
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([{ cancelRefetch: false }])
    expect(store.isRetrying('accounts')).toBe(true)
    expect(store.isRetrying('sites')).toBe(false)
    expect(fetch.queryFn).toHaveBeenCalledTimes(2)
    expect(second.signal?.aborted).toBe(false)

    // 无缓存初次失败重试后 isError 会立刻变 false（转入 pending），重试仍应保持进行中。
    await flush()
    expect(observer.getCurrentResult().isError).toBe(false)
    expect(observer.getCurrentResult().isPending).toBe(true)
    expect(store.isRetrying('accounts')).toBe(true)

    // 重试失败后允许再次重试，并且不会中止或重发前一次请求。
    second.deferred.reject(new Error('retry failed'))
    await flush()
    expect(store.isRetrying('accounts')).toBe(false)
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(second.signal?.aborted).toBe(false)
    expect(refetch).toHaveBeenCalledTimes(1)

    store.retry('accounts', refetch)
    expect(refetch).toHaveBeenCalledTimes(2)
    expect(calls).toEqual([{ cancelRefetch: false }, { cancelRefetch: false }])
    expect(fetch.queryFn).toHaveBeenCalledTimes(3)
    expect(third.signal?.aborted).toBe(false)

    third.deferred.resolve({ rows: ['loaded'] })
    await flush()
    expect(store.isRetrying('accounts')).toBe(false)
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    expect(observer.getCurrentResult().data).toEqual({ rows: ['loaded'] })
    expect(notifications).toEqual([true, false, true, false])
    unsubscribe()
  })

  it('keeps isError true while retrying a cached refresh failure and reuses the in-flight request across rapid calls', async () => {
    const client = createClient()
    const fetch = createQueuedFetch()
    const initial = fetch.enqueue()
    const refresh = fetch.enqueue()
    const retryFailure = fetch.enqueue()
    const retrySuccess = fetch.enqueue()
    const { observer, unsubscribe } = observeSites(client, ['cached'], fetch.queryFn)

    // 先建立缓存，再让一次刷新失败：data 保留、isError 为 true。
    initial.deferred.resolve({ rows: ['cached'] })
    await flush()
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    const refreshPromise = observer.refetch()
    refresh.deferred.reject(new Error('refresh failed'))
    await refreshPromise
    await flush()
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(observer.getCurrentResult().data).toEqual({ rows: ['cached'] })
    expect(fetch.queryFn).toHaveBeenCalledTimes(2)

    const store = createQueryRetryStore()
    const { refetch, calls } = recordRefetch(observer)

    store.retry('sites', refetch)
    store.retry('sites', refetch)
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([{ cancelRefetch: false }])
    expect(fetch.queryFn).toHaveBeenCalledTimes(3)
    expect(retryFailure.signal?.aborted).toBe(false)

    // 有缓存刷新失败重试期间 isError 保持 true；重新渲染后再次触发也会被同步拦截。
    await flush()
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(observer.getCurrentResult().data).toEqual({ rows: ['cached'] })
    expect(store.isRetrying('sites')).toBe(true)
    store.retry('sites', refetch)
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(fetch.queryFn).toHaveBeenCalledTimes(3)
    expect(retryFailure.signal?.aborted).toBe(false)

    retryFailure.deferred.reject(new Error('retry failed'))
    await flush()
    expect(store.isRetrying('sites')).toBe(false)
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(observer.getCurrentResult().data).toEqual({ rows: ['cached'] })
    expect(retryFailure.signal?.aborted).toBe(false)

    // 失败后可再次重试并成功替换缓存数据。
    store.retry('sites', refetch)
    expect(refetch).toHaveBeenCalledTimes(2)
    expect(fetch.queryFn).toHaveBeenCalledTimes(4)
    expect(retrySuccess.signal?.aborted).toBe(false)
    retrySuccess.deferred.resolve({ rows: ['fresh'] })
    await flush()
    expect(store.isRetrying('sites')).toBe(false)
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    expect(observer.getCurrentResult().isError).toBe(false)
    expect(observer.getCurrentResult().data).toEqual({ rows: ['fresh'] })
    unsubscribe()
  })

  it('retries each failed candidate once in a combined group without cancelling or resending the other when one finishes', async () => {
    const client = createClient()
    const sitesFetch = createQueuedFetch()
    const accountsFetch = createQueuedFetch()
    const sitesInitial = sitesFetch.enqueue()
    const sitesRefresh = sitesFetch.enqueue()
    const sitesRetry = sitesFetch.enqueue()
    const accountsInitial = accountsFetch.enqueue()
    const accountsRefresh = accountsFetch.enqueue()
    const accountsRetryFirst = accountsFetch.enqueue()
    const accountsRetrySecond = accountsFetch.enqueue()
    const unrelatedFetch = createQueuedFetch()
    const unrelated = unrelatedFetch.enqueue()

    const sites = observeSites(client, ['sites'], sitesFetch.queryFn)
    const accounts = observeSites(client, ['accounts'], accountsFetch.queryFn)
    const unrelatedObserver = observeSites(client, ['tags'], unrelatedFetch.queryFn)

    sitesInitial.deferred.resolve({ rows: ['site-cached'] })
    accountsInitial.deferred.resolve({ rows: ['account-cached'] })
    await flush()
    const sitesRefreshPromise = sites.observer.refetch()
    sitesRefresh.deferred.reject(new Error('sites refresh failed'))
    await sitesRefreshPromise
    const accountsRefreshPromise = accounts.observer.refetch()
    accountsRefresh.deferred.reject(new Error('accounts refresh failed'))
    await accountsRefreshPromise
    await flush()
    expect(sites.observer.getCurrentResult().isError).toBe(true)
    expect(accounts.observer.getCurrentResult().isError).toBe(true)

    const sitesStore = createQueryRetryStore()
    const accountsStore = createQueryRetryStore()
    const sitesRecorder = recordRefetch(sites.observer)
    const accountsRecorder = recordRefetch(accounts.observer)

    // 另一查询的正常后台刷新不参与这两个失败项的手动重试状态，也不阻塞本组重试。
    expect(unrelatedObserver.observer.getCurrentResult().isFetching).toBe(true)
    expect(sitesStore.isRetrying('sites')).toBe(false)

    const retryGroup = () => {
      if (sites.observer.getCurrentResult().isError) {
        sitesStore.retry('sites', sitesRecorder.refetch)
      }
      if (accounts.observer.getCurrentResult().isError) {
        accountsStore.retry('accounts', accountsRecorder.refetch)
      }
    }

    // 同一轮连续点击：各失败项只重试一次。
    retryGroup()
    retryGroup()
    expect(sitesRecorder.refetch).toHaveBeenCalledTimes(1)
    expect(accountsRecorder.refetch).toHaveBeenCalledTimes(1)
    expect(sitesRecorder.calls).toEqual([{ cancelRefetch: false }])
    expect(accountsRecorder.calls).toEqual([{ cancelRefetch: false }])
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(accountsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(sitesRetry.signal?.aborted).toBe(false)
    expect(accountsRetryFirst.signal?.aborted).toBe(false)
    expect(sitesStore.isRetrying('sites')).toBe(true)
    expect(accountsStore.isRetrying('accounts')).toBe(true)

    // 站点先成功结束：账号仍在重试；继续点击本组也不会取消或重发账号请求。
    sitesRetry.deferred.resolve({ rows: ['site-fresh'] })
    await flush()
    expect(sites.observer.getCurrentResult().isSuccess).toBe(true)
    expect(sitesStore.isRetrying('sites')).toBe(false)
    expect(accountsStore.isRetrying('accounts')).toBe(true)
    expect(accounts.observer.getCurrentResult().isError).toBe(true)
    retryGroup()
    expect(sitesRecorder.refetch).toHaveBeenCalledTimes(1)
    expect(accountsRecorder.refetch).toHaveBeenCalledTimes(1)
    expect(accountsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(accountsRetryFirst.signal?.aborted).toBe(false)

    // 账号随后失败：错误保留且可再次只重试失败的这一项。
    accountsRetryFirst.deferred.reject(new Error('accounts retry failed'))
    await flush()
    expect(accountsStore.isRetrying('accounts')).toBe(false)
    expect(accounts.observer.getCurrentResult().isError).toBe(true)
    expect(accountsRetryFirst.signal?.aborted).toBe(false)
    retryGroup()
    expect(sitesRecorder.refetch).toHaveBeenCalledTimes(1)
    expect(accountsRecorder.refetch).toHaveBeenCalledTimes(2)
    expect(accountsFetch.queryFn).toHaveBeenCalledTimes(4)
    expect(accountsRetrySecond.signal?.aborted).toBe(false)

    accountsRetrySecond.deferred.resolve({ rows: ['account-fresh'] })
    await flush()
    expect(accountsStore.isRetrying('accounts')).toBe(false)
    expect(accounts.observer.getCurrentResult().isSuccess).toBe(true)
    expect(accounts.observer.getCurrentResult().data).toEqual({ rows: ['account-fresh'] })

    unrelated.deferred.resolve({ rows: ['tags'] })
    await flush()
    sites.unsubscribe()
    accounts.unsubscribe()
    unrelatedObserver.unsubscribe()
  })
})

describe('createQueryRetryStore scopes', () => {
  it('tracks each scope independently and ignores stale completion after a newer scope retry starts', async () => {
    const store = createQueryRetryStore()
    const oldRetry = deferred<void>()
    const newRetry = deferred<void>()
    const oldRefetch = vi.fn(() => oldRetry.promise)
    const newRefetch = vi.fn(() => newRetry.promise)

    store.retry('site-1', oldRefetch)
    expect(store.isRetrying('site-1')).toBe(true)
    expect(store.isRetrying('site-2')).toBe(false)

    // 目标切换后新范围可以立即发起自己的重试。
    store.retry('site-2', newRefetch)
    expect(store.isRetrying('site-1')).toBe(false)
    expect(store.isRetrying('site-2')).toBe(true)

    // 旧范围重试结束不会清掉新范围的重试状态。
    oldRetry.resolve()
    await flush()
    expect(store.isRetrying('site-2')).toBe(true)
    expect(newRefetch).toHaveBeenCalledTimes(1)

    newRetry.resolve()
    await flush()
    expect(store.isRetrying('site-2')).toBe(false)
  })
})
