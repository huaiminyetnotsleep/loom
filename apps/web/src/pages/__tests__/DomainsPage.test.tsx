import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { domainSitesQueryKey, tagsQueryKey } from '@/api'
import { TABLE_FILL_PAGE_CLASS, TABLE_FILL_SLOT_CLASS } from '@/components/shared/list-layout'
import DomainsPage from '../DomainsPage'

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as
      | {
          domains: {
            id: number
            name: string
            expires_on: string
            notes: null
            tags: string[]
            registered_on: null
            status: 'active'
          }[]
          total: number
          pageSize: number
        }
      | undefined,
    isError: false,
    isPending: false,
    isSuccess: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  tagsQuery: {
    data: undefined as { tags: { name: string; count: number }[] } | undefined,
    isError: false,
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  },
  sitesQuery: {
    data: undefined as { sites: { id: number; name: string; count: number }[] } | undefined,
    isError: false,
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  },
  queryOptions: [] as (readonly unknown[])[],
  retryCalls: [] as { query: unknown; scope: unknown }[],
  retryOverride: undefined as
    | ((query: { refetch: unknown }) => {
        retrying: boolean
        showError: boolean
        retry: () => void
      })
    | undefined,
  listState: {
    status: 'all',
    tag: null,
    site: null,
    q: '',
    sort: 'id',
    order: 'asc',
    page: 2,
    pageSize: 20,
  },
  searchInput: '',
  setSearchComposing: vi.fn(),
  toolbar: undefined as Record<string, unknown> | undefined,
  errorStates: [] as {
    variant?: string
    title?: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
    className?: string
  }[],
  // 「有勾选」种子：开启后首次新建勾选状态时预置一条已选记录。
  seedSelection: { enabled: false },
  seedItem: { id: 1, name: 'seed.example' },
  detailProps: undefined as
    | {
        onEdit?: (domain: { id: number }) => void
        onCreateFrom?: (domain: { id: number }) => void
        onDelete?: (domain: { id: number }) => void
      }
    | undefined,
  dialogFocus: undefined as
    | {
        captureOpener: ReturnType<typeof vi.fn>
      }
    | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    mocks.queryOptions.push(options.queryKey ?? [])
    if (options.queryKey?.[0] === 'tags') return mocks.tagsQuery
    if (options.queryKey?.[0] === 'domain-sites') return mocks.sitesQuery
    return mocks.query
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

vi.mock('@/components/domains/use-domain-list', () => ({
  useDomainList: () => ({
    state: mocks.listState,
    searchInput: mocks.searchInput,
    setSearchInput: vi.fn(),
    setSearchComposing: mocks.setSearchComposing,
    setStatus: vi.fn(),
    setTag: vi.fn(),
    setSite: vi.fn(),
    setSort: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: mocks.query,
  }),
}))

// 种子开启时让 createSelection 预置一条已选记录，其余选择逻辑保持真实实现。
vi.mock('@/components/domains/domain-selection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/domains/domain-selection')>()
  return {
    ...actual,
    createSelection: (
      conditions: Parameters<typeof actual.createSelection>[0],
      items: Parameters<typeof actual.createSelection>[1] = [],
    ) =>
      actual.createSelection(
        conditions,
        items.length > 0 || !mocks.seedSelection.enabled ? items : [mocks.seedItem],
      ),
  }
})

vi.mock('@/components/domains/DomainToolbar', () => ({
  DomainToolbar: (props: Record<string, unknown>) => {
    mocks.toolbar = props
    return <div data-stub="domain-toolbar">TOOLBAR</div>
  },
}))
vi.mock('@/components/domains/DomainDetailSheet', () => ({
  DomainDetailSheet: (props: {
    onEdit?: (domain: { id: number }) => void
    onCreateFrom?: (domain: { id: number }) => void
    onDelete?: (domain: { id: number }) => void
  }) => {
    mocks.detailProps = props
    return null
  },
}))
vi.mock('@/components/shared/use-dialog-focus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-dialog-focus')>()
  return {
    ...actual,
    useDetailDialogFocus: (
      ...args: Parameters<typeof actual.useDetailDialogFocus>
    ): ReturnType<typeof actual.useDetailDialogFocus> => {
      const result = actual.useDetailDialogFocus(...args)
      const captureOpener = vi.fn(result.captureOpener)
      mocks.dialogFocus = { captureOpener }
      return { ...result, captureOpener }
    },
  }
})
vi.mock('@/components/domains/DomainFormDialog', () => ({ DomainFormDialog: () => null }))
vi.mock('@/components/domains/DomainDeleteDialog', () => ({ DomainDeleteDialog: () => null }))
// 操作栏渲染成一段文本标记，供断言它在标记里相对表格的位置。
vi.mock('@/components/domains/DomainBatchBar', () => ({ DomainBatchBar: () => 'BATCH_BAR' }))
vi.mock('@/components/domains/DomainBatchDeleteDialog', () => ({
  DomainBatchDeleteDialog: () => null,
}))

