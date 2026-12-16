import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountListQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  siteCategoriesQueryKey,
  siteFavoritesQueryKey,
  siteListQueryKey,
} from '@/api'
import { cardSitesQueryKey, SITES_CARD_STALE_TIME_MS } from '@/components/sites/use-site-all'
import type { SiteListDto } from '@loom/contracts/sites'
import { invalidateSiteCounts } from '../invalidate-site-counts'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))
// 只拦传输层：失效本身不该发起任何请求；站点列表的键构造与查询函数保持生产实现。
vi.mock('@/api/client', () => ({ request: mocks.request }))

const snapshot = (count: number): SiteListDto => ({
  sites: [
    {
      id: 1,
      name: 'site-1.example',
      url: 'https://site-1.example',
      category: null,
      icon_url: null,
      notes: null,
      is_active: true,
      account_count: count,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
})

/** 预置一份「刚取回」的站点列表查询：绑定生产查询函数走同一通道，dataUpdatedAt 为当下。 */
function seedFreshList(client: QueryClient, key: readonly unknown[], count = 1) {
  client
    .getQueryCache()
    .build(client, { queryKey: key, queryFn: () => Promise.resolve(snapshot(count)) })
  client.setQueryData(key, snapshot(count))
  return client.getQueryState(key)
}

beforeEach(() => {
  mocks.request.mockReset()
})

describe('invalidateSiteCounts', () => {
  it('marks every sites list cache stale across table pages and card-all filters without refetching', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const tablePlain = siteListQueryKey({ page: 1, pageSize: 20 })
    const tableFiltered = siteListQueryKey({
      q: 'git',
      category: '工作',
      active: true,
      page: 2,
      pageSize: 50,
    })
    // 账号表单的站点候选正订阅 card-all 的空筛选键；卡片视图按各自筛选挂别的键。
    const cardPlain = cardSitesQueryKey({})
    const cardFiltered = cardSitesQueryKey({ category: '工作', active: false })
    const keys = [tablePlain, tableFiltered, cardPlain, cardFiltered]
    keys.forEach((key) => seedFreshList(client, key))
    // 预置后各键本应新鲜（30 秒保鲜期内）：数量不刷新全靠显式失效。
    expect(keys.every((key) => client.getQueryState(key)?.isInvalidated === false)).toBe(true)

    await invalidateSiteCounts(client)

    for (const key of keys) {
      const state = client.getQueryState(key)
      expect(state?.isInvalidated).toBe(true)
      // 只标记不取数：账号页没有需要立即更新的站点订阅，回到站点页再重取。
      expect(state?.fetchStatus).toBe('idle')
      // 数据不动、不丢弃：等待重取期间旧数量仍可用于展示。
      expect(client.getQueryData(key)).toEqual(snapshot(1))
    }
    // 失效路径不发任何网络请求。
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it('leaves account caches and unrelated site caches (favorites, categories) untouched', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const untouched = [
      accountListQueryKey({ site: 3 }),
      accountSitesQueryKey,
      accountTagsQueryKey,
      siteFavoritesQueryKey,
      siteCategoriesQueryKey,
    ]
    untouched.forEach((key) => {
      client.getQueryCache().build(client, { queryKey: key, queryFn: () => Promise.resolve(null) })
      client.setQueryData(key, null)
    })

    await invalidateSiteCounts(client)

    // 账号列表、站点候选、标签候选由各入口原有的失效负责；星标与分类跟账号数无关。
    for (const key of untouched) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false)
      expect(client.getQueryState(key)?.fetchStatus).toBe('idle')
    }
  })

  it('makes a fresh snapshot refetch on next use, overriding the card stale time', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const cardPlain = cardSitesQueryKey({})
    let fetches = 0
    client.getQueryCache().build(client, {
      queryKey: cardPlain,
      queryFn: () => {
        fetches += 1
        return Promise.resolve(snapshot(2))
      },
    })
    client.setQueryData(cardPlain, snapshot(1))
    await invalidateSiteCounts(client)

    // fetchQuery 按新鲜度决定是否取数：失效后即使仍在 30 秒保鲜期内也重取 ——
    // 与「保存后立即返回站点页」时挂载查询走的是同一判据，数量恢复无需手动刷新。
    const data = await client.fetchQuery({
      queryKey: cardPlain,
      queryFn: () => {
        fetches += 1
        return Promise.resolve(snapshot(2))
      },
      staleTime: SITES_CARD_STALE_TIME_MS,
    })
    expect(fetches).toBe(1)
    expect(data).toEqual(snapshot(2))
    expect(client.getQueryState(cardPlain)?.isInvalidated).toBe(false)
  })

  it('resolves without waiting for or cancelling an in-flight list fetch', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const cardPlain = cardSitesQueryKey({})
    let release!: (value: SiteListDto) => void
    client.getQueryCache().build(client, {
      queryKey: cardPlain,
      queryFn: () =>
        new Promise<SiteListDto>((resolve) => {
          release = resolve
        }),
    })
    client.setQueryData(cardPlain, snapshot(1))
    // 模拟表单刚打开、整表候选仍在途的慢 GET：与生产走同一 Query.fetch 通道。
    const query = client.getQueryCache().find({ queryKey: cardPlain })
    if (!query) throw new Error('站点整表查询未建立')
    const inFlight = query.fetch()

    await invalidateSiteCounts(client)

    // 失效立即返回，不等慢 GET（删除弹窗等待失效不会因此延迟关窗），也不打断在途请求。
    expect(client.getQueryState(cardPlain)?.fetchStatus).toBe('fetching')
    release(snapshot(2))
    await expect(inFlight).resolves.toEqual(snapshot(2))
  })
})
