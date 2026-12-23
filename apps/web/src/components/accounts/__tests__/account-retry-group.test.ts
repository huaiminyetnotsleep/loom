import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createQueryRetryStore,
  type QueryRetryRefetch,
  type QueryRetryStore,
} from '@/components/shared/use-query-retry'
import {
  createAccountRetryGroup,
  type AccountRetryGroup,
  type AccountRetryTarget,
} from '../account-retry-group'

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
  target: () => AccountRetryTarget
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

function group(...queries: ObservedQuery[]): AccountRetryGroup {
  return createAccountRetryGroup(queries.map((query) => query.target()))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createAccountRetryGroup with real queries and query retry stores', () => {
  it('retries only failed list and candidate items and keeps partial recovery busy until all settle', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const tagsFetch = createQueuedFetch()
    const sitesFetch = createQueuedFetch()
    const emailsFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const tagsInitial = tagsFetch.enqueue()
    const sitesInitial = sitesFetch.enqueue()
    const emailsInitial = emailsFetch.enqueue()
    const tagsRetryRequest = tagsFetch.enqueue()
    const emailsRetryRequest = emailsFetch.enqueue()
    const listRefreshFailure = listFetch.enqueue()
    const listRetryRequest = listFetch.enqueue()

    const listScope = { page: 1 }
    const list = observe(client, ['list'], listFetch.queryFn, listScope)
    const tags = observe(client, ['tags'], tagsFetch.queryFn)
    const sites = observe(client, ['sites'], sitesFetch.queryFn)
    const emails = observe(client, ['emails'], emailsFetch.queryFn)
    const observed = [list, tags, sites, emails]

    // 列表与站点正常；标签和邮箱候选先失败。
    listInitial.deferred.resolve({ rows: ['cached'] })
    sitesInitial.deferred.resolve({ rows: ['site'] })
    tagsInitial.deferred.reject(new Error('tags failed'))
    emailsInitial.deferred.reject(new Error('emails failed'))
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    expect(sites.observer.getCurrentResult().isSuccess).toBe(true)
    expect(tags.observer.getCurrentResult().isError).toBe(true)
    expect(emails.observer.getCurrentResult().isError).toBe(true)

    const compactGroup = group(list, tags, sites, emails)
    expect(compactGroup.retrying).toBe(false)
    compactGroup.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(emails.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)

    // 两项失败都在重试中：整组忙碌，连续点击被拦截且不重发。
    const busyGroup = group(list, tags, sites, emails)
    expect(busyGroup.retrying).toBe(true)
    busyGroup.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)
    expect(emailsRetryRequest.signal?.aborted).toBe(false)

    // 两个候选重试在途时列表独立失败：列表可立即重试，不重发或取消在途候选。
    const listRefresh = list.observer.refetch()
    listRefreshFailure.deferred.reject(new Error('list failed'))
    await listRefresh
    await flush()
    expect(list.observer.getCurrentResult().isError).toBe(true)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.observer.getCurrentResult().isSuccess).not.toBe(true)
    expect(tags.store.isRetrying()).toBe(true)
    expect(emails.store.isRetrying()).toBe(true)
    const mixedGroup = group(list, tags, sites, emails)
    expect(mixedGroup.retrying).toBe(false)
    mixedGroup.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(list.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)
    expect(emailsRetryRequest.signal?.aborted).toBe(false)

    // 列表先恢复：仅剩两个候选在重试中，整组重新忙碌且不再重发。
    listRetryRequest.deferred.resolve({ rows: ['fresh'] })
    await flush()
    expect(list.observer.getCurrentResult().isSuccess).toBe(true)
    const listOnlyGroup = group(list, tags, sites, emails)
    expect(listOnlyGroup.retrying).toBe(true)
    listOnlyGroup.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)

    // 标签先恢复、邮箱仍在途：仍忙碌，不重发；全部恢复后才可再次点击。
    tagsRetryRequest.deferred.resolve({ rows: ['tag'] })
    await flush()
    expect(tags.observer.getCurrentResult().isSuccess).toBe(true)
    const emailOnlyGroup = group(list, tags, sites, emails)
    expect(emailOnlyGroup.retrying).toBe(true)
    emailOnlyGroup.retry()
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)

    emailsRetryRequest.deferred.resolve({ rows: ['email'] })
    await flush()
    const recovered = group(list, tags, sites, emails)
    expect(recovered.retrying).toBe(false)
    recovered.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(2)
    for (const query of observed) query.unsubscribe()
  })

  it('lets newly failed candidates retry immediately while another candidate retry is in flight and handles a repeat failure', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const tagsFetch = createQueuedFetch()
    const sitesFetch = createQueuedFetch()
    const emailsFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const tagsInitial = tagsFetch.enqueue()
    const sitesInitial = sitesFetch.enqueue()
    const emailsInitial = emailsFetch.enqueue()
    const tagsRetryRequest = tagsFetch.enqueue()
    const sitesRefreshFailure = sitesFetch.enqueue()
    const sitesRetryRequest = sitesFetch.enqueue()
    const emailsRefreshFailure = emailsFetch.enqueue()
    const emailsRetryRequest = emailsFetch.enqueue()
    const tagsSecondRetryRequest = tagsFetch.enqueue()

    const list = observe(client, ['list'], listFetch.queryFn, { page: 1 })
    const tags = observe(client, ['tags'], tagsFetch.queryFn)
    const sites = observe(client, ['sites'], sitesFetch.queryFn)
    const emails = observe(client, ['emails'], emailsFetch.queryFn)
    const observed = [list, tags, sites, emails]

    listInitial.deferred.resolve({ rows: ['cached'] })
    sitesInitial.deferred.resolve({ rows: ['site'] })
    emailsInitial.deferred.resolve({ rows: ['email'] })
    tagsInitial.deferred.reject(new Error('tags failed'))
    await flush()

    // 标签重试在途。
    const firstGroup = group(list, tags, sites, emails)
    expect(firstGroup.retrying).toBe(false)
    firstGroup.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])

    // 标签重试在途时站点独立刷新失败：可立即重试站点，不重发或取消标签。
    const sitesRefresh = sites.observer.refetch()
    sitesRefreshFailure.deferred.reject(new Error('sites failed'))
    await sitesRefresh
    await flush()
    expect(sites.observer.getCurrentResult().isError).toBe(true)
    const sitesGroup = group(list, tags, sites, emails)
    expect(sitesGroup.retrying).toBe(false)
    sitesGroup.retry()
    sitesGroup.retry()
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(sites.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)
    expect(sitesRetryRequest.signal?.aborted).toBe(false)

    // 标签与站点重试在途时邮箱独立刷新失败：只给邮箱发重试。
    const emailsRefresh = emails.observer.refetch()
    emailsRefreshFailure.deferred.reject(new Error('emails failed'))
    await emailsRefresh
    await flush()
    const emailsGroup = group(list, tags, sites, emails)
    expect(emailsGroup.retrying).toBe(false)
    emailsGroup.retry()
    emailsGroup.retry()
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(emails.cancelRefetchCalls).toEqual([{ cancelRefetch: false }])
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tagsRetryRequest.signal?.aborted).toBe(false)
    expect(sitesRetryRequest.signal?.aborted).toBe(false)
    expect(emailsRetryRequest.signal?.aborted).toBe(false)

    // 三项失败且都在重试中：整组忙碌并拦截。
    const allRetrying = group(list, tags, sites, emails)
    expect(allRetrying.retrying).toBe(true)
    allRetrying.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(2)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(3)

    // 标签重试再次失败：其余两项仍在途，整组立刻回到可点击并只重发标签。
    tagsRetryRequest.deferred.reject(new Error('tags retry failed'))
    await flush()
    expect(tags.observer.getCurrentResult().isError).toBe(true)
    const tagsAgain = group(list, tags, sites, emails)
    expect(tagsAgain.retrying).toBe(false)
    tagsAgain.retry()
    tagsAgain.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(tags.cancelRefetchCalls).toEqual([{ cancelRefetch: false }, { cancelRefetch: false }])
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(sitesRetryRequest.signal?.aborted).toBe(false)
    expect(emailsRetryRequest.signal?.aborted).toBe(false)
    expect(tagsSecondRetryRequest.signal?.aborted).toBe(false)

    // 站点先恢复，标签与邮箱仍在途：仍忙碌；邮箱恢复后只剩标签；最后全部恢复。
    sitesRetryRequest.deferred.resolve({ rows: ['site-fresh'] })
    await flush()
    expect(sites.observer.getCurrentResult().isSuccess).toBe(true)
    expect(group(list, tags, sites, emails).retrying).toBe(true)

    emailsRetryRequest.deferred.resolve({ rows: ['email-fresh'] })
    await flush()
    expect(emails.observer.getCurrentResult().isSuccess).toBe(true)
    const tagsOnly = group(list, tags, sites, emails)
    expect(tagsOnly.retrying).toBe(true)
    tagsOnly.retry()
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(3)

    tagsSecondRetryRequest.deferred.resolve({ rows: ['tag-fresh'] })
    await flush()
    const recovered = group(list, tags, sites, emails)
    expect(recovered.retrying).toBe(false)
    recovered.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(sitesFetch.queryFn).toHaveBeenCalledTimes(3)
    expect(emailsFetch.queryFn).toHaveBeenCalledTimes(3)
    for (const query of observed) query.unsubscribe()
  })

  it('stays idle and retries nothing when every target is healthy', async () => {
    const client = createClient()
    const listFetch = createQueuedFetch()
    const tagsFetch = createQueuedFetch()
    const listInitial = listFetch.enqueue()
    const tagsInitial = tagsFetch.enqueue()
    const list = observe(client, ['list'], listFetch.queryFn)
    const tags = observe(client, ['tags'], tagsFetch.queryFn)
    listInitial.deferred.resolve({ rows: ['cached'] })
    tagsInitial.deferred.resolve({ rows: ['tag'] })
    await flush()

    const healthy = group(list, tags)
    expect(healthy.retrying).toBe(false)
    healthy.retry()
    expect(listFetch.queryFn).toHaveBeenCalledTimes(1)
    expect(tagsFetch.queryFn).toHaveBeenCalledTimes(1)
    list.unsubscribe()
    tags.unsubscribe()
  })
})
