import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { saveFavoriteOrder } from '../site-favorite-order-sync'

const mocks = vi.hoisted(() => ({ reorderSiteFavorites: vi.fn() }))
// 只拦截传输层封装：写请求的参数接线在这里断言，缓存刷新走真实 QueryClient。
vi.mock('@/api', () => ({
  siteFavoritesQueryKey: ['site-favorites'] as const,
  reorderSiteFavorites: mocks.reorderSiteFavorites,
}))

/** 可控 promise：手动决定 resolve/reject 的时机，模拟刷新 GET 的快照与失败。 */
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

/** 等待一个宏任务边界，让失效触发重新拉取等异步链走完。 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

/** 预置已就绪的常用站点查询：绑定真实刷新使用的 queryFn（按序出队可控快照）。 */
function seedFavorites(client: QueryClient, refetch: () => Promise<unknown>) {
  client.getQueryCache().build(client, { queryKey: ['site-favorites'], queryFn: refetch })
  client.setQueryData(['site-favorites'], { siteIds: [1, 2] })
}

beforeEach(() => {
  mocks.reorderSiteFavorites.mockReset()
})

describe('saveFavoriteOrder', () => {
  it('sends the expected order as the concurrency guard and adopts the refreshed server state', async () => {
    const client = createClient()
    // 写请求返回 [2,1]，重取带回含并发新增的 [3,2,1]：成功路径必须以重取为准，
    // 不把写请求快照写进缓存。
    const refetch = vi.fn().mockResolvedValue({ siteIds: [3, 2, 1] })
    seedFavorites(client, refetch)
    mocks.reorderSiteFavorites.mockResolvedValue({ siteIds: [2, 1] })
    const onWriteRejected = vi.fn()

    const result = await saveFavoriteOrder(client, [1, 2], [2, 1], { onWriteRejected })

    expect(result).toEqual({ outcome: 'saved' })
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledWith([1, 2], [2, 1])
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [3, 2, 1] })
    // 写成功：拒绝回调不触发。
    expect(onWriteRejected).not.toHaveBeenCalled()
  })

  it('notifies the write rejection immediately while the calibration refetch is still pending', async () => {
    const client = createClient()
    const calibrationGet = deferred<{ siteIds: number[] }>()
    seedFavorites(client, () => calibrationGet.promise)
    const writeError = new ApiError(409, 'favorite_conflict')
    mocks.reorderSiteFavorites.mockRejectedValue(writeError)
    const onWriteRejected = vi.fn()

    const pending = saveFavoriteOrder(client, [1, 2], [2, 1], { onWriteRejected })
    await flush()

    // PUT 一拒绝就回调（此时校准 GET 仍未返回）：调用方据此立即撤下预览并只提示一次。
    expect(onWriteRejected).toHaveBeenCalledTimes(1)
    expect(onWriteRejected).toHaveBeenCalledWith(writeError)
    // 校准完成前 promise 不结算：mutation 的保存锁覆盖整个校准过程，不提前解锁。
    const sentinel = await Promise.race([
      pending.then(
        () => 'settled' as const,
        () => 'settled' as const,
      ),
      flush().then(() => 'pending' as const),
    ])
    expect(sentinel).toBe('pending')

    // 校准 GET 返回服务端最新集合后才抛出，缓存已被校准为最新顺序。
    calibrationGet.resolve({ siteIds: [1, 2, 3] })
    await expect(pending).rejects.toBe(writeError)
    expect(onWriteRejected).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2, 3] })
  })

  it('awaits the server calibration refetch before reporting a write conflict', async () => {
    const client = createClient()
    // 409 后的失效重取带回服务端最新集合（新增了站点 3）：调用方在保存态里等到
    // 校准完成，回退展示直接就是服务器最新顺序。
    const refetch = vi.fn().mockResolvedValue({ siteIds: [1, 2, 3] })
    seedFavorites(client, refetch)
    mocks.reorderSiteFavorites.mockRejectedValue(new ApiError(409, 'favorite_conflict'))
    const onWriteRejected = vi.fn()

    await expect(
      saveFavoriteOrder(client, [1, 2], [2, 1], { onWriteRejected }),
    ).rejects.toMatchObject({ code: 'favorite_conflict' })
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2, 3] })
    // 拒绝回调恰好一次，之后不再重复提示。
    expect(onWriteRejected).toHaveBeenCalledTimes(1)
  })

  it('does not mask a write failure when the calibration refetch itself fails', async () => {
    const client = createClient()
    const refetch = vi.fn().mockRejectedValue(new Error('refetch failed'))
    seedFavorites(client, refetch)
    const writeError = new ApiError(500, 'request_failed')
    mocks.reorderSiteFavorites.mockRejectedValue(writeError)
    const onWriteRejected = vi.fn()

    await expect(saveFavoriteOrder(client, [1, 2], [2, 1], { onWriteRejected })).rejects.toBe(
      writeError,
    )
    // 校准确实尝试过；失败后缓存保留旧值、查询进入错误态，由页面错误行提供只读重试。
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2] })
    expect(client.getQueryState(['site-favorites'])?.status).toBe('error')
    // 校准失败也不推迟或吞掉拒绝回调：提示早已发出。
    expect(onWriteRejected).toHaveBeenCalledTimes(1)
    expect(onWriteRejected).toHaveBeenCalledWith(writeError)
  })

  it('keeps the query retryable and never rewrites when only the refresh fails', async () => {
    const client = createClient()
    const failedGet = deferred<{ siteIds: number[] }>()
    const failedRetryGet = deferred<{ siteIds: number[] }>()
    const goodGet = deferred<{ siteIds: number[] }>()
    let getCalls = 0
    const nextRefresh = () => {
      const next = [failedGet, failedRetryGet, goodGet][getCalls++]
      if (!next) throw new Error('多余的常用站点 GET')
      return next.promise
    }
    seedFavorites(client, nextRefresh)
    mocks.reorderSiteFavorites.mockResolvedValue({ siteIds: [2, 1] })
    // 用真实 QueryObserver 观察查询状态（与独立复核同一方法）：订阅后 observer 随
    // 查询事件更新，刷新失败后错误态必须保留，重试入口依赖它。staleTime 避免订阅
    // 本身触发挂载重取，保持 GET 队列按序消费。
    const observer = new QueryObserver(client, {
      queryKey: ['site-favorites'],
      queryFn: nextRefresh,
      staleTime: Infinity,
    })
    const unsubscribe = observer.subscribe(() => {})

    const pending = saveFavoriteOrder(client, [1, 2], [2, 1])
    await flush()
    // 写成功、刷新失败：不能当作保存失败回滚成旧顺序 [1,2]，也不能伪造成功提示；
    // 刚保存的顺序作为 savedOrder 交给页面临时展示，缓存不被写请求快照覆盖。
    failedGet.reject(new Error('refresh failed'))
    expect(await pending).toEqual({ outcome: 'refresh-failed', savedOrder: [2, 1] })
    expect(getCalls).toBe(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2] })
    expect(client.getQueryState(['site-favorites'])?.status).toBe('error')
    expect(observer.getCurrentResult().isError).toBe(true)

    // 第一次重试仍失败：错误态保留，重试入口不消失。
    const retry1 = observer.refetch()
    failedRetryGet.reject(new Error('still failing'))
    expect((await retry1).isError).toBe(true)
    expect(observer.getCurrentResult().isError).toBe(true)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2] })

    // 重试仅重新 GET（全程只有一次 PUT）；成功重取后以服务端为准，错误态解除。
    const retry2 = observer.refetch()
    goodGet.resolve({ siteIds: [2, 1, 3] })
    expect((await retry2).isError).toBe(false)
    expect(getCalls).toBe(3)
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [2, 1, 3] })
    expect(observer.getCurrentResult().isError).toBe(false)
    expect(observer.getCurrentResult().data).toEqual({ siteIds: [2, 1, 3] })
    unsubscribe()
  })

  it('keeps the stale cache in place when the refresh is slow, then adopts the refetch', async () => {
    const client = createClient()
    let resolveRefetch!: (value: { siteIds: number[] }) => void
    const refetch = vi.fn().mockImplementation(
      () =>
        new Promise<{ siteIds: number[] }>((resolve) => {
          resolveRefetch = resolve
        }),
    )
    seedFavorites(client, refetch)
    mocks.reorderSiteFavorites.mockResolvedValue({ siteIds: [2, 1] })

    const pending = saveFavoriteOrder(client, [1, 2], [2, 1])
    await flush()
    // PUT 已完成、重取未完成：期间缓存不被写请求快照覆盖，保持旧值。
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [1, 2] })

    resolveRefetch({ siteIds: [2, 1] })
    await pending
    expect(client.getQueryData(['site-favorites'])).toEqual({ siteIds: [2, 1] })
  })
})
