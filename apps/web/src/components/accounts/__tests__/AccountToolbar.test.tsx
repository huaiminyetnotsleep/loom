import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { accountTagsQueryKey } from '@/api'
import { AccountToolbar } from '../AccountToolbar'

interface CapturedQueryOptions {
  queryKey: readonly unknown[]
  queryFn: () => Promise<unknown>
}

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  options: undefined as CapturedQueryOptions | undefined,
  result: { data: undefined } as unknown,
}))
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: (options: CapturedQueryOptions) => {
    mocks.options = options
    return mocks.result
  },
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  request: mocks.request,
}))

function renderToolbar(searchInput = '', tag: string | null = null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AccountToolbar
        searchInput={searchInput}
        onSearchChange={vi.fn()}
        tag={tag}
        onTagChange={vi.fn()}
        active="all"
        onActiveChange={vi.fn()}
        onCreate={vi.fn()}
      />
    </QueryClientProvider>,
  )
}

describe('AccountToolbar controls', () => {
  it('exposes accessible names for search, tag and status controls', () => {
    const markup = renderToolbar()

    expect(markup).toContain('for="account-search"')
    expect(markup).toContain('搜索名称、登录账号、邮箱或备注')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('[&amp;&gt;span]:min-w-0 [&amp;&gt;span]:truncate')
    // 下拉选项挂在 Portal 里，静态标记看不到。
    expect(markup).not.toContain('全部标签')
  })

  it('shows the clear-search action only when there is input', () => {
    const empty = renderToolbar()
    const filled = renderToolbar('github')

    expect(empty).not.toContain('aria-label="清除搜索"')
    expect(filled).toContain('aria-label="清除搜索"')
  })

  it('renders the create entry in the toolbar', () => {
    const markup = renderToolbar()

    expect(markup).toContain('新建账号')
    expect(markup).not.toContain('>添加')
  })
})

describe('AccountToolbar tag source', () => {
  it('queries the account-specific full tag list', async () => {
    mocks.result = { data: { tags: [{ name: 'work', count: 2 }] } }
    mocks.request.mockResolvedValue({ tags: [{ name: 'work', count: 2 }] })
    renderToolbar()

    expect(mocks.options).toBeDefined()
    expect(mocks.options?.queryKey).toEqual(accountTagsQueryKey)
    await expect(mocks.options?.queryFn()).resolves.toEqual({
      tags: [{ name: 'work', count: 2 }],
    })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/tags')
  })

  it('offers a retry when the tag list fails to load', () => {
    mocks.result = { data: undefined, isError: true, refetch: vi.fn() }
    const markup = renderToolbar()

    expect(markup).toContain('标签列表加载失败')
    expect(markup).toContain('重试')
  })
})
