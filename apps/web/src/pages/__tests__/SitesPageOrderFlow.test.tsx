import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteFavorites } from '@/api'
import { siteFavoritesQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import SitesPage from '../SitesPage'

const mocks = vi.hoisted(() => ({
  listSiteFavorites: vi.fn(),
  reorderSiteFavorites: vi.fn(),
  listAccounts: vi.fn(),
  updateSite: vi.fn(),
  addSiteFavorite: vi.fn(),
  removeSiteFavorite: vi.fn(),
  toasts: {
    saved: vi.fn(),
    refreshFailed: vi.fn(),
    failed: vi.fn(),
    conflicted: vi.fn(),
    favorited: vi.fn(),
    unfavorited: vi.fn(),
    favoriteFailed: vi.fn(),
    toggled: vi.fn(),
    toggleFailed: vi.fn(),
  },
  groups: undefined as
    | {
        onReorderFavorites?: (nextIds: number[], expectedIds: number[]) => void
        favoriteDisabled?: boolean
        favoriteDisplayIds?: readonly number[]
      }
    | undefined,
}))

// 只拦截传输层封装：保存流程经真实 QueryClient 缓存与失效重取驱动。
vi.mock('@/api', () => ({
  siteCategoriesQueryKey: ['site-categories'] as const,
  siteListQueryKey: () => ['sites', {}] as const,
  sitesQueryKey: ['sites'] as const,
  siteFavoritesQueryKey: ['site-favorites'] as const,
  // 账号清单弹窗的缓存键与请求：本流程不打开弹窗，只要 mock 提供符号即可。
  accountListQueryKey: (params: unknown) => ['accounts', params] as const,
  listAccounts: mocks.listAccounts,
  listSiteFavorites: mocks.listSiteFavorites,
  reorderSiteFavorites: mocks.reorderSiteFavorites,
  updateSite: mocks.updateSite,
  addSiteFavorite: mocks.addSiteFavorite,
  removeSiteFavorite: mocks.removeSiteFavorite,
}))

vi.mock('@/components/sites/site-toast', () => ({
  notifySiteToggled: mocks.toasts.toggled,
  notifySiteToggleFailed: mocks.toasts.toggleFailed,
  notifySiteFavorited: mocks.toasts.favorited,
  notifySiteUnfavorited: mocks.toasts.unfavorited,
  notifySiteFavoriteFailed: mocks.toasts.favoriteFailed,
  notifyFavoriteOrderSaved: mocks.toasts.saved,
  notifyFavoriteOrderRefreshFailed: mocks.toasts.refreshFailed,
  notifyFavoriteOrderFailed: mocks.toasts.failed,
  notifyFavoriteOrderConflicted: mocks.toasts.conflicted,
}))

// 常用分组用替身捕获页面 props：onReorderFavorites 用来驱动保存流程。
vi.mock('@/components/sites/SiteCategoryGroups', () => ({
  SiteCategoryGroups: (props: {
    onReorderFavorites?: (nextIds: number[], expectedIds: number[]) => void
    favoriteDisabled?: boolean
    favoriteDisplayIds?: readonly number[]
  }) => {
    mocks.groups = props
    return null
  },
}))
vi.mock('@/components/sites/SiteToolbar', () => ({ SiteToolbar: () => null }))
vi.mock('@/components/sites/SiteFormDialog', () => ({ SiteFormDialog: () => null }))
vi.mock('@/components/sites/SiteDeleteDialog', () => ({ SiteDeleteDialog: () => null }))
vi.mock('@/components/shared/NotesDialog', () => ({ NotesDialog: () => null }))
vi.mock('@/lib/use-media-query', () => ({ useMediaQuery: () => false }))
vi.mock('@/components/sites/use-site-view', () => ({
  useSiteView: () => ({ view: 'card', selectView: vi.fn() }),
}))
// 列表查询用替身：保存流程只依赖常用站点键，不触达站点列表。
vi.mock('@/components/sites/use-site-list', () => ({
  useSiteList: () => ({
    state: { category: null, active: 'all', q: '', page: 1, pageSize: 20 },
    searchInput: '',
    setSearchInput: vi.fn(),
    setCategory: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: { data: undefined, isPending: false, isError: false, refetch: vi.fn() },
  }),
}))
vi.mock('@/components/sites/use-site-all', () => ({
  useSiteAllSites: () => ({
    data: {
      sites: [
        { id: 1, name: 'site-1.example', url: 'https://site-1.example' },
        { id: 2, name: 'site-2.example', url: 'https://site-2.example' },
        { id: 3, name: 'site-3.example', url: 'https://site-3.example' },
      ],
      total: 3,
      page: 1,
      pageSize: 100,
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock('@/components/sites/use-site-favorites', () => ({
  useSiteFavorites: () => ({
    data: { siteIds: [1, 2] },
    isPending: false,
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  }),
}))
vi.mock('@/components/sites/use-site-toolbar-options', () => ({
  useSiteToolbarOptions: () => ({
    categories: [],
    categoriesFailed: false,
    categoriesRetrying: false,
    retryCategories: vi.fn(),
  }),
}))

/** 可控 promise：手动决定校准/重试 GET 的返回时机。 */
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

/** 等待一个宏任务边界，让失效重取、mutation 结算等异步链走完。 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** 预置已就绪的常用站点查询：失效重取按序出队可控 GET（队列为空即报错）。 */
function seedFavorites(client: QueryClient, gets: Array<Promise<SiteFavorites>>) {
  client.getQueryCache().build(client, {
    queryKey: siteFavoritesQueryKey,
    queryFn: () => {
      const next = gets.shift()
      if (!next) return Promise.reject(new Error('多余的常用站点 GET'))
      return next
    },
  })
  client.setQueryData(siteFavoritesQueryKey, { siteIds: [1, 2] })
}

function renderPage(client: QueryClient) {
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SitesPage />
    </QueryClientProvider>,
  )
}

function reorder(nextIds: number[], expectedIds: number[]) {
  const handler = mocks.groups?.onReorderFavorites
  if (typeof handler !== 'function') throw new Error('onReorderFavorites 未捕获')
  handler(nextIds, expectedIds)
}

beforeEach(() => {
  // reset 而非 clear：抹掉按次入队的 once 实现，避免跨测试泄漏。
  vi.resetAllMocks()
  mocks.groups = undefined
})

describe('SitesPage favorite order flow', () => {
  it('notifies the conflict immediately on PUT rejection and still calibrates from the server', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const calibrationGet = deferred<SiteFavorites>()
    seedFavorites(client, [calibrationGet.promise])
    renderPage(client)
    mocks.reorderSiteFavorites.mockRejectedValueOnce(new ApiError(409, 'favorite_conflict'))

    reorder([2, 1], [1, 2])
    await flush()

    // PUT 按发起顺序携带并发保护参数；冲突提示不等校准 GET 返回，且只提示一次。
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledWith([1, 2], [2, 1])
    expect(mocks.toasts.conflicted).toHaveBeenCalledTimes(1)
    expect(mocks.toasts.failed).not.toHaveBeenCalled()
    expect(mocks.toasts.saved).not.toHaveBeenCalled()
    expect(mocks.toasts.refreshFailed).not.toHaveBeenCalled()

    // 校准完成后以服务器最新顺序为准；不产生第二次写、不补发提示。
    calibrationGet.resolve({ siteIds: [1, 2, 3] })
    await flush()
    expect(mocks.toasts.conflicted).toHaveBeenCalledTimes(1)
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2, 3] })
  })

  it('reports the write failure once with its reason and still calibrates from the server', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const calibrationGet = deferred<SiteFavorites>()
    seedFavorites(client, [calibrationGet.promise])
    renderPage(client)
    mocks.reorderSiteFavorites.mockRejectedValueOnce(new ApiError(500, 'request_failed'))

    reorder([2, 1], [1, 2])
    await flush()

    // 非冲突写失败走失败提示，同样先于校准完成。
    expect(mocks.toasts.failed).toHaveBeenCalledTimes(1)
    expect(mocks.toasts.failed).toHaveBeenCalledWith(expect.any(String))
    expect(mocks.toasts.conflicted).not.toHaveBeenCalled()

    calibrationGet.resolve({ siteIds: [1, 2] })
    await flush()
    expect(mocks.toasts.failed).toHaveBeenCalledTimes(1)
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2] })
  })

  it('reports saved-but-refresh-failed and keeps the query retryable without a second write', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const failedGet = deferred<SiteFavorites>()
    const retryGet = deferred<SiteFavorites>()
    seedFavorites(client, [failedGet.promise, retryGet.promise])
    renderPage(client)
    mocks.reorderSiteFavorites.mockResolvedValueOnce({ siteIds: [2, 1] })

    reorder([2, 1], [1, 2])
    await flush()
    // 写成功、校准 GET 失败：区分「已保存但刷新失败」，不当作保存失败。
    failedGet.reject(new Error('refresh failed'))
    await flush()
    expect(mocks.toasts.refreshFailed).toHaveBeenCalledTimes(1)
    expect(mocks.toasts.saved).not.toHaveBeenCalled()
    expect(mocks.toasts.failed).not.toHaveBeenCalled()
    expect(mocks.toasts.conflicted).not.toHaveBeenCalled()
    // 查询保持真实错误态、缓存未被写请求快照覆盖（临时顺序由页面状态承载）。
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('error')
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [1, 2] })

    // 只读重试成功：没有第二次 PUT，错误态解除，数据以服务端为准；不补发提示。
    retryGet.resolve({ siteIds: [2, 1, 3] })
    await client.refetchQueries({ queryKey: siteFavoritesQueryKey, type: 'all' })
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(client.getQueryState(siteFavoritesQueryKey)?.status).toBe('success')
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [2, 1, 3] })
    expect(mocks.toasts.refreshFailed).toHaveBeenCalledTimes(1)
  })

  it('reports a plain save when the write and the calibration refresh both succeed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    seedFavorites(client, [Promise.resolve({ siteIds: [2, 1] })])
    renderPage(client)
    mocks.reorderSiteFavorites.mockResolvedValueOnce({ siteIds: [2, 1] })

    reorder([2, 1], [1, 2])
    await flush()
    await flush()

    expect(mocks.toasts.saved).toHaveBeenCalledTimes(1)
    expect(mocks.toasts.refreshFailed).not.toHaveBeenCalled()
    expect(mocks.toasts.failed).not.toHaveBeenCalled()
    expect(mocks.toasts.conflicted).not.toHaveBeenCalled()
    expect(mocks.reorderSiteFavorites).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(siteFavoritesQueryKey)).toEqual({ siteIds: [2, 1] })
  })
})
