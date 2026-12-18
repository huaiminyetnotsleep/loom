import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SITES_CARD_STALE_TIME_MS, cardSitesQueryKey, useSiteAllSites } from '../use-site-all'

const mocks = vi.hoisted(() => ({
  options: undefined as Record<string, unknown> | undefined,
  listSites: vi.fn(),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: Record<string, unknown>) => {
    mocks.options = options
    return { data: undefined }
  },
  useQueryClient: () => ({
    getQueryCache: () => ({ subscribe: () => () => {} }),
    getQueryState: () => undefined,
  }),
}))
// listSites 用替身拦截：queryFn 的信号透传在这里断言；sitesQueryKey 保持真实值。
vi.mock('@/api', () => ({ sitesQueryKey: ['sites'] as const, listSites: mocks.listSites }))

function Consumer({ filters, enabled }: { filters: object; enabled: boolean }) {
  useSiteAllSites({ filters, enabled })
  return null
}

/** 读出 useQuery 替身捕获的最新 options；包一层函数避免属性收窄把类型压成 never。 */
function capturedQueryFn() {
  return mocks.options?.queryFn as
    ((context: { signal: AbortSignal }) => Promise<unknown>) | undefined
}

describe('useSiteAllSites', () => {
  it('caches the whole filtered result under the sites prefix without pagination params', () => {
    mocks.options = undefined
    renderToStaticMarkup(<Consumer filters={{ category: '工具', q: 'nas' }} enabled />)

    expect(mocks.options).toMatchObject({
      queryKey: [...(['sites'] as const), 'card-all', { category: '工具', q: 'nas' }],
    })
    expect(cardSitesQueryKey({ q: 'nas' })).toEqual(['sites', 'card-all', { q: 'nas' }])
  })

  it('keeps the card cache fresh across short view switches and honours enabled', () => {
    mocks.options = undefined
    renderToStaticMarkup(<Consumer filters={{}} enabled={false} />)

    expect(mocks.options).toMatchObject({
      enabled: false,
      staleTime: SITES_CARD_STALE_TIME_MS,
      queryFn: expect.any(Function),
    })
  })

  it('uses a distinct cache entry when filters change', () => {
    expect(cardSitesQueryKey({ category: '工具' })).not.toEqual(
      cardSitesQueryKey({ category: '博客' }),
    )
    expect(cardSitesQueryKey({})).toEqual(cardSitesQueryKey({}))
  })

  it('threads React Query’s abort signal through to listSites', async () => {
    mocks.options = undefined
    mocks.listSites.mockResolvedValue({ sites: [], total: 0, page: 1, pageSize: 100 })
    renderToStaticMarkup(<Consumer filters={{ q: 'nas' }} enabled />)

    const controller = new AbortController()
    const queryFn = capturedQueryFn()
    expect(queryFn).toBeTypeOf('function')
    await queryFn!({ signal: controller.signal })

    expect(mocks.listSites).toHaveBeenCalledTimes(1)
    const [params, options] = mocks.listSites.mock.calls[0] as [
      Record<string, unknown>,
      { signal?: AbortSignal } | undefined,
    ]
    expect(params).toEqual({ q: 'nas', page: 1, pageSize: 100 })
    expect(options?.signal).toBe(controller.signal)
  })
})
