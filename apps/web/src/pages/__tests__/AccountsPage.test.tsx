import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountRow } from '@/api'
import { TABLE_FILL_PAGE_CLASS, TABLE_FILL_SLOT_CLASS } from '@/components/shared/list-layout'
import AccountsPage from '../AccountsPage'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'

interface RetryController {
  retrying: boolean
  showError: boolean
  retry: () => void
}

interface ToolbarOptionsMock {
  tags: { name: string; count: number }[]
  sites: { id: number; name: string; count: number }[]
  emails: { email: string; count: number }[]
  sitesLoaded: boolean
  emailsLoaded: boolean
  tagsFailed: boolean
  sitesFailed: boolean
  emailsFailed: boolean
  tagsRetrying: boolean
  sitesRetrying: boolean
  emailsRetrying: boolean
  retryTags: ReturnType<typeof vi.fn>
  retrySites: ReturnType<typeof vi.fn>
  retryEmails: ReturnType<typeof vi.fn>
}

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
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  },
  toolbarOptions: undefined as unknown as ToolbarOptionsMock,
  toolbar: undefined as Record<string, unknown> | undefined,
  mediaQuery: undefined as string | undefined,
  listState: { tag: null, site: null, email: null, active: 'all', q: '', page: 2, pageSize: 20 },
  list: {
    setSearchInput: vi.fn(),
    setSearchComposing: vi.fn(),
    setTag: vi.fn(),
    setSite: vi.fn(),
    setEmail: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
  },
  errorStates: [] as {
    variant?: string
    title?: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
    className?: string
  }[],
  retryCalls: [] as { query: unknown; scope: unknown }[],
  retryOverride: undefined as ((query: { refetch: unknown }) => RetryController) | undefined,
  detailProps: undefined as
    | {
        onEmailFilter?: (email: string) => void
        onEdit?: (account: AccountRow) => void
        onCreateFrom?: (account: AccountRow) => void
        onDelete?: (account: AccountRow) => void
        onCloseAutoFocus?: (event: Event) => void
      }
    | undefined,
  dialogFocus: undefined as
    | {
        captureOpener: ReturnType<typeof vi.fn>
        redirectDetailFocus: ReturnType<typeof vi.fn>
        closeFocusHandler: (layer: 'detail' | 'form' | 'delete') => (event: Event) => void
      }
    | undefined,
}))

function resetToolbarOptions(): ToolbarOptionsMock {
  return {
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
  }
}

vi.mock('@/components/accounts/use-account-list', () => ({
  useAccountList: () => ({
    state: mocks.listState,
    searchInput: '',
    setSearchInput: mocks.list.setSearchInput,
    setSearchComposing: mocks.list.setSearchComposing,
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
  useAccountToolbarOptions: () => mocks.toolbarOptions,
}))
vi.mock('@/components/accounts/AccountToolbar', () => ({
  AccountToolbar: (props: Record<string, unknown>) => {
    mocks.toolbar = props
    return <div data-stub="account-toolbar">TOOLBAR</div>
  },
}))
vi.mock('@/components/shared/use-query-retry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-query-retry')>()
  return {
    ...actual,
    useQueryRetry: (query: Parameters<typeof actual.useQueryRetry>[0], scope?: unknown) => {
      mocks.retryCalls.push({ query, scope })
      return mocks.retryOverride ? mocks.retryOverride(query) : actual.useQueryRetry(query, scope)
    },
  }
})
vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: {
    variant?: string
    title: string
    description?: string
    onRetry: () => void
    retrying?: boolean
    className?: string
  }) => {
    mocks.errorStates.push(props)
    return (
      <div
        data-stub="query-error-state"
        data-variant={props.variant ?? 'block'}
        data-retrying={String(props.retrying ?? false)}
        className={props.className}
      >
        <span role="alert">{props.title}</span>
        {props.description && <span>{props.description}</span>}
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))
vi.mock('@/components/accounts/AccountDetailSheet', () => ({
  AccountDetailSheet: (props: {
    onEmailFilter?: (email: string) => void
    onEdit?: (account: AccountRow) => void
    onCreateFrom?: (account: AccountRow) => void
    onDelete?: (account: AccountRow) => void
    onCloseAutoFocus?: (event: Event) => void
  }) => {
    mocks.detailProps = props
    return null
  },
}))
vi.mock('@/components/accounts/AccountFormDialog', () => ({ AccountFormDialog: () => null }))
vi.mock('@/components/accounts/AccountDeleteDialog', () => ({ AccountDeleteDialog: () => null }))
vi.mock('@/components/shared/use-dialog-focus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-dialog-focus')>()
  return {
    ...actual,
    useDetailDialogFocus: (
      ...args: Parameters<typeof actual.useDetailDialogFocus>
    ): ReturnType<typeof actual.useDetailDialogFocus> => {
      const result = actual.useDetailDialogFocus(...args)
      const captureOpener = vi.fn(result.captureOpener)
      const redirectDetailFocus = vi.fn(result.redirectDetailFocus)
      mocks.dialogFocus = {
        captureOpener,
        redirectDetailFocus,
        closeFocusHandler: result.closeFocusHandler,
      }
      return { ...result, captureOpener, redirectDetailFocus }
    },
  }
})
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
  pageSize: 20,
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AccountsPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.query.data = oldData
  mocks.query.isError = false
  mocks.query.isPending = false
  mocks.query.isSuccess = true
  mocks.query.isFetching = false
  mocks.query.refetch.mockReset()
  mocks.query.refetch.mockReturnValue(undefined)
  mocks.toolbarOptions = resetToolbarOptions()
  mocks.toolbar = undefined
  mocks.mediaQuery = undefined
  mocks.listState = {
    tag: null,
    site: null,
    email: null,
    active: 'all',
    q: '',
    page: 2,
    pageSize: 20,
  }
  for (const handler of Object.values(mocks.list)) handler.mockClear()
  mocks.errorStates = []
  mocks.retryCalls = []
  mocks.retryOverride = undefined
  mocks.detailProps = undefined
  mocks.dialogFocus = undefined
})

