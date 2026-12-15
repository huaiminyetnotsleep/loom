import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteFavorites } from '@/api'
import { siteFavoritesQueryKey, siteListQueryKey } from '@/api'
import { toggleSiteFavorite } from '../site-favorite-toggle'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))
// 只拦截传输层：API 封装（路径、方法、缓存键）保持生产实现。
vi.mock('@/api/client', () => ({ request: mocks.request }))

/** 可控 promise：手动决定 resolve/reject 的时机，模拟乱序返回。 */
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

/** 等待一个宏任务边界，让写响应后的失效与重新拉取等微任务链走完。 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** 真实 QueryClient：关闭重试，让刷新 GET 一次失败即失败，便于按序出队可控 promise。 */
function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

/** 预置已就绪的常用站点查询：绑定真实刷新使用的 queryFn（按序出队可控快照），写入初始快照。 */
function seedFavorites(
  client: QueryClient,
  initial: SiteFavorites,
  queryFn: () => Promise<SiteFavorites>,
) {
  client.getQueryCache().build(client, { queryKey: siteFavoritesQueryKey, queryFn })
  client.setQueryData(siteFavoritesQueryKey, initial)
}

const favoritesGet = '/api/site-favorites'
const favoritePath = (id: number) => `/api/sites/${id}/favorite`

beforeEach(() => {
  mocks.request.mockReset()
})

