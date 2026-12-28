import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomainListDto } from '@loom/contracts/domains'
import { domainListQueryKey } from '@/api/domains'
import { createQueryRetryStore, type QueryRetryRefetch } from '@/components/shared/use-query-retry'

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

const emptyList = (today: string): DomainListDto => ({
  domains: [],
  total: 0,
  page: 1,
  pageSize: 20,
  today,
})

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('domain list React Query cache isolation', () => {
  it('keeps old-date pending responses out of the new date cache when switching back and forth', async () => {
    const client = createClient()
    const params = { page: 1, pageSize: 20 }
    const oldKey = domainListQueryKey(params, '2026-12-31')
    const newKey = domainListQueryKey(params, '2027-01-01')
    const oldFirst = deferred<DomainListDto>()
    const oldSecond = deferred<DomainListDto>()
    const newFirst = deferred<DomainListDto>()
    let oldCalls = 0
    let newCalls = 0

    const queryFn = ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const date = queryKey.at(-1)
      if (date === '2026-12-31') {
        oldCalls += 1
        return oldCalls === 1 ? oldFirst.promise : oldSecond.promise
      }
      newCalls += 1
      return newFirst.promise
    }

    const observer = new QueryObserver<DomainListDto>(client, {
      queryKey: oldKey,
      queryFn,
      retry: false,
      staleTime: 0,
    })
    const unsubscribe = observer.subscribe(() => {})
    expect(oldCalls).toBe(1)

    // 切到新日期：新查询独立等待，不复用旧日期缓存。
    observer.setOptions({ queryKey: newKey, queryFn, retry: false, staleTime: 0 })
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(newCalls).toBe(1)
    newFirst.resolve(emptyList('2027-01-01'))
    await flush()
    expect(observer.getCurrentResult().data?.today).toBe('2027-01-01')

    // 旧日期请求迟到：只落在旧键缓存，绝不能覆盖当前新日期视图。
    oldFirst.resolve(emptyList('2026-12-31'))
    await flush()
    expect(observer.getCurrentResult().data?.today).toBe('2027-01-01')
    expect(client.getQueryData<DomainListDto>(oldKey)?.today).toBe('2026-12-31')

    // 迅速切回旧日期：触发旧键自己的刷新（旧日期悬挂请求已结束），不串新日期缓存。
    observer.setOptions({ queryKey: oldKey, queryFn, retry: false, staleTime: 0 })
    expect(oldCalls).toBe(2)
    oldSecond.resolve(emptyList('2026-12-31'))
    await flush()
    expect(observer.getCurrentResult().data?.today).toBe('2026-12-31')
    expect(client.getQueryData<DomainListDto>(newKey)?.today).toBe('2027-01-01')
    unsubscribe()
  })

  it('retries a new date query while the previous date retry is still hanging', async () => {
    const client = createClient()
    const params = { page: 1, pageSize: 20 }
    const oldKey = domainListQueryKey(params, '2026-12-31')
    const newKey = domainListQueryKey(params, '2027-01-01')
    const oldInitial = deferred<DomainListDto>()
    const oldRetry = deferred<DomainListDto>()
    const newInitial = deferred<DomainListDto>()
    const newRetry = deferred<DomainListDto>()
    let oldCalls = 0
    let newCalls = 0
    const queryFn = ({ queryKey }: { queryKey: readonly unknown[] }) => {
      if (queryKey.at(-1) === '2026-12-31') {
        oldCalls += 1
        return oldCalls === 1 ? oldInitial.promise : oldRetry.promise
      }
      newCalls += 1
      return newCalls === 1 ? newInitial.promise : newRetry.promise
    }

    const observer = new QueryObserver<DomainListDto>(client, {
      queryKey: oldKey,
      queryFn,
      retry: false,
      staleTime: 0,
    })
    const unsubscribe = observer.subscribe(() => {})
    oldInitial.reject(new Error('old date failed'))
    await flush()
    expect(observer.getCurrentResult().isError).toBe(true)

    const store = createQueryRetryStore()
    const oldScope = { state: { page: 1 }, localDate: '2026-12-31' }
    const newScope = { state: { page: 1 }, localDate: '2027-01-01' }
    const oldRefetch: QueryRetryRefetch = vi.fn((options) => observer.refetch(options))
    store.retry(oldScope, oldRefetch)
    expect(store.isRetrying(oldScope)).toBe(true)
    expect(oldCalls).toBe(2)

    // 切到新日期：新查询失败后又获得自己的新作用域；旧日期的重试仍悬挂。
    observer.setOptions({ queryKey: newKey, queryFn, retry: false, staleTime: 0 })
    newInitial.reject(new Error('new date first failure'))
    await flush()
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(store.isRetrying(newScope)).toBe(false)
    expect(store.isRetrying(oldScope)).toBe(true)

    const newRefetch: QueryRetryRefetch = vi.fn((options) => observer.refetch(options))
    store.retry(newScope, newRefetch)
    store.retry(newScope, newRefetch)
    // 新日期重试不被旧日期悬挂重试拦截，也不重复触发。
    expect(newRefetch).toHaveBeenCalledTimes(1)
    expect(oldRefetch).toHaveBeenCalledTimes(1)
    expect(newCalls).toBe(2)
    await flush()
    // 商店只跟踪当前活动作用域：旧日期重试仍在悬挂（未结算），但新作用域已接管状态，
    // 不会被旧完成清掉，也不会被它拦截。
    expect(store.isRetrying(newScope)).toBe(true)
    expect(store.isRetrying(oldScope)).toBe(false)

    newRetry.resolve(emptyList('2027-01-01'))
    await flush()
    expect(store.isRetrying(newScope)).toBe(false)
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    expect(observer.getCurrentResult().isError).toBe(false)
    expect(observer.getCurrentResult().data?.today).toBe('2027-01-01')

    // 旧日期迟到完成不会清掉新日期状态，也不会把旧错误塞进新视图。
    oldRetry.resolve(emptyList('2026-12-31'))
    await flush()
    expect(store.isRetrying(newScope)).toBe(false)
    expect(observer.getCurrentResult().data?.today).toBe('2027-01-01')
    expect(observer.getCurrentResult().isError).toBe(false)
    unsubscribe()
  })
})
