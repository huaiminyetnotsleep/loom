import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createQueryRetryStore,
  type QueryRetryRefetch,
  type QueryRetryStore,
} from '@/components/shared/use-query-retry'
import {
  createSiteRetryGroup,
  type SiteRetryGroup,
  type SiteRetryTarget,
} from '../site-retry-group'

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
  target: () => SiteRetryTarget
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

function group(...queries: ObservedQuery[]): SiteRetryGroup {
  return createSiteRetryGroup(queries.map((query) => query.target()))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createSiteRetryGroup with real queries and query retry stores', () => {
  it('retries only failed list, category and favorites items and keeps partial recovery busy', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const categoriesFetch = createQueuedFetch()
    const favoritesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const categoriesInitial = categoriesFetch.enqueue()
    const favoritesInitial = favoritesFetch.enqueue()
    const favoritesRetryRequest = favoritesFetch.enqueue()
    const listRefreshFailure = listFetch.enqueue()
    const listRetryRequest = listFetch.enqueue()
    const categoriesRetryRequest = categoriesFetch.enqueue()

    const list = observe(client, ['sites', { page: 1 }], listFetch.queryFn, { page: 1 })
    const categories = observe(client, ['site-categories'], categoriesFetch.queryFn)
    const favorites = observe(client, ['site-favorites'], favoritesFetch.queryFn)
    const observed = [list, categories, favorites]

    // 列表正常；分类与常用站点先失败。
    listInitial.deferred.resolve({ rows: ['cached'] })
    categoriesInitial.deferred.reject(new Error('categories failed'))
    favoritesInitial.deferred.reject(new Error('favorites failed'))
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    expect(categories.observer.getCurrentResult().isError).toBe(true)
    expect(favorites.observer.getCurrentResult().isError).toBe(true)

    const compactGroup = group(list, categories, favorites)
    expect(compactGroup.retrying).toBe(false)
    compactGroup.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(categories.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(favorites.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)

    // 两项失败都在重试中：整组忙碌，连续点击被拦截且不重发。
    const busyGroup = group(list, categories, favorites)
    expect(busyGroup.retrying).toBe(true)
    busyGroup.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(categoriesRetryRequest.signal?.aborted).toBe(false)
    expect(favoritesRetryRequest.signal?.aborted).toBe(false)

    // 两个辅助项重试在途时列表独立失败：列表可立即重试，不重发或取消在途辅助项。
    const listRefresh = list.observer.refetch()
    listRefreshFailure.deferred.reject(new Error('list failed'))
    await listRefresh
    await flush()
    expect(list.observer.getCurrentResult().isError).toBe(true)
    expect(categories.store.isRetrying()).toBe(true)
    expect(favorites.store.isRetrying()).toBe(true)
    const mixedGroup = group(list, categories, favorites)
    expect(mixedGroup.retrying).toBe(false)
    mixedGroup.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(list.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(categoriesRetryRequest.signal?.aborted).toBe(false)
    expect(favoritesRetryRequest.signal?.aborted).toBe(false)

    // 列表先恢复，只剩分类与常用站点在途：整组重新忙碌且不再重发。
    listRetryRequest.deferred.resolve({ rows: ['fresh'] })
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    const auxOnly = group(list, categories, favorites)
    expect(auxOnly.retrying).toBe(true)
    auxOnly.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(2)

    // 常用站点恢复、分类仍在途：仍忙碌；分类也恢复后才可再次点击。
    favoritesRetryRequest.deferred.resolve({ rows: ['favorite'] })
    await flush()
    expect(favorites.observer.getCurrentResult().isSuccess).toBe(true)
    const categoryOnly = group(list, categories, favorites)
    expect(categoryOnly.retrying).toBe(true)
    categoryOnly.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)

    categoriesRetryRequest.deferred.resolve({ rows: ['category'] })
    await flush()
    const recovered = group(list, categories, favorites)
    expect(recovered.retrying).toBe(false)
    recovered.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(2)
    for (const query of observed) query.unsubscribe()
  })

  it('lets a list failure retry immediately while an auxiliary retry is in flight', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const categoriesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const categoriesInitial = categoriesFetch.enqueue()
    const listRefreshFailure = listFetch.enqueue()
    const listRetryRequest = listFetch.enqueue()
    const categoriesRetryRequest = categoriesFetch.enqueue()

    const list = observe(client, ['sites', { page: 1 }], listFetch.queryFn, { page: 1 })
    const categories = observe(client, ['site-categories'], categoriesFetch.queryFn)

    listInitial.deferred.resolve({ rows: ['cached'] })
    categoriesInitial.deferred.reject(new Error('categories failed'))
    await flush()

    // 分类重试在途。
    const firstGroup = group(list, categories)
    expect(firstGroup.retrying).toBe(false)
    firstGroup.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)

    // 分类重试在途时列表刷新失败：只给列表发重试，不重发或取消分类。
    const listRefresh = list.observer.refetch()
    listRefreshFailure.deferred.reject(new Error('list failed'))
    await listRefresh
    await flush()
    expect(list.observer.getCurrentResult().isError).toBe(true)
    const retryListGroup = group(list, categories)
    expect(retryListGroup.retrying).toBe(false)
    retryListGroup.retry()
    retryListGroup.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(list.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(categoriesRetryRequest.signal?.aborted).toBe(false)

    // 两项都在途：整组忙碌并拦截；分类重试再次失败后立即回到可点击且只重发分类。
    expect(group(list, categories).retrying).toBe(true)
    categoriesRetryRequest.deferred.reject(new Error('categories retry failed'))
    await flush()
    const retryCategoriesAgain = group(list, categories)
    expect(retryCategoriesAgain.retrying).toBe(false)
    retryCategoriesAgain.retry()
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(listRetryRequest.signal?.aborted).toBe(false)
    list.unsubscribe()
    categories.unsubscribe()
  })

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

  it('stays idle and retries nothing when every target is healthy', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const categoriesFetch = createQueuedFetch()
    const favoritesFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const categoriesInitial = categoriesFetch.enqueue()
    const favoritesInitial = favoritesFetch.enqueue()
    const list = observe(client, ['sites', {}], listFetch.queryFn)
    const categories = observe(client, ['site-categories'], categoriesFetch.queryFn)
    const favorites = observe(client, ['site-favorites'], favoritesFetch.queryFn)
    listInitial.deferred.resolve({ rows: ['list'] })
    categoriesInitial.deferred.resolve({ rows: ['category'] })
    favoritesInitial.deferred.resolve({ rows: ['favorite'] })
    await flush()

    const healthy = group(list, categories, favorites)
    expect(healthy.retrying).toBe(false)
    healthy.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(categoriesFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(favoritesFetch.queryFn).toHaveBeenCalledTimes(1)
    list.unsubscribe()
    categories.unsubscribe()
    favorites.unsubscribe()
  })
})