const oldData = {
  domains: [
    {
      id: 1,
      name: 'old.example',
      expires_on: '2027-01-01',
      notes: null,
      tags: [],
      registered_on: null,
      status: 'active' as const,
    },
  ],
  total: 30,
  pageSize: 20,
}

const defaultTags = { tags: [{ name: 'work', count: 2 }] }
const defaultSites = { sites: [{ id: 3, name: 'Namecheap', count: 2 }] }

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function renderPage() {
  return renderToStaticMarkup(<DomainsPage />)
}

beforeEach(() => {
  mocks.query.data = oldData
  mocks.query.isError = false
  mocks.query.isPending = false
  mocks.query.isSuccess = true
  mocks.query.isFetching = false
  mocks.query.refetch.mockReset()
  mocks.query.refetch.mockReturnValue(undefined)

  mocks.tagsQuery.data = defaultTags
  mocks.tagsQuery.isError = false
  mocks.tagsQuery.isSuccess = true
  mocks.tagsQuery.isFetching = false
  mocks.tagsQuery.refetch.mockReset()
  mocks.tagsQuery.refetch.mockReturnValue(undefined)

  mocks.sitesQuery.data = defaultSites
  mocks.sitesQuery.isError = false
  mocks.sitesQuery.isSuccess = true
  mocks.sitesQuery.isFetching = false
  mocks.sitesQuery.refetch.mockReset()
  mocks.sitesQuery.refetch.mockReturnValue(undefined)

  mocks.queryOptions = []
  mocks.retryCalls = []
  mocks.retryOverride = undefined
  mocks.listState = {
    status: 'all',
    tag: null,
    site: null,
    q: '',
    sort: 'id',
    order: 'asc',
    page: 2,
    pageSize: 20,
  }
  mocks.searchInput = ''
  mocks.toolbar = undefined
  mocks.errorStates = []
  mocks.seedSelection.enabled = false
  mocks.detailProps = undefined
  mocks.dialogFocus = undefined
})

