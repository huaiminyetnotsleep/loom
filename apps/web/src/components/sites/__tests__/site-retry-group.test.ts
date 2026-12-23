import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createQueryRetryStore,
  type QueryRetryRefetch,
  type QueryRetryStore,
} from '@/components/shared/use-query-retry'
import {
  createRetryGroup,
  type RetryGroup,
  type RetryTarget,
} from '@/components/shared/retry-group'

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
  target: () => RetryTarget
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

function group(...queries: ObservedQuery[]): RetryGroup {
  return createRetryGroup(queries.map((query) => query.target()))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('site retry group with shared grouping and real queries', () => {
  it('retries a saved-but-refresh-failed favorites query with a read-only refetch and leaves the list alone', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const favoritesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const favoritesInitial = favoritesFetch.enqueue()
    const favoritesRefreshFailure = favoritesFetch.enqueue()
    const favoritesRetryRequest = favoritesFetch.enqueue()

    const list = observe(client, ['sites', { page: 1 }], listFetch.queryFn, { page: 1 })
    const favorites = observe(client, ['site-favorites'], favoritesFetch.queryFn)

    listInitial.deferred.resolve({ rows: ['cached'] })
    favoritesInitial.deferred.resolve({ rows: ['saved-order'] })
    await flush()

    // 顺序已保存（写请求不在这里）后校准读取失败：缓存保留，查询进入错误态。
    const refresh = favorites.observer.refetch()
    favoritesRefreshFailure.deferred.reject(new Error('refresh failed'))
    await refresh
    await flush()
    expect(favorites.observer.getCurrentResult().isError).toBe(true)
    expect(favorites.observer.getCurrentResult().data).toEqual({ rows: ['saved-order'] })

    const savedButRefreshFailed = group(list, favorites)
    expect(savedButRefreshFailed.retrying).toBe(false)
    savedButRefreshFailed.retry()
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(favorites.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(favoritesRefreshFailure.signal?.aborted).toBe(false)

    favoritesRetryRequest.deferred.resolve({ rows: ['saved-order', 'next'] })
    await flush()
    expect(favorites.observer.getCurrentResult().isSuccess).toBe(true)
    expect(favorites.observer.getCurrentResult().data).toEqual({
      rows: ['saved-order', 'next'],
    })
    list.unsubscribe()
    favorites.unsubscribe()
  })

  it('retries only the active view list and leaves the inactive view query untouched', async () => {
    const client = createClient()
    const tableFetch = createQueuedFetch()
    const cardFetch = createQueuedFetch()
    const categoriesFetch = createQueuedFetch()
    const tableInitial = tableFetch.enqueue()
    const cardInitial = cardFetch.enqueue()
    const categoriesInitial = categoriesFetch.enqueue()
    const categoriesRetry = categoriesFetch.enqueue()
    const tableRetry = tableFetch.enqueue()

    const tableList = observe(client, ['sites', { page: 2, pageSize: 20 }], tableFetch.queryFn, {
      page: 2,
      pageSize: 20,
    })
    const cardList = observe(client, ['sites', 'card-all', {}], cardFetch.queryFn, {})
    const categories = observe(client, ['site-categories'], categoriesFetch.queryFn)

    // 表格列表先失败；卡片整表正常；分类也失败。
    tableInitial.deferred.reject(new Error('table failed'))
    cardInitial.deferred.resolve({ rows: ['card-cached'] })
    categoriesInitial.deferred.reject(new Error('categories failed'))
    await flush()
    expect(tableList.observer.getCurrentResult().isError).toBe(true)
    expect(cardList.observer.getCurrentResult().isSuccess).toBe(true)
    expect(categories.observer.getCurrentResult().isError).toBe(true)

    // 卡片视图激活：错误区域只负责卡片列表（健康）与分类；不触碰失败的表格列表。
    const cardViewGroup = group(cardList, categories)
    expect(tableList.store.isRetrying()).toBe(false)
    cardViewGroup.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tableFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(cardFetch.queryFn).toHaveBeenCalledTimes(1)

    // 切到表格视图：表格列表重新进入错误区域，可单独只读重试；卡片列表不参与。
    const tableViewGroup = group(tableList, categories)
    expect(tableViewGroup.retrying).toBe(false)
    tableViewGroup.retry()
    expect(tableFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(cardFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(categoriesRetry.signal?.aborted).toBe(false)

    tableRetry.deferred.resolve({ rows: ['table'] })
    await flush()
    tableList.unsubscribe()
    cardList.unsubscribe()
    categories.unsubscribe()
  })
})
