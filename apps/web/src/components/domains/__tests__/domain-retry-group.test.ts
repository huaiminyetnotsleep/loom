import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createQueryRetryStore,
  type QueryRetryRefetch,
  type QueryRetryStore,
} from '@/components/shared/use-query-retry'
import {
  createDomainRetryGroup,
  type DomainRetryGroup,
  type DomainRetryTarget,
} from '../domain-retry-group'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

interface Snapshot {
  rows: string[]
}

interface DeferredFetch {
  deferred: ReturnType<typeof deferred<Snapshot>>
  signal?: AbortSignal
}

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
  return { queryFn, enqueue }
}

interface ObservedQuery {
  observer: QueryObserver<Snapshot>
  store: QueryRetryStore
  target: () => DomainRetryTarget
  cancelRefetchCalls: ({ cancelRefetch?: boolean } | undefined)[]
  unsubscribe: () => void
}

/** 按 useQueryRetry 的同一推导规则，从真实 QueryObserver 与重试存储构造目标。 */
function observe(
  client: QueryClient,
  queryKey: readonly unknown[],
  queryFn: (context: { signal: AbortSignal }) => Promise<Snapshot>,
  scope?: unknown,
): ObservedQuery {
  const observer = new QueryObserver<Snapshot>(client, {
    queryKey,
    queryFn,
    retry: false,
    staleTime: 30_000,
  })
  const unsubscribe = observer.subscribe(() => {})
  const store = createQueryRetryStore()
  const cancelRefetchCalls: ({ cancelRefetch?: boolean } | undefined)[] = []
  const refetch: QueryRetryRefetch = (options) => {
    cancelRefetchCalls.push(options)
    return observer.refetch(options)
  }
  return {
    observer,
    store,
    cancelRefetchCalls,
    unsubscribe,
    target: () => {
      const result = observer.getCurrentResult()
      const retrying = store.isRetrying(scope)
      return {
        failed: result.isError || (retrying && result.isSuccess !== true),
        retrying,
        retry: () => store.retry(scope, refetch),
      }
    },
  }
}

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function group(...queries: ObservedQuery[]): DomainRetryGroup {
  return createDomainRetryGroup(queries.map((query) => query.target()))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createDomainRetryGroup with real queries and query retry stores', () => {
  it('retries the list when it fails while a candidate retry is in flight without resending or cancelling the candidate', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const tagsFetch = createQueuedFetch()
    const sitesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const listRefreshFailure = listFetch.enqueue()
    const listRetryRequest = listFetch.enqueue()
    const tagsInitial = tagsFetch.enqueue()
    const tagsRetryRequest = tagsFetch.enqueue()
    const sitesInitial = sitesFetch.enqueue()

    const listScope = { page: 1 }
    const list = observe(client, ['list'], listFetch.queryFn, listScope)
    const tags = observe(client, ['tags'], tagsFetch.queryFn)
    const sites = observe(client, ['sites'], sitesFetch.queryFn)
    const observed = [list, tags, sites]

    // 域名列表正常，标签候选先失败；站点候选正常。
    listInitial.deferred.resolve({ rows: ['cached'] })
    sitesInitial.deferred.resolve({ rows: ['site'] })
    tagsInitial.deferred.reject(new Error('tags failed'))
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    expect(tags.observer.getCurrentResult().isError).toBe(true)
    expect(sites.observer.getCurrentResult().isSuccess).toBe(true)

    const compactGroup = group(list, tags, sites)
    expect(compactGroup.retrying).toBe(false)
    compactGroup.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)

    // 标签重试尚未返回时连续点击：整组已全部在重试中，拦截且不重发。
    const busyCompactGroup = group(list, tags, sites)
    expect(busyCompactGroup.retrying).toBe(true)
    busyCompactGroup.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)

    // 标签重试仍在途时列表独立失败：新失败项可立即重试，只发给列表。
    const listRefresh = list.observer.refetch()
    listRefreshFailure.deferred.reject(new Error('list failed'))
    await listRefresh
    await flush()
    expect(list.observer.getCurrentResult().isError).toBe(true)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.observer.getCurrentResult().isSuccess).not.toBe(true)
    expect(tags.store.isRetrying()).toBe(true)
    const mixedGroup = group(list, tags, sites)
    expect(mixedGroup.retrying).toBe(false)
    mixedGroup.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(list.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)

    // 列表先恢复：仅剩标签仍在重试中，整组重新显示忙碌且不再重发列表。
    listRetryRequest.deferred.resolve({ rows: ['fresh'] })
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    const tagsOnlyRetrying = group(list, tags, sites)
    expect(tagsOnlyRetrying.retrying).toBe(true)
    tagsOnlyRetrying.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)

    tagsRetryRequest.deferred.resolve({ rows: ['tag'] })
    await flush()
    const recovered = group(list, tags, sites)
    expect(recovered.retrying).toBe(false)
    recovered.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)
    for (const query of observed) query.unsubscribe()
  })

  it('retries a newly failed candidate while another candidate retry is in flight', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const tagsFetch = createQueuedFetch()
    const sitesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const tagsInitial = tagsFetch.enqueue()
    const tagsRetryRequest = tagsFetch.enqueue()
    const sitesInitial = sitesFetch.enqueue()
    const sitesRetryRequest = sitesFetch.enqueue()

    const list = observe(client, ['list'], listFetch.queryFn, { page: 1 })
    const tags = observe(client, ['tags'], tagsFetch.queryFn)
    const sites = observe(client, ['sites'], sitesFetch.queryFn)
    const observed = [list, tags, sites]

    listInitial.deferred.resolve({ rows: ['cached'] })
    tagsInitial.deferred.reject(new Error('tags failed'))
    await flush()

    const groupBefore = group(list, tags, sites)
    expect(groupBefore.retrying).toBe(false)
    groupBefore.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])

    // 标签重试在途时站点候选独立失败：紧凑条可再次操作，只重试站点。
    sitesInitial.deferred.reject(new Error('sites failed'))
    await flush()
    expect(sites.observer.getCurrentResult().isError).toBe(true)
    const freshFailure = group(list, tags, sites)
    expect(freshFailure.retrying).toBe(false)
    freshFailure.retry()
    freshFailure.retry()
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sites.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)
    expect(sitesRetryRequest.signal?.aborted).toBe(false)

    // 两项都失败且都在重试中：整组忙碌并拦截。
    const allRetrying = group(list, tags, sites)
    expect(allRetrying.retrying).toBe(true)
    allRetrying.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(2)

    // 站点先成功、标签后成功：部分恢复不重发健康项，全部恢复后不再忙碌。
    sitesRetryRequest.deferred.resolve({ rows: ['site-fresh'] })
    await flush()
    expect(sites.observer.getCurrentResult().isSuccess).toBe(true)
    const tagsOnly = group(list, tags, sites)
    expect(tagsOnly.retrying).toBe(true)
    tagsOnly.retry()
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(2)

    tagsRetryRequest.deferred.resolve({ rows: ['tag-fresh'] })
    await flush()
    const done = group(list, tags, sites)
    expect(done.retrying).toBe(false)
    done.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    for (const query of observed) query.unsubscribe()
  })
})