describe('DomainsPage list states', () => {
  it('hides cached rows when a list refresh fails', () => {
    mocks.query.isError = true
    const markup = renderPage()
    expect(markup).toContain('域名列表加载失败')
    expect(markup).not.toContain('old.example')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '域名列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).toContain('TOOLBAR')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('还没有域名')
    expect(markup).not.toContain('没有符合条件的域名')
    expect(markup).not.toContain('域名列表分页')
  })

  it('keeps rows hidden behind a skeleton while the next page is pending', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    const markup = renderPage()
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="skeleton"')
    expect(markup).not.toContain('old.example')
    expect(markup).not.toContain('没有符合条件的域名')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('renders rows with pagination and the page size select when data is ready', () => {
    const markup = renderPage()
    expect(markup).toContain('old.example')
    expect(markup).toContain('aria-label="域名列表分页"')
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 20 条')
    expect(markup).toContain('TOOLBAR')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('requests tag and site candidates once with their existing keys and feeds the toolbar', () => {
    renderPage()

    expect(mocks.queryOptions).toEqual([tagsQueryKey, domainSitesQueryKey])
    expect(mocks.toolbar).toMatchObject({
      tags: defaultTags.tags,
      sites: defaultSites.sites,
    })
  })

  it('wires search composition state through to the toolbar', () => {
    renderPage()

    expect(mocks.toolbar?.onSearchCompositionChange).toBe(mocks.setSearchComposing)
  })

  it('shows the empty state without error UI when the list has no domains', () => {
    mocks.query.data = { domains: [], total: 0, pageSize: 20 }
    const markup = renderPage()
    expect(markup).toContain('还没有域名')
    expect(markup).not.toContain('没有符合条件的域名')
    expect(markup).not.toContain('域名列表分页')
    expect(mocks.errorStates).toHaveLength(0)
    expect(markup).toContain('TOOLBAR')
  })

  it('distinguishes a filtered empty list from a load failure', () => {
    mocks.query.data = { domains: [], total: 0, pageSize: 20 }
    mocks.listState.q = 'missing'
    mocks.searchInput = 'missing'
    const markup = renderPage()
    expect(markup).toContain('没有符合条件的域名')
    expect(markup).not.toContain('还没有域名')
    expect(mocks.errorStates).toHaveLength(0)
  })
})

describe('DomainsPage fill layout', () => {
  it('applies the fill layout to the root while data is ready', () => {
    const markup = renderPage()
    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    // 分页栏在填满布局里固定为不收缩（类名加在分页 nav 本身，不是其内部早有的 shrink-0），
    // 并启用两端可收窄的中间留空模式，与底部悬浮操作栏共享同一条横向空间。
    const pagination = markup.match(/<nav[^>]*域名列表分页[^>]*>/)?.[0]
    expect(pagination).toContain('shrink-0')
    expect(markup).toContain('min-[90rem]:w-36')
    expect(markup).toContain('min-[90rem]:gap-2')
  })

  it('mirrors the content structure with skeletons while loading under the fill layout', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    const markup = renderPage()
    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).toContain('data-slot="skeleton"')
    // 结构与真实内容对应：填满槽位里是表格骨架框架，其后是分页占位。
    const slotAt = markup.indexOf(TABLE_FILL_SLOT_CLASS)
    const frameAt = markup.indexOf('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
    // 卡片骨架在前且自带 aria-hidden，按分页骨架自身的根类名定位。
    const pagerAt = markup.indexOf('mt-4 flex h-9 shrink-0')
    expect(slotAt).toBeGreaterThan(-1)
    expect(frameAt).toBeGreaterThan(slotAt)
    expect(pagerAt).toBeGreaterThan(frameAt)
    // 不再是空白占位块。
    expect(markup).not.toContain('min-h-64')
  })

  it('does not apply the fill layout on error', () => {
    mocks.query.isError = true
    const markup = renderPage()
    expect(markup).not.toContain(TABLE_FILL_PAGE_CLASS)
  })

  it('keeps a compact candidate bar above the skeleton without dropping the fill layout', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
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

describe('DomainsPage candidate error states', () => {
  it('shows a compact bar above usable rows when only the tag candidates fail', () => {
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签筛选加载失败。',
      retrying: false,
      className: expect.stringContaining('mb-4'),
    })
    expect(markup).toContain('old.example')
    expect(markup).toContain('域名列表分页')
    expect(markup).not.toContain('域名列表加载失败')
    const toolbarAt = markup.indexOf('data-stub="domain-toolbar"')
    const errorAt = markup.indexOf('data-stub="query-error-state"')
    const tableAt = markup.indexOf('<table')
    expect(toolbarAt).toBeGreaterThan(-1)
    expect(errorAt).toBeGreaterThan(toolbarAt)
    expect(tableAt).toBeGreaterThan(errorAt)
  })

  it('names the site filter when only the site candidates fail', () => {
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '站点筛选加载失败。',
      retrying: false,
    })
    expect(markup).toContain('old.example')
  })

  it('merges both candidate failures into one compact bar', () => {
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签与站点筛选加载失败。',
      retrying: false,
    })
    expect(markup).toContain('old.example')
    expect(markup).not.toContain('域名列表加载失败')
  })

  it('shows only the list block when the list and both candidates fail', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '域名列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).not.toContain('标签与站点筛选加载失败')
    expect(markup).not.toContain('old.example')
    expect(markup).not.toContain('域名列表分页')
    expect(markup).toContain('TOOLBAR')
  })

  it('keeps the compact bar visible with retrying feedback during a no-cache candidate retry', () => {
    // 无缓存初次失败重试时 isError 已变 false，但 showError 仍为 true 且正在重试。
    mocks.tagsQuery.isError = false
    mocks.tagsQuery.isSuccess = false
    mocks.retryOverride = (query) =>
      query === mocks.tagsQuery
        ? { retrying: true, showError: true, retry: vi.fn() }
        : { retrying: false, showError: false, retry: vi.fn() }
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签筛选加载失败。',
      retrying: true,
    })
    expect(markup).toContain('old.example')
  })

  it('keeps the list block visible with retrying feedback while every failed item is in flight', () => {
    mocks.query.isError = false
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    mocks.retryOverride = (query) => {
      if (query === mocks.query) {
        return { retrying: true, showError: true, retry: vi.fn() }
      }
      if (query === mocks.tagsQuery) {
        return { retrying: true, showError: true, retry: vi.fn() }
      }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '域名列表加载失败。',
      retrying: true,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).not.toContain('标签筛选加载失败')
  })

  it('allows retrying only the failed item that is not already retrying', () => {
    // 标签重试尚未返回时列表独立失败：列表块仍可点击，且只发给未在重试的列表。
    mocks.query.isError = false
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    const retryList = vi.fn()
    const retryTags = vi.fn()
    mocks.retryOverride = (query) => {
      if (query === mocks.query) {
        return { retrying: false, showError: true, retry: retryList }
      }
      if (query === mocks.tagsQuery) {
        return { retrying: true, showError: true, retry: retryTags }
      }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '域名列表加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(retryList).toHaveBeenCalledTimes(1)
    expect(retryTags).not.toHaveBeenCalled()
  })

  it('allows retrying a newly failed candidate while another candidate retry is in flight', () => {
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    const retryTags = vi.fn()
    const retrySites = vi.fn()
    mocks.retryOverride = (query) => {
      if (query === mocks.tagsQuery) {
        return { retrying: true, showError: true, retry: retryTags }
      }
      if (query === mocks.sitesQuery) {
        return { retrying: false, showError: true, retry: retrySites }
      }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '标签与站点筛选加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(retrySites).toHaveBeenCalledTimes(1)
    expect(retryTags).not.toHaveBeenCalled()
  })

  it('does not treat background fetching as a manual retry in progress', () => {
    mocks.query.isFetching = true
    mocks.query.isError = true
    mocks.tagsQuery.isFetching = true
    mocks.tagsQuery.isError = true
    renderPage()

    expect(mocks.errorStates[0]?.retrying).toBe(false)
  })
})

