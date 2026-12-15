import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useSiteFavorites } from '../use-site-favorites'

const mocks = vi.hoisted(() => ({
  options: undefined as Record<string, unknown> | undefined,
  listSiteFavorites: vi.fn(),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: Record<string, unknown>) => {
    mocks.options = options
    return { data: undefined }
  },
}))
// listSiteFavorites 用替身拦截：缓存键与 queryFn 的接线在这里断言。
vi.mock('@/api', () => ({
  siteFavoritesQueryKey: ['site-favorites'] as const,
  listSiteFavorites: mocks.listSiteFavorites,
}))

function Consumer() {
  useSiteFavorites()
  return null
}

describe('useSiteFavorites', () => {
  it('caches favorites under the dedicated key without touching the sites list', () => {
    mocks.options = undefined
    renderToStaticMarkup(<Consumer />)

    expect(mocks.options).toMatchObject({
      queryKey: ['site-favorites'],
      queryFn: expect.any(Function),
    })
  })

  it('resolves favorites through listSiteFavorites', async () => {
    mocks.listSiteFavorites.mockResolvedValue({ siteIds: [1, 2] })
    const queryFn = mocks.options?.queryFn as () => Promise<unknown>

    await expect(queryFn()).resolves.toEqual({ siteIds: [1, 2] })
    expect(mocks.listSiteFavorites).toHaveBeenCalledTimes(1)
  })
})
