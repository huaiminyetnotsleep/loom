import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import AccountsPage from '../AccountsPage'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as
      | {
          accounts: AccountRow[]
          total: number
          page: number
          pageSize: number
        }
      | undefined,
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  },
  toolbar: undefined as Record<string, unknown> | undefined,
  mediaQuery: undefined as string | undefined,
  list: {
    setSearchInput: vi.fn(),
    setTag: vi.fn(),
    setActive: vi.fn(),
    clearFilters: vi.fn(),
  },
}))

vi.mock('@/components/accounts/use-account-list', () => ({
  useAccountList: () => ({
    state: { tag: null, active: 'all', q: '', page: 2, pageSize: 50 },
    searchInput: '',
    setSearchInput: mocks.list.setSearchInput,
    setTag: mocks.list.setTag,
    setActive: mocks.list.setActive,
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: mocks.list.clearFilters,
    query: mocks.query,
  }),
}))
vi.mock('@/components/accounts/AccountToolbar', () => ({
  AccountToolbar: (props: Record<string, unknown>) => {
    mocks.toolbar = props
    return null
  },
}))
// 替身记录页面订阅的断点，并按服务端语义返回不匹配。
vi.mock('@/lib/use-media-query', () => ({
  useMediaQuery: (query: string) => {
    mocks.mediaQuery = query
    return false
  },
}))

const account = makeAccount()

const oldData = {
  accounts: [account],
  total: 60,
  page: 2,
  pageSize: 50,
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AccountsPage />
    </QueryClientProvider>,
  )
}

describe('AccountsPage list states', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('hides cached rows when a list refresh fails', () => {
    mocks.query.isError = true
    const markup = renderPage()
    expect(markup).toContain('账号列表加载失败')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('007-Dev@example.com')
  })

  it('keeps rows hidden and marks busy while the next page is pending for global loading', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderPage()
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('007-Dev@example.com')
    expect(markup).not.toContain('没有符合条件的账号')
  })

  it('announces the total and renders the read-only table with pagination when ready', () => {
    const markup = renderPage()
    expect(markup).toContain('共 60 个账号')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('aria-label="账号列表分页"')
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 50 条')
  })

  it('renders row actions with the create entry living in the toolbar', () => {
    const markup = renderPage()

    expect(markup).toContain('aria-label="编辑 GitHub 工作号"')
    // 删除与「以此新建」收在每行的更多操作菜单里；确认对话框未打开时不渲染正文。
    expect(markup).toContain('aria-label="更多操作：GitHub 工作号"')
    expect(markup).not.toContain('确定删除')
    // 启停开关直接在状态列，启用中的行是 checked。
    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('aria-label="切换 GitHub 工作号 的启用状态"')
  })

  it('hides the pagination when the filtered list has no rows', () => {
    mocks.query.data = { accounts: [], total: 0, page: 1, pageSize: 50 }
    const markup = renderPage()

    expect(markup).toContain('还没有账号')
    expect(markup).not.toContain('账号列表分页')
  })
})

describe('AccountsPage responsive wiring', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
    mocks.toolbar = undefined
    mocks.mediaQuery = undefined
    vi.clearAllMocks()
  })

  it('watches the 64rem breakpoint that matches the lg utility', () => {
    renderPage()

    // 断点监听与 Tailwind 的 lg 用同一个单位，两侧视图切换不会出现半格宽的错位区间。
    expect(mocks.mediaQuery).toBe('(min-width: 64rem)')
  })

  it('mounts the card list below lg and the desktop table at lg and above', () => {
    const markup = renderPage()

    expect(markup).toContain('lg:hidden')
    expect(markup).toContain('hidden lg:block')
    // 两套视图都挂载，但隐藏的一方只是 display:none，不会抢焦点。
    expect(markup.match(/data-account-row="1"/g)).toHaveLength(2)
    expect(markup.match(/aria-label="编辑 GitHub 工作号"/g)).toHaveLength(2)
    expect(markup).toContain('md:grid-cols-2')
    expect(markup).toContain('overflow-x-auto')
  })

  it('gives the toolbar a handler that clears only the facet filters', () => {
    renderPage()

    expect(mocks.toolbar?.onClearFilters).toEqual(expect.any(Function))
    expect(mocks.toolbar?.createButtonRef).toBeDefined()

    const clearFacetFilters = mocks.toolbar?.onClearFilters as () => void
    clearFacetFilters()

    // 只清标签与状态（reducer 会带回第 1 页），保留正在输入的搜索词；不走整页 reset。
    expect(mocks.list.setTag).toHaveBeenCalledWith(null)
    expect(mocks.list.setActive).toHaveBeenCalledWith('all')
    expect(mocks.list.setSearchInput).not.toHaveBeenCalled()
    expect(mocks.list.clearFilters).not.toHaveBeenCalled()
  })
})