describe('DomainsPage error retry wiring', () => {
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

  it('retries only failed queries from the list block and ignores rapid duplicate triggers', async () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    // 站点候选正常：不应被本次重试重复请求。
    const markup = renderPage()
    expect(mocks.errorStates).toHaveLength(1)
    expect(markup).toContain('域名列表加载失败')
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.sitesQuery.refetch).not.toHaveBeenCalled()
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledWith({ cancelRefetch: false })

    // 第一轮结束后仍失败可再次重试，健康项仍不重发。
    await flush()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.sitesQuery.refetch).not.toHaveBeenCalled()
  })

  it('retries all three failed queries once from the list block when candidates also fail', async () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.sitesQuery.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.sitesQuery.refetch).toHaveBeenCalledWith({ cancelRefetch: false })

    await flush()
    retry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.sitesQuery.refetch).toHaveBeenCalledTimes(2)
  })

  it('retries only failed candidates from the compact bar without refetching the healthy list', async () => {
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry

    retry?.()
    retry?.()
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.sitesQuery.refetch).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()

    await flush()
    retry?.()
    expect(mocks.tagsQuery.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.sitesQuery.refetch).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })
})

describe('DomainsPage batch bar placement', () => {
  beforeEach(() => {
    mocks.seedSelection.enabled = true
  })

  it('renders the batch bar after the content container without reserving bottom space', () => {
    const markup = renderPage()
    const barIndex = markup.indexOf('BATCH_BAR')
    expect(barIndex).toBeGreaterThan(-1)
    // 操作栏在动画容器之外（transform 会让 fixed 失效）：晚于容器内的表格标记出现。
    expect(barIndex).toBeGreaterThan(markup.indexOf('<table'))
    // 悬浮覆盖层不占文档流：勾选不改变页面高度或底部留白，表格与分页位置不动。
    expect(markup).not.toContain('pb-24')
  })

  it('does not render the bar or reserve bottom space without any selection', () => {
    mocks.seedSelection.enabled = false
    const markup = renderPage()
    expect(markup).not.toContain('BATCH_BAR')
    expect(markup).not.toContain('pb-24')
  })

  it('hides the batch bar when the main list fails with cached rows and a preset selection', () => {
    // 每次 renderPage 都是独立静态渲染，勾选由种子预置，不验证同一实例跨重渲染的状态。
    // 正向对照：正常有勾选时操作栏可见，排除替身始终没有勾选导致的假通过。
    const normal = renderPage()
    expect(normal).toContain('old.example')
    expect(normal).toContain('BATCH_BAR')

    // 后台刷新失败：缓存行被错误块替换，操作栏同步不渲染，即使预置了非空勾选。
    mocks.query.isError = true
    const failed = renderPage()
    expect(failed).toContain('域名列表加载失败')
    expect(failed).not.toContain('old.example')
    expect(failed).not.toContain('域名列表分页')
    expect(failed).not.toContain('BATCH_BAR')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({ title: '域名列表加载失败。' })
  })

  it('keeps the error block and hides the batch bar during a no-cache manual list retry', () => {
    // 独立静态渲染 + 种子预置非空勾选；本用例只判断渲染结果，不涉及同一实例的状态保留。
    const normal = renderPage()
    expect(normal).toContain('BATCH_BAR')

    // 无缓存初次失败后的手动重试：真实 useQueryRetry 在 isError=false、isSuccess=false、
    // retrying=true 时得出 showError=true；替身返回同一结果，查询暂态按 pending/fetching 设置。
    mocks.query.data = undefined
    mocks.query.isError = false
    mocks.query.isSuccess = false
    mocks.query.isPending = true
    mocks.query.isFetching = true
    mocks.retryOverride = (query) =>
      query === mocks.query
        ? { retrying: true, showError: true, retry: vi.fn() }
        : { retrying: false, showError: false, retry: vi.fn() }
    const markup = renderPage()

    // isError 为 false 仍显示错误块，可区分只检查 isError 的实现；同时操作栏不渲染。
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '域名列表加载失败。',
      retrying: true,
    })
    expect(markup).toContain('域名列表加载失败')
    expect(markup).not.toContain('BATCH_BAR')
  })

  it('renders the batch bar with the preset selection when the list is healthy', () => {
    // 每次 renderPage 都是独立静态渲染，勾选由种子预置，不验证同一实例的恢复过程。
    mocks.query.data = oldData
    mocks.query.isError = true
    expect(renderPage()).not.toContain('BATCH_BAR')

    mocks.query.isError = false
    mocks.errorStates = []
    const healthy = renderPage()
    expect(healthy).toContain('old.example')
    expect(healthy).toContain('BATCH_BAR')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('keeps the batch bar when only the tag or site candidates fail', () => {
    mocks.tagsQuery.isError = true
    mocks.tagsQuery.isSuccess = false
    const tagsFailed = renderPage()
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({ variant: 'compact', title: '标签筛选加载失败。' })
    expect(tagsFailed).toContain('old.example')
    expect(tagsFailed).toContain('BATCH_BAR')

    mocks.tagsQuery.isError = false
    mocks.tagsQuery.isSuccess = true
    mocks.sitesQuery.isError = true
    mocks.sitesQuery.isSuccess = false
    mocks.errorStates = []
    const sitesFailed = renderPage()
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({ variant: 'compact', title: '站点筛选加载失败。' })
    expect(sitesFailed).toContain('old.example')
    expect(sitesFailed).toContain('BATCH_BAR')
  })

  it('keeps the batch bar visible while loading', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    mocks.query.isSuccess = false
    expect(renderPage()).toContain('BATCH_BAR')
  })
})

describe('DomainsPage detail focus wiring', () => {
  it('keeps the original list opener when detail switches to edit, create-from or delete', () => {
    renderPage()
    const captureOpener = mocks.dialogFocus?.captureOpener
    const detail = mocks.detailProps
    expect(captureOpener).toBeDefined()
    expect(detail?.onEdit).toEqual(expect.any(Function))

    detail?.onEdit?.(oldData.domains[0]!)
    detail?.onCreateFrom?.(oldData.domains[0]!)
    detail?.onDelete?.(oldData.domains[0]!)

    expect(captureOpener).not.toHaveBeenCalled()
  })
})
