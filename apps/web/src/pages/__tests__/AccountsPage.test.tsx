import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import AccountsPage from '../AccountsPage'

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
}))

vi.mock('@/components/accounts/use-account-list', () => ({
  useAccountList: () => ({
    state: { tag: null, active: 'all', q: '', page: 2, pageSize: 50 },
    searchInput: '',
    setSearchInput: vi.fn(),
    setTag: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: mocks.query,
  }),
}))
vi.mock('@/components/accounts/AccountToolbar', () => ({ AccountToolbar: () => null }))

const account: AccountRow = {
  id: 1,
  name: 'GitHub 工作号',
  identifier: '007-Dev@example.com',
  email: null,
  tags: [],
  password_location: null,
  notes: null,
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
}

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