describe('AccountsPage list states', () => {
  it('hides cached rows when a list refresh fails and shows a retryable block', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    const markup = renderPage()

    expect(markup).toContain('账号列表加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('007-Dev@example.com')
    expect(markup).toContain('TOOLBAR')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('还没有账号')
    expect(markup).not.toContain('没有符合条件的账号')
    expect(markup).not.toContain('账号列表分页')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '账号列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
  })

  it('keeps rows hidden behind a skeleton while the next page is pending', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    const markup = renderPage()

    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="skeleton"')
    expect(markup).not.toContain('007-Dev@example.com')
    expect(markup).not.toContain('没有符合条件的账号')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('announces the total and renders the read-only table with pagination when ready', () => {
    const markup = renderPage()

    expect(markup).toContain('共 60 个账号')
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('aria-label="账号列表分页"')
    expect(markup).toContain('第 2 / 3 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 20 条')
    expect(mocks.errorStates).toHaveLength(0)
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

  it('shows the empty state without pagination when there are no accounts', () => {
    mocks.query.data = { accounts: [], total: 0, page: 1, pageSize: 20 }
    const markup = renderPage()

    expect(markup).toContain('还没有账号')
    expect(markup).not.toContain('没有符合条件的账号')
    expect(markup).not.toContain('账号列表分页')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('distinguishes a filtered empty list from a load failure', () => {
    mocks.query.data = { accounts: [], total: 0, page: 1, pageSize: 20 }
    mocks.listState = { ...mocks.listState, q: 'missing' }
    const markup = renderPage()

    expect(markup).toContain('没有符合条件的账号')
    expect(markup).not.toContain('还没有账号')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('passes the toolbar candidate data and loaded flags from the toolbar options hook', () => {
    mocks.toolbarOptions.tags = [{ name: 'work', count: 2 }]
    mocks.toolbarOptions.sites = [{ id: 11, name: 'GitHub', count: 3 }]
    mocks.toolbarOptions.emails = [{ email: 'Dev@Example.com', count: 1 }]
    mocks.toolbarOptions.sitesLoaded = true
    mocks.toolbarOptions.emailsLoaded = true
    const markup = renderPage()

    expect(markup).not.toContain('data-stub="query-error-state"')
    expect(mocks.toolbar).toMatchObject({
      tags: [{ name: 'work', count: 2 }],
      sites: [{ id: 11, name: 'GitHub', count: 3 }],
      emails: [{ email: 'Dev@Example.com', count: 1 }],
      sitesLoaded: true,
      emailsLoaded: true,
    })
  })
})

describe('AccountsPage fill layout', () => {
  it('applies the fill layout while rows are ready and mirrors content with skeletons while loading', () => {
    expect(renderPage()).toContain(TABLE_FILL_PAGE_CLASS)

    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    const loading = renderPage()
    expect(loading).toContain(TABLE_FILL_PAGE_CLASS)
    expect(loading).toContain('data-slot="skeleton"')
    // 结构与真实内容对应：填满槽位里是表格骨架框架，其后是分页占位；不再是空白占位块。
    const slotAt = loading.indexOf(TABLE_FILL_SLOT_CLASS)
    const frameAt = loading.indexOf('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
    // 卡片骨架在前且自带 aria-hidden，按分页骨架自身的根类名定位。
    const pagerAt = loading.indexOf('mt-4 flex h-9 shrink-0')
    expect(slotAt).toBeGreaterThan(-1)
    expect(frameAt).toBeGreaterThan(slotAt)
    expect(pagerAt).toBeGreaterThan(frameAt)
    expect(loading).not.toContain('min-h-64')
  })

  it('does not apply the fill layout on error', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    expect(renderPage()).not.toContain(TABLE_FILL_PAGE_CLASS)
  })

  it('keeps a compact candidate bar above the skeleton without dropping the fill layout', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.tagsFailed = true
    const markup = renderPage()

    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).toContain('data-slot="skeleton"')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签筛选加载失败。',
      className: expect.stringContaining('mb-4'),
    })
    const errorAt = markup.indexOf('data-stub="query-error-state"')
    const skeletonAt = markup.indexOf('data-slot="skeleton"')
    expect(errorAt).toBeGreaterThan(-1)
    expect(skeletonAt).toBeGreaterThan(errorAt)
  })
})

describe('AccountsPage candidate error states', () => {
  const combos: {
    flags: [boolean, boolean, boolean]
    title: string
  }[] = [
    { flags: [true, false, false], title: '标签筛选加载失败。' },
    { flags: [false, true, false], title: '站点筛选加载失败。' },
    { flags: [false, false, true], title: '邮箱筛选加载失败。' },
    { flags: [true, true, false], title: '标签与站点筛选加载失败。' },
    { flags: [true, false, true], title: '标签与邮箱筛选加载失败。' },
    { flags: [false, true, true], title: '站点与邮箱筛选加载失败。' },
    { flags: [true, true, true], title: '标签、站点与邮箱筛选加载失败。' },
  ]

  for (const { flags, title } of combos) {
    it(`shows one compact bar with the failed items while the list stays usable: ${title}`, () => {
      const [tagsFailed, sitesFailed, emailsFailed] = flags
      mocks.toolbarOptions.tagsFailed = tagsFailed
      mocks.toolbarOptions.sitesFailed = sitesFailed
      mocks.toolbarOptions.emailsFailed = emailsFailed
      const markup = renderPage()

      expect(mocks.errorStates).toHaveLength(1)
      expect(mocks.errorStates[0]).toMatchObject({
        variant: 'compact',
        title,
        retrying: false,
        className: expect.stringContaining('mb-4'),
      })
      expect(markup).toContain('TOOLBAR')
      expect(markup).toContain('007-Dev@example.com')
      expect(markup).toContain('账号列表分页')
      expect(markup).not.toContain('账号列表加载失败')
      const toolbarAt = markup.indexOf('data-stub="account-toolbar"')
      const errorAt = markup.indexOf('data-stub="query-error-state"')
      const tableAt = markup.indexOf('<table')
      expect(toolbarAt).toBeGreaterThan(-1)
      expect(errorAt).toBeGreaterThan(toolbarAt)
      expect(tableAt).toBeGreaterThan(errorAt)
    })
  }

  it('shows only the list block when the list and all candidates fail', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.sitesFailed = true
    mocks.toolbarOptions.emailsFailed = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '账号列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).not.toContain('筛选加载失败')
    expect(markup).not.toContain('007-Dev@example.com')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('还没有账号')
    expect(markup).not.toContain('账号列表分页')
    expect(markup).toContain('TOOLBAR')
  })

  it('falls back to the compact bar when the list recovers while some candidates still fail', () => {
    mocks.query.isError = false
    mocks.query.isSuccess = true
    mocks.toolbarOptions.sitesFailed = true
    mocks.toolbarOptions.emailsFailed = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '站点与邮箱筛选加载失败。',
      retrying: false,
    })
    expect(markup).toContain('007-Dev@example.com')
    expect(markup).toContain('账号列表分页')
    expect(markup).not.toContain('账号列表加载失败')
  })

  it('keeps the compact bar visible with retrying feedback during a no-cache candidate retry', () => {
    // 无缓存初次失败重试时 isError 已变 false，但 showError 仍为 true 且正在重试。
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.tagsRetrying = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签筛选加载失败。',
      retrying: true,
    })
    expect(markup).toContain('007-Dev@example.com')
  })

  it('keeps the list block visible with retrying feedback while every failed item is in flight', () => {
    mocks.query.isError = false
    mocks.query.isSuccess = false
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.tagsRetrying = true
    mocks.retryOverride = (query) => {
      if (query === mocks.query) return { retrying: true, showError: true, retry: vi.fn() }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '账号列表加载失败。',
      retrying: true,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).not.toContain('标签筛选加载失败')
  })

  it('allows retrying a newly failed item while another failed item is already retrying', () => {
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.tagsRetrying = true
    mocks.toolbarOptions.sitesFailed = true
    mocks.toolbarOptions.sitesRetrying = true
    mocks.toolbarOptions.emailsFailed = true
    mocks.toolbarOptions.emailsRetrying = false
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签、站点与邮箱筛选加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retryEmails).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryTags).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retrySites).not.toHaveBeenCalled()
  })

  it('allows retrying a newly failed list while candidate retries are in flight', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.tagsRetrying = true
    const retryList = vi.fn()
    mocks.retryOverride = (query) => {
      if (query === mocks.query) return { retrying: false, showError: true, retry: retryList }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '账号列表加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(retryList).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryTags).not.toHaveBeenCalled()
  })

  it('does not treat background fetching as a manual retry in progress', () => {
    mocks.query.isFetching = true
    mocks.query.isError = true
    mocks.query.isSuccess = false
    renderPage()

    expect(mocks.errorStates[0]?.retrying).toBe(false)
  })
})

