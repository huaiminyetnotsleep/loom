import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import AccountsPage from '../AccountsPage'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'

const account = makeAccount()

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as
      { accounts: AccountRow[]; total: number; page: number; pageSize: number } | undefined,
    isError: false,
    isPending: false,
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  },
  listState: { tag: null, site: null, email: null, active: 'all', q: '', page: 1, pageSize: 20 },
  list: {
    setSearchInput: vi.fn(),
    setTag: vi.fn(),
    setSite: vi.fn(),
    setEmail: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
  },
  toolbar: undefined as { filterTriggerRef?: { current: HTMLButtonElement | null } } | undefined,
  table: undefined as { onEmailFilter?: (email: string) => void } | undefined,
  card: undefined as { onEmailFilter?: (email: string) => void } | undefined,
}))

vi.mock('@/components/accounts/use-account-list', () => ({
  useAccountList: () => ({
    state: mocks.listState,
    searchInput: '',
    setSearchInput: mocks.list.setSearchInput,
    setTag: mocks.list.setTag,
    setSite: mocks.list.setSite,
    setEmail: mocks.list.setEmail,
    setActive: mocks.list.setActive,
    setPage: mocks.list.setPage,
    setPageSize: mocks.list.setPageSize,
    clearFilters: mocks.list.clearFilters,
    query: mocks.query,
  }),
}))
vi.mock('@/components/accounts/use-account-toolbar-options', () => ({
  useAccountToolbarOptions: () => ({
    tags: [],
    sites: [],
    emails: [],
    sitesLoaded: true,
    emailsLoaded: true,
    tagsFailed: false,
    sitesFailed: false,
    emailsFailed: false,
    tagsRetrying: false,
    sitesRetrying: false,
    emailsRetrying: false,
    retryTags: vi.fn(),
    retrySites: vi.fn(),
    retryEmails: vi.fn(),
  }),
}))
vi.mock('@/components/accounts/use-account-toggle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/accounts/use-account-toggle')>()
  return {
    ...actual,
    useAccountToggle: () => ({ togglingIds: new Set<number>(), toggleActive: vi.fn() }),
  }
})
vi.mock('@/components/accounts/AccountToolbar', () => ({
  AccountToolbar: (props: { filterTriggerRef?: { current: HTMLButtonElement | null } }) => {
    mocks.toolbar = props
    return <div data-stub="account-toolbar" />
  },
}))
vi.mock('@/components/accounts/AccountTable', () => ({
  AccountTable: (props: { onEmailFilter?: (email: string) => void }) => {
    mocks.table = props
    return <div data-stub="account-table" />
  },
  ACCOUNT_TABLE_COLUMNS: [],
}))
vi.mock('@/components/accounts/AccountCardList', () => ({
  AccountCardList: (props: { onEmailFilter?: (email: string) => void }) => {
    mocks.card = props
    return <div data-stub="account-cards" />
  },
}))
vi.mock('@/components/accounts/AccountCardListSkeleton', () => ({
  AccountCardListSkeleton: () => null,
}))
vi.mock('@/components/accounts/AccountDetailSheet', () => ({
  AccountDetailSheet: () => null,
}))
vi.mock('@/components/accounts/AccountFormDialog', () => ({ AccountFormDialog: () => null }))
vi.mock('@/components/accounts/AccountDeleteDialog', () => ({ AccountDeleteDialog: () => null }))
vi.mock('@/lib/use-media-query', () => ({ useMediaQuery: () => false }))

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AccountsPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.query.data = { accounts: [account], total: 1, page: 1, pageSize: 20 }
  mocks.toolbar = undefined
  mocks.table = undefined
  mocks.card = undefined
  for (const handler of Object.values(mocks.list)) handler.mockClear()
})

// 本用例 mock 了表格与卡片组件，直接调用它们收到的 onEmailFilter：验证的是 AccountsPage
// 把回调接到 setEmail 与常驻筛选按钮焦点上的页面接线。真实的 AccountCardList 目前没有
// 邮箱筛选入口，不要把它当作卡片上存在该操作入口的依据。
describe('AccountsPage email filter wiring', () => {
  it('wires mocked table and card onEmailFilter callbacks to setEmail and the persistent filter button', () => {
    renderPage()
    const filterButton = {
      isConnected: true,
      getClientRects: () => [{ length: 1 }],
      focus: vi.fn(),
    }
    mocks.toolbar!.filterTriggerRef!.current = filterButton as unknown as HTMLButtonElement

    mocks.table?.onEmailFilter?.('dev@example.com')
    expect(mocks.list.setEmail).toHaveBeenCalledWith('dev@example.com')
    expect(filterButton.focus).toHaveBeenCalledTimes(1)

    filterButton.focus.mockClear()
    mocks.card?.onEmailFilter?.('other@example.com')
    expect(mocks.list.setEmail).toHaveBeenCalledWith('other@example.com')
    expect(filterButton.focus).toHaveBeenCalledTimes(1)
  })
})