describe('toggleSiteFavorite cache sync', () => {
  it('keeps both concurrent toggles when write responses and refreshes return out of order', async () => {
    const client = createClient()
    // 刷新 GET 按触发顺序出队：第一次（先返回的写所触发）返回过期快照，
    // 第二次（前一次失效取消它之后发出）返回包含两次写入的最新快照。
    const refreshes = [deferred<SiteFavorites>(), deferred<SiteFavorites>()]
    const writes = [deferred<SiteFavorites>(), deferred<SiteFavorites>()]
    let getCalls = 0
    const nextRefresh = () => {
      const next = refreshes[getCalls++]
      if (!next) throw new Error('多余的常用站点 GET')
      return next.promise
    }
    mocks.request.mockImplementation((path: string) => {
      if (path === favoritesGet) throw new Error('常用站点 GET 应经查询函数出队')
      if (path === favoritePath(2)) return writes[0].promise
      if (path === favoritePath(3)) return writes[1].promise
      throw new Error(`unexpected request ${path}`)
    })
    seedFavorites(client, { siteIds: [1] }, nextRefresh)

    const toggleA = toggleSiteFavorite(client, 2, true)
    const toggleB = toggleSiteFavorite(client, 3, true)
    await flush()

    // 站点 3 的写先返回（快照不含站点 2），失效触发第一次刷新。
    writes[1].resolve({ siteIds: [1, 3] })
    await flush()
    expect(getCalls).toBe(1)

    // 站点 2 的写乱序后返回；其失效会取消在途的第一次刷新并发起第二次。
    writes[0].resolve({ siteIds: [1, 2] })
    await flush()
    expect(getCalls).toBe(2)

    // 过期的第一次刷新快照最后返回：必须不写回缓存。
    refreshes[0].resolve({ siteIds: [1, 2] })
    await flush()
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1] })

    // 第二次刷新带回最新服务端快照，两次切换都保留。
    refreshes[1].resolve({ siteIds: [1, 2, 3] })
    await Promise.all([toggleA, toggleB])
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2, 3] })
    // 被取消的刷新走静默取消路径，查询不进入错误态。
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('success')
  })

  it('drops a stale in-flight favorites GET that settles after a write succeeds', async () => {
    const client = createClient()
    const staleGet = deferred<SiteFavorites>()
    const freshGet = deferred<SiteFavorites>()
    let getCalls = 0
    const nextRefresh = () => {
      const next = [staleGet, freshGet][getCalls++]
      if (!next) throw new Error('多余的常用站点 GET')
      return next.promise
    }
    mocks.request.mockImplementation((path: string) => {
      if (path === favoritesGet) throw new Error('常用站点 GET 应经查询函数出队')
      if (path === favoritePath(2)) return Promise.resolve({ siteIds: [1, 2] })
      throw new Error(`unexpected request ${path}`)
    })
    seedFavorites(client, { siteIds: [1] }, nextRefresh)

    // 模拟窗口聚焦/失效触发、仍在途的旧 GET：与生产重取走同一 Query.fetch 通道。
    const query = client.getQueryCache().find({ queryKey: siteFavoritesQueryKey })
    if (!query) throw new Error('常用站点查询未建立')
    const staleFetch = query.fetch()
    await flush()
    expect(getCalls).toBe(1)

    // 写成功后的失效应取消在途旧 GET 并重新拉取。
    const toggle = toggleSiteFavorite(client, 2, true)
    await flush()
    expect(getCalls).toBe(2)

    // 旧 GET 迟到返回过期快照：不得写回缓存覆盖新状态。
    staleGet.resolve({ siteIds: [1] })
    await flush()
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1] })

    freshGet.resolve({ siteIds: [1, 2] })
    await toggle
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2] })
    // 被取消的 fetch 转接到取代它的刷新：静默完成、无错误态。
    await expect(staleFetch).resolves.toEqual({ siteIds: [1, 2] })
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('success')
  })

  it('propagates write failures without refreshing the favorites cache', async () => {
    const client = createClient()
    let getCalls = 0
    mocks.request.mockImplementation((path: string) => {
      if (path === favoritesGet) throw new Error('常用站点 GET 应经查询函数出队')
      if (path === favoritePath(3)) return Promise.reject(new Error('write failed'))
      throw new Error(`unexpected request ${path}`)
    })
    seedFavorites(client, { siteIds: [1] }, () => {
      getCalls += 1
      throw new Error('不应发生的刷新')
    })

    await expect(toggleSiteFavorite(client, 3, false)).rejects.toThrow('write failed')
    // 写失败不进入刷新：缓存保持原状、查询不进入错误态（可立即重试）。
    expect(getCalls).toBe(0)
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1] })
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('success')
  })

  it('keeps write success distinguishable when the post-write refresh fails', async () => {
    const client = createClient()
    const failedGet = deferred<SiteFavorites>()
    const retryGet = deferred<SiteFavorites>()
    let getCalls = 0
    const nextRefresh = () => {
      const next = [failedGet, retryGet][getCalls++]
      if (!next) throw new Error('多余的常用站点 GET')
      return next.promise
    }
    mocks.request.mockImplementation((path: string) => {
      if (path === favoritesGet) throw new Error('常用站点 GET 应经查询函数出队')
      if (path === favoritePath(2)) return Promise.resolve({ siteIds: [1, 2] })
      throw new Error(`unexpected request ${path}`)
    })
    seedFavorites(client, { siteIds: [1] }, nextRefresh)

    // 刷新 GET 先失败;写成功、刷新失败:函数不得当作写失败(避免诱导重复写),也不得伪造新数据。
    failedGet.reject(new Error('refresh failed'))
    await expect(toggleSiteFavorite(client, 2, true)).resolves.toBeUndefined()
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1] })
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('error')

    // 重试重取（页面错误行的路径）成功后恢复最新快照。
    retryGet.resolve({ siteIds: [1, 2] })
    await client.refetchQueries({ queryKey: siteFavoritesQueryKey, type: 'all' })
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2] })
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('success')
  })

  it('does not invalidate or refetch the paginated sites query', async () => {
    const client = createClient()
    const sitesKey = siteListQueryKey({ page: 2, pageSize: 50 })
    const pagedData = {
      sites: [
        {
          id: 1,
          name: 'site-1.example',
          url: 'https://site-1.example',
          category: null,
          icon_url: null,
          notes: null,
          is_active: true,
        },
      ],
      total: 30,
      page: 2,
      pageSize: 50,
    }
    const pageList = vi.fn(() => Promise.resolve(pagedData))
    client.getQueryCache().build(client, { queryKey: sitesKey, queryFn: pageList })
    client.setQueryData(sitesKey, pagedData)

    const refreshGet = deferred<SiteFavorites>()
    let getCalls = 0
    mocks.request.mockImplementation((path: string) => {
      if (path === favoritesGet) throw new Error('常用站点 GET 应经查询函数出队')
      if (path === favoritePath(2)) return Promise.resolve({ siteIds: [1, 2] })
      throw new Error(`unexpected request ${path}`)
    })
    seedFavorites(client, { siteIds: [1] }, () => {
      getCalls += 1
      return refreshGet.promise
    })

    refreshGet.resolve({ siteIds: [1, 2] })
    await toggleSiteFavorite(client, 2, true)

    // 星标切换只重取常用站点键：分页查询不重拉、不失效。
    expect(getCalls).toBe(1)
    expect(pageList).not.toHaveBeenCalled()
    expect(client.getQueryData(sitesKey)).toEqual(pagedData)
    expect(client.getQueryState(sitesKey)?.isInvalidated).toBe(false)
  })
})