describe('AccountsPage error retry wiring', () => {
  it('scopes the list retry to the current query state changes', () => {
    renderPage()
    const listScope = mocks.retryCalls.find((call) => call.query === mocks.query)?.scope
    expect(listScope).toBe(mocks.listState)

    // 翻页/换筛选后条件对象变化，旧范围的重试收尾不会影响新范围。
    const nextState = { ...mocks.listState, page: 3 }
    mocks.listState = nextState
    renderPage()
    const nextScope = mocks.retryCalls.filter((call) => call.query === mocks.query).at(-1)?.scope
    expect(nextScope).toBe(nextState)
    expect(nextScope).not.toBe(listScope)
  })

  it('retries only the failed list from the list block and ignores rapid duplicate triggers', async () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    const markup = renderPage()
    expect(mocks.errorStates).toHaveLength(1)
    expect(markup).toContain('账号列表加载失败')
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.toolbarOptions.retryTags).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retrySites).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retryEmails).not.toHaveBeenCalled()

    // 第一轮结束后仍失败可再次重试，健康项仍不重发。
    await flush()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retryTags).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retrySites).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retryEmails).not.toHaveBeenCalled()
  })

  it('retries the failed list and candidates once from the list block', async () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.sitesFailed = true
    mocks.toolbarOptions.emailsFailed = true
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.toolbarOptions.retryTags).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retrySites).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryEmails).toHaveBeenCalledTimes(1)

    await flush()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retryTags).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retrySites).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retryEmails).toHaveBeenCalledTimes(2)
  })

  it('retries only failed candidates from the compact bar without refetching the healthy list', async () => {
    mocks.toolbarOptions.tagsFailed = true
    mocks.toolbarOptions.emailsFailed = true
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    expect(mocks.toolbarOptions.retryTags).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryEmails).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retrySites).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()

    await flush()
    retry?.()
    expect(mocks.toolbarOptions.retryTags).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retryEmails).toHaveBeenCalledTimes(2)
    expect(mocks.toolbarOptions.retrySites).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('retries only the still-failed candidate after a partial recovery', () => {
    mocks.toolbarOptions.tagsFailed = false
    mocks.toolbarOptions.sitesFailed = true
    mocks.toolbarOptions.emailsFailed = false
    renderPage()

    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retrySites).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryTags).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retryEmails).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })
})

