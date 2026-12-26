import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import AccountsPage from '../AccountsPage'

interface CapturedSearchInputProps {
  id?: string
  type?: string
  value?: string
  maxLength?: number
  placeholder?: string
  className?: string
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
}

const mocks = vi.hoisted(() => ({
  searchInput: undefined as CapturedSearchInputProps | undefined,
  setSearchComposing: vi.fn<(composing: boolean) => void>(),
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    mocks.searchInput = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

// Popover 在 SSR 下不会展开，替身直接内联渲染内容，让真实工具栏能完整渲染到搜索框。
vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

vi.mock('@/components/accounts/use-account-list', () => ({
  useAccountList: () => ({
    state: { tag: null, site: null, email: null, active: 'all', q: '', page: 1, pageSize: 20 },
    searchInput: '',
    setSearchInput: vi.fn(),
    setSearchComposing: mocks.setSearchComposing,
    setTag: vi.fn(),
    setSite: vi.fn(),
    setEmail: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: {
      data: { accounts: [], total: 0, page: 1, pageSize: 20 },
      isError: false,
      isPending: false,
      isSuccess: true,
      isFetching: false,
      refetch: vi.fn(),
    },
  }),
}))

vi.mock('@/components/accounts/use-account-toolbar-options', () => ({
  useAccountToolbarOptions: () => ({
    tags: [],
    sites: [],
    emails: [],
    sitesLoaded: false,
    emailsLoaded: false,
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

vi.mock('@/lib/use-media-query', () => ({ useMediaQuery: () => false }))

// 列表与弹窗内容不是本用例的目标，替身保持页面结构并让真实工具栏完整渲染。
vi.mock('@/components/accounts/AccountTable', () => ({
  ACCOUNT_TABLE_COLUMNS: [],
  AccountTable: () => null,
}))
vi.mock('@/components/accounts/AccountCardList', () => ({ AccountCardList: () => null }))
vi.mock('@/components/accounts/AccountCardListSkeleton', () => ({
  AccountCardListSkeleton: () => null,
}))
vi.mock('@/components/accounts/AccountDetailSheet', () => ({ AccountDetailSheet: () => null }))
vi.mock('@/components/accounts/AccountFormDialog', () => ({ AccountFormDialog: () => null }))
vi.mock('@/components/accounts/AccountDeleteDialog', () => ({ AccountDeleteDialog: () => null }))
vi.mock('@/components/shared/Pagination', () => ({ Pagination: () => null }))
vi.mock('@/components/shared/ListFillSkeleton', () => ({ ListFillSkeleton: () => null }))

/** 通过函数读取替代赋值窄化后丢失的类型，拿到最近一次渲染的输入框 props。 */
function lastSearchInput() {
  return mocks.searchInput
}

describe('AccountsPage search composition wiring', () => {
  it('passes composition boundaries from the rendered search input through the toolbar to the list hook', () => {
    mocks.searchInput = undefined
    renderToStaticMarkup(<AccountsPage />)

    const input = lastSearchInput()
    expect(input?.id).toBe('account-search')
    input?.onCompositionStart?.()
    expect(mocks.setSearchComposing).toHaveBeenLastCalledWith(true)
    input?.onCompositionEnd?.()
    expect(mocks.setSearchComposing).toHaveBeenLastCalledWith(false)
  })
})
