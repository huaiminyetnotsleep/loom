import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  ACCOUNTS_ALL_PAGE_SIZE,
  ACCOUNTS_ALL_STALE_TIME_MS,
  allAccountsQueryKey,
  useAccountAllAccounts,
} from '../use-account-all'

const mocks = vi.hoisted(() => ({
  options: undefined as Record<string, unknown> | undefined,
  listAccounts: vi.fn(),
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
// listAccounts 用替身拦截：页参数与结果在这里断言；accountsQueryKey 保持真实值。
vi.mock('@/api', () => ({
  accountsQueryKey: ['accounts'] as const,
  listAccounts: mocks.listAccounts,
}))

function Consumer({ enabled }: { enabled: boolean }) {
  useAccountAllAccounts({ enabled })
  return null
}

/** 读出 useQuery 替身捕获的最新 options；包一层函数避免属性收窄把类型压成 never。 */
function capturedQueryFn() {
  return mocks.options?.queryFn as
    ((context: { signal: AbortSignal }) => Promise<unknown>) | undefined
}

describe('useAccountAllAccounts', () => {
  it('caches the whole account list under the accounts prefix without pagination params', () => {
    mocks.options = undefined
    renderToStaticMarkup(<Consumer enabled />)

    expect(mocks.options).toMatchObject({ queryKey: ['accounts', 'all'] })
    expect(allAccountsQueryKey).toEqual(['accounts', 'all'])
  })

  it('honours enabled and keeps the cache fresh across repeated opens', () => {
    mocks.options = undefined
    renderToStaticMarkup(<Consumer enabled={false} />)

    expect(mocks.options).toMatchObject({
      enabled: false,
      staleTime: ACCOUNTS_ALL_STALE_TIME_MS,
      queryFn: expect.any(Function),
    })
  })

  it('requests every page at the max page size until the first total is covered', async () => {
    mocks.listAccounts.mockImplementation(async ({ page }: { page?: number }) => ({
      accounts: [{ id: ((page ?? 1) - 1) * ACCOUNTS_ALL_PAGE_SIZE + 1 }],
      total: ACCOUNTS_ALL_PAGE_SIZE + 1,
      page: page ?? 1,
      pageSize: ACCOUNTS_ALL_PAGE_SIZE,
    }))
    renderToStaticMarkup(<Consumer enabled />)

    const result = (await capturedQueryFn()!({ signal: new AbortController().signal })) as {
      rows: { id: number }[]
      total: number
    }

    expect(result.total).toBe(ACCOUNTS_ALL_PAGE_SIZE + 1)
    expect(result.rows).toHaveLength(2)
    expect(mocks.listAccounts).toHaveBeenCalledTimes(2)
    expect(mocks.listAccounts).toHaveBeenNthCalledWith(1, { page: 1, pageSize: 100 })
    expect(mocks.listAccounts).toHaveBeenNthCalledWith(2, { page: 2, pageSize: 100 })
  })
})