describe('AccountsPage responsive wiring', () => {
  it('watches the 64rem breakpoint that matches the lg utility', () => {
    renderPage()

    // 断点监听与 Tailwind 的 lg 用同一个单位，两侧视图切换不会出现半格宽的错位区间。
    expect(mocks.mediaQuery).toBe('(min-width: 64rem)')
  })

  it('mounts the card list below lg and the desktop table at lg and above', () => {
    const markup = renderPage()

    expect(markup).toContain('lg:hidden')
    // 填满布局下表格层在 lg 及以上是 flex（tailwind-merge 以 lg:flex 收敛 lg:block），
    // narrow 屏仍由 hidden 隐藏整层；槽位只收缩不放大。
    expect(markup).toContain(`hidden ${TABLE_FILL_SLOT_CLASS}`)
    // 两套视图都挂载，但隐藏的一方只是 display:none，不会抢焦点。
    expect(markup.match(/data-account-row="1"/g)).toHaveLength(2)
    expect(markup.match(/aria-label="编辑 GitHub 工作号"/g)).toHaveLength(2)
    expect(markup).toContain('md:grid-cols-2')
    // 桌面填满布局里，横向滚动收在表格框架本体的 lg:overflow-auto 上。
    expect(markup).toContain('lg:overflow-auto')
  })

  it('wires the create button ref through to the toolbar', () => {
    renderPage()

    // 新建按钮的 ref 仍由页面持有：对话框关闭后焦点兜底回到工具栏的新建入口。
    expect(mocks.toolbar?.createButtonRef).toBeDefined()
  })

  it('wires the site filter through to the toolbar', () => {
    renderPage()

    expect(mocks.toolbar?.site).toBeNull()
    expect(mocks.toolbar?.onSiteChange).toBe(mocks.list.setSite)
  })

  it('wires the email filter and its filter trigger ref through to the toolbar', () => {
    renderPage()

    expect(mocks.toolbar?.email).toBeNull()
    expect(mocks.toolbar?.onEmailChange).toBe(mocks.list.setEmail)
    expect(mocks.toolbar?.filterTriggerRef).toBeDefined()
  })

  it('wires search composition state through to the toolbar', () => {
    renderPage()

    expect(mocks.toolbar?.onSearchCompositionChange).toBe(mocks.list.setSearchComposing)
  })
})

describe('AccountsPage detail focus wiring', () => {
  it('keeps the original list opener when detail switches to edit, create-from or delete', () => {
    renderPage()
    const captureOpener = mocks.dialogFocus?.captureOpener
    const detail = mocks.detailProps
    expect(captureOpener).toBeDefined()
    expect(detail?.onEdit).toEqual(expect.any(Function))

    detail?.onEdit?.(account)
    detail?.onCreateFrom?.(account)
    detail?.onDelete?.(account)

    // 详情内按钮不覆盖列表打开详情时记下的 opener。
    expect(captureOpener).not.toHaveBeenCalled()
  })

  it('redirects detail email filtering to the persistent filter button after the drawer closes', () => {
    renderPage()
    const filterTriggerRef = mocks.toolbar?.filterTriggerRef as
      { current: HTMLButtonElement | null } | undefined
    const filterButton = {
      isConnected: true,
      getClientRects: () => [{ length: 1 }],
      focus: vi.fn(),
    }
    filterTriggerRef!.current = filterButton as unknown as HTMLButtonElement
    const detail = mocks.detailProps

    detail?.onEmailFilter?.('dev@example.com')

    expect(mocks.list.setEmail).toHaveBeenCalledWith('dev@example.com')
    expect(mocks.dialogFocus?.redirectDetailFocus).toHaveBeenCalledWith(filterTriggerRef)
    // 详情抽屉还在焦点陷阱内时不提前抢焦点，等关闭回调再落到常驻筛选按钮。
    expect(filterButton.focus).not.toHaveBeenCalled()

    const event = { preventDefault: vi.fn() }
    mocks.dialogFocus?.closeFocusHandler('detail')(event as unknown as Event)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(filterButton.focus).toHaveBeenCalledTimes(1)
  })
})
