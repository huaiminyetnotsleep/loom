import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteToolbarProps } from '@/components/sites/SiteToolbar'
import { TABLE_FILL_PAGE_CLASS, TABLE_FILL_SLOT_CLASS } from '@/components/shared/list-layout'
import SitesPage from '../SitesPage'

interface SiteListStateMock {
  category: string | null
  active: 'all' | 'active' | 'inactive'
  q: string
  page: number
  pageSize: number
}

interface SiteListDataMock {
  sites: {
    id: number
    name: string
    url: string
    category: string | null
    icon_url: string | null
    notes: string | null
    is_active: boolean
    account_count: number
  }[]
  total: number
  page: number
  pageSize: number
}

interface RetryController {
  retrying: boolean
  showError: boolean
  retry: () => void
}

interface ToolbarOptionsMock {
  categories: { name: string; count: number }[]
  categoriesFailed: boolean
  categoriesRetrying: boolean
  retryCategories: ReturnType<typeof vi.fn>
}

interface PageMocks {
  query: {
    data: SiteListDataMock | undefined
    isError: boolean
    isPending: boolean
    isSuccess: boolean
    refetch: ReturnType<typeof vi.fn>
  }
  card: {
    data: SiteListDataMock | undefined
    isPending: boolean
    isError: boolean
    isSuccess: boolean
    refetch: ReturnType<typeof vi.fn>
  }
  cardOptions: { filters: object; enabled: boolean } | undefined
  listOptions: { enabled: boolean } | undefined
  desktopLayout: boolean
  queriedMedia: string | undefined
  listState: SiteListStateMock
  listCalls: number
  list: {
    setSearchInput: ReturnType<typeof vi.fn>
    setSearchComposing: ReturnType<typeof vi.fn>
    setCategory: ReturnType<typeof vi.fn>
    setActive: ReturnType<typeof vi.fn>
    setPage: ReturnType<typeof vi.fn>
    setPageSize: ReturnType<typeof vi.fn>
    clearFilters: ReturnType<typeof vi.fn>
  }
  toolbar: SiteToolbarProps | undefined
  toolbarOptions: ToolbarOptionsMock
  favorites: {
    data: { siteIds: number[] } | undefined
    isError: boolean
    isSuccess: boolean
    refetch: ReturnType<typeof vi.fn>
  }
  errorStates: {
    variant?: string
    title?: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
    className?: string
  }[]
  retryCalls: { query: unknown; scope: unknown }[]
  retryOverride: undefined | ((query: { refetch: unknown }) => RetryController)
  // 「有勾选」种子：开启后首次新建勾选状态时预置一条已选记录。
  seedSelection: { enabled: boolean }
  seedItem: { id: number; name: string; url: string }
}

const mocks: PageMocks = vi.hoisted(() => ({
  query: {
    data: undefined,
    isError: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  card: {
    data: undefined,
    isPending: false,
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  cardOptions: undefined,
  listOptions: undefined,
  desktopLayout: false,
  queriedMedia: undefined,
  listState: {
    category: null,
    active: 'all',
    q: '',
    page: 2,
    pageSize: 20,
  },
  listCalls: 0,
  list: {
    setSearchInput: vi.fn(),
    setSearchComposing: vi.fn(),
    setCategory: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
  },
  toolbar: undefined,
  toolbarOptions: {
    categories: [],
    categoriesFailed: false,
    categoriesRetrying: false,
    retryCategories: vi.fn(),
  },
  favorites: {
    data: undefined,
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  errorStates: [],
  retryCalls: [],
  retryOverride: undefined,
  seedSelection: { enabled: false },
  seedItem: { id: 1, name: 'seed-site.example', url: 'https://seed.example' },
}))

vi.mock('@/components/sites/use-site-list', () => ({
  useSiteList: (options: { enabled?: boolean }) => {
    mocks.listCalls += 1
    mocks.listOptions = { enabled: options.enabled ?? true }
    return {
      state: mocks.listState,
      searchInput: '',
      setSearchInput: mocks.list.setSearchInput,
      setSearchComposing: mocks.list.setSearchComposing,
      setCategory: mocks.list.setCategory,
      setActive: mocks.list.setActive,
      setPage: mocks.list.setPage,
      setPageSize: mocks.list.setPageSize,
      clearFilters: mocks.list.clearFilters,
      query: mocks.query,
    }
  },
}))
vi.mock('@/components/sites/use-site-all', () => ({
  useSiteAllSites: (options: { filters: object; enabled: boolean }) => {
    mocks.cardOptions = { filters: options.filters, enabled: options.enabled }
    return mocks.card
  },
}))
vi.mock('@/components/sites/use-site-toolbar-options', () => ({
  useSiteToolbarOptions: () => mocks.toolbarOptions,
}))
vi.mock('@/components/sites/use-site-favorites', () => ({
  useSiteFavorites: () => mocks.favorites,
}))
// 种子开启时让 createSelection 预置一条已选记录，其余选择逻辑保持真实实现。
vi.mock('@/components/sites/site-selection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/sites/site-selection')>()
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
vi.mock('@/components/sites/SiteToolbar', () => ({
  SiteToolbar: (props: SiteToolbarProps) => {
    mocks.toolbar = props
    return <div data-stub="site-toolbar" />
  },
}))
vi.mock('@/lib/use-media-query', () => ({
  useMediaQuery: (query: string) => {
    mocks.queriedMedia = query
    return mocks.desktopLayout
  },
}))
// 两个对话框关闭时不渲染内容；用带标记的替身验证页面接线（始终挂载、传入打开状态）。
vi.mock('@/components/sites/SiteFormDialog', () => ({
  SiteFormDialog: (props: { open: boolean }) => (
    <div data-testid="site-form-dialog" data-open={String(props.open)} />
  ),
}))
vi.mock('@/components/sites/SiteDeleteDialog', () => ({
  SiteDeleteDialog: (props: { open: boolean }) => (
    <div data-testid="site-delete-dialog" data-open={String(props.open)} />
  ),
}))
vi.mock('@/components/sites/SiteAccountsDialog', () => ({
  SiteAccountsDialog: (props: { open: boolean }) => (
    <div data-testid="site-accounts-dialog" data-open={String(props.open)} />
  ),
}))
vi.mock('@/components/shared/NotesDialog', () => ({
  NotesDialog: (props: {
    open: boolean
    title: string
    description: string
    onCloseAutoFocus?: (event: Event) => void
  }) => (
    <div
      data-testid="notes-dialog"
      data-open={String(props.open)}
      data-title={props.title}
      data-description={props.description}
      data-focus-handler={String(typeof props.onCloseAutoFocus === 'function')}
    />
  ),
}))

const writeMocks = vi.hoisted(() => ({
  addSiteFavorite: vi.fn(),
  removeSiteFavorite: vi.fn(),
  reorderSiteFavorites: vi.fn(),
}))
vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    addSiteFavorite: writeMocks.addSiteFavorite,
    removeSiteFavorite: writeMocks.removeSiteFavorite,
    reorderSiteFavorites: writeMocks.reorderSiteFavorites,
  }
})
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

function listRow(id: number, category: string | null = null, accountCount = 0) {
  return {
    id,
    name: `site-${id}.example`,
    url: `https://site-${id}.example`,
    category,
    icon_url: null,
    notes: '示例备注',
    is_active: true,
    account_count: accountCount,
  }
}

const oldData = {
  sites: [listRow(1)],
  total: 60,
  page: 2,
  pageSize: 20,
}

const cardData = {
  sites: [listRow(1, '工具'), listRow(2, '博客'), listRow(3)],
  total: 230,
  page: 1,
  pageSize: 100,
}

interface StorageStub {
  getItem: ReturnType<typeof vi.fn>
  setItem: ReturnType<typeof vi.fn>
  items: Map<string, string>
}

function stubStorage({
  initial = {},
  readError = false,
  writeError = false,
}: {
  initial?: Record<string, string>
  readError?: boolean
  writeError?: boolean
} = {}): StorageStub {
  const items = new Map(Object.entries(initial))
  const getItem = vi.fn((key: string) => {
    if (readError) throw new Error('storage unavailable')
    return items.get(key) ?? null
  })
  const setItem = vi.fn((key: string, value: string) => {
    if (writeError) throw new Error('quota exceeded')
    items.set(key, String(value))
  })
  vi.stubGlobal('localStorage', { getItem, setItem })
  return { getItem, setItem, items }
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <SitesPage />
    </QueryClientProvider>,
  )
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function expectCardView(markup: string) {
  expect(markup).toContain('data-slot="card"')
  expect(markup).not.toContain('data-slot="table"')
}

function expectTableView(markup: string) {
  expect(markup).toContain('data-slot="table"')
  expect(markup).not.toContain('data-slot="card"')
}

/** 取出带指定 aria-label 的按钮开始标签，用来断言该按钮自身的禁用标记。 */
function buttonTagWithLabel(markup: string, label: string) {
  const labelAt = markup.indexOf(`aria-label="${label}"`)
  if (labelAt === -1) throw new Error(`未找到按钮：${label}`)
  const start = markup.lastIndexOf('<button', labelAt)
  const end = markup.indexOf('>', labelAt)
  return markup.slice(start, end + 1)
}

/** 预置「有缓存但查询失败」的收藏：数据照常展示，页面应锁定收藏与排序。 */
function failFavorites(siteIds: number[]) {
  mocks.favorites.data = { siteIds }
  mocks.favorites.isError = true
  mocks.favorites.isSuccess = false
}

/** 预置查询成功的收藏：解除锁定。 */
function succeedFavorites(siteIds: number[]) {
  mocks.favorites.data = { siteIds }
  mocks.favorites.isError = false
  mocks.favorites.isSuccess = true
}

function toolbarViewChange(): SiteToolbarProps['onViewChange'] {
  const handler = mocks.toolbar?.onViewChange
  if (typeof handler !== 'function') {
    throw new Error('toolbar onViewChange 未传入')
  }
  return handler
}

function resetToolbarOptions(): ToolbarOptionsMock {
  return {
    categories: [],
    categoriesFailed: false,
    categoriesRetrying: false,
    retryCategories: vi.fn(),
  }
}

beforeEach(() => {
  mocks.query.data = oldData
  mocks.query.isError = false
  mocks.query.isPending = false
  mocks.query.isSuccess = true
  mocks.query.refetch.mockClear()
  mocks.card.data = cardData
  mocks.card.isPending = false
  mocks.card.isError = false
  mocks.card.isSuccess = true
  mocks.card.refetch.mockClear()
  mocks.cardOptions = undefined
  mocks.listOptions = undefined
  mocks.desktopLayout = false
  mocks.queriedMedia = undefined
  mocks.listState = { category: null, active: 'all', q: '', page: 2, pageSize: 20 }
  mocks.listCalls = 0
  mocks.toolbar = undefined
  mocks.toolbarOptions = resetToolbarOptions()
  mocks.favorites.data = undefined
  mocks.favorites.isError = false
  mocks.favorites.isSuccess = true
  mocks.favorites.refetch.mockClear()
  mocks.errorStates = []
  mocks.retryCalls = []
  mocks.retryOverride = undefined
  mocks.seedSelection.enabled = false
  for (const fn of Object.values(mocks.list)) fn.mockClear()
  for (const fn of Object.values(writeMocks)) fn.mockClear()
  stubStorage()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SitesPage card view', () => {
  it('renders grouped card data from the whole-result query and drops the pager', () => {
    const markup = renderPage()

    expectCardView(markup)
    expect(markup).toContain('id="site-category-工具"')
    expect(markup).toContain('id="site-category-博客"')
    expect(markup).toContain('id="site-category-未分类"')
    expect(markup).toContain('aria-label="分类导航"')
    expect(markup).not.toContain('aria-label="站点列表分页"')
    expect(markup).not.toContain('data-slot="table"')
  })

  it('announces the filtered whole-result total in card view', () => {
    const markup = renderPage()

    expect(markup).toContain('共 230 个站点')
    expect(markup).not.toContain('共 60 个站点')
  })

  it('loads the card list for the active filters only while the card view is shown', () => {
    renderPage()

    expect(mocks.cardOptions?.enabled).toBe(true)
    expect(mocks.cardOptions?.filters).toEqual({
      q: undefined,
      category: undefined,
      active: undefined,
    })
    // 卡片视图暂停服务端分页查询，避免双份请求。
    expect(mocks.listOptions?.enabled).toBe(false)
  })

  it('keeps loading hidden until the whole result arrives', () => {
    mocks.card.data = undefined
    mocks.card.isPending = true
    const markup = renderPage()

    expect(markup).toContain('aria-busy="true"')
    // 卡片视图加载骨架是分类分组的样子，且不启用填满布局。
    expect(markup).toContain('data-slot="site-group-skeleton"')
    expect(markup).toContain('data-slot="site-card-skeleton"')
    expect(markup).not.toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).not.toContain('site-1.example')
    expect(markup).not.toContain('没有符合条件的站点')
  })

  it('shows a retryable error instead of partial results when whole-result loading fails', () => {
    mocks.card.isError = true
    mocks.card.isSuccess = false
    const markup = renderPage()

    expect(markup).toContain('站点列表加载失败')
    expect(markup).not.toContain('site-1.example')
    expect(markup).toContain('>重试</button>')
    expect(markup).not.toContain('data-slot="site-group-skeleton"')
    expect(markup).not.toContain('没有符合条件的站点')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '站点列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
  })

  it('retries the whole-result query from the card error state', () => {
    mocks.card.isError = true
    renderPage()

    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('卡片视图错误块缺少重试按钮')
    retry()
    expect(mocks.card.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.card.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('keeps empty-state wording for the card view', () => {
    mocks.card.data = { sites: [], total: 0, page: 1, pageSize: 100 }
    const empty = renderPage()
    expect(empty).toContain('还没有站点')

    mocks.listState = { ...mocks.listState, q: 'missing' }
    const filtered = renderPage()
    expect(filtered).toContain('没有符合条件的站点')
    expect(filtered).toContain('清除筛选')
  })
})

describe('SitesPage favorites', () => {
  it('shows the favorites group first in join order when favorites match the filter', () => {
    mocks.favorites.data = { siteIds: [2, 1] }
    const markup = renderPage()

    expect(markup).toContain('<section id="site-favorites"')
    expect(markup).toContain('>常用站点</h2>')
    // 常用分组在最前：section 出现位置早于任何分类分组。
    expect(markup.indexOf('<section id="site-favorites"')).toBeLessThan(
      markup.indexOf('<section id="site-category-工具"'),
    )
    // 交集按收藏顺序（2 先于 1）；站点 3 未收藏不出现在常用组。
    const favoritesSection = markup.slice(
      markup.indexOf('<section id="site-favorites"'),
      markup.indexOf('<section id="site-category-工具"'),
    )
    expect(favoritesSection.indexOf('site-2.example')).toBeLessThan(
      favoritesSection.indexOf('site-1.example'),
    )
    expect(favoritesSection).not.toContain('site-3.example')
    // 导航把常用分组计为第一项。
    expect(markup).toContain('data-category-id="site-favorites"')
  })

  it('keeps favorite-only cards minimal while normal category groups retain full actions', () => {
    mocks.favorites.data = { siteIds: [2] }
    const markup = renderPage()

    const favoritesSection = markup.slice(
      markup.indexOf('<section id="site-favorites"'),
      markup.indexOf('<section id="site-category-博客"'),
    )
    // 常用区卡片：只有主体与取消常用星标，没有编辑/删除。
    expect(favoritesSection).toContain('aria-label="取消常用 site-2.example"')
    expect(favoritesSection).not.toContain('aria-label="编辑 site-2.example"')
    expect(favoritesSection).not.toContain('aria-label="删除 site-2.example"')
    // 普通分类组保留同一站点及全部操作，星标为已收藏态。
    const normalSection = markup.slice(markup.indexOf('<section id="site-category-博客"'))
    expect(normalSection).toContain('aria-label="编辑 site-2.example"')
    expect(normalSection).toContain('aria-label="取消常用 site-2.example"')
  })

  it('keeps stars inert and unlabeled as favorites while favorite data is unknown', () => {
    // 默认 favorites.data = undefined：未知不当作全未收藏。
    const markup = renderPage()

    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('aria-label="加入常用 site-1.example"')
    // 未就绪时不显示常用分组。
    expect(markup).not.toContain('<section id="site-favorites"')

    mocks.favorites.data = { siteIds: [] }
    const known = renderPage()
    expect(known).not.toContain('aria-disabled="true"')
    expect(known).not.toContain('<section id="site-favorites"')
  })

  it('hides the favorites group when nothing favorited matches the filter', () => {
    mocks.favorites.data = { siteIds: [1] }
    mocks.card.data = { sites: [listRow(2, '博客')], total: 1, page: 1, pageSize: 100 }
    const markup = renderPage()

    expect(markup).not.toContain('<section id="site-favorites"')
    expect(markup).toContain('<section id="site-category-博客"')
  })

  it('announces the filtered total without double counting favorite sites', () => {
    mocks.favorites.data = { siteIds: [1, 2, 3] }
    const markup = renderPage()

    // 常用站点在普通分组中仍保留，总数仍按整表结果计算，不因常用分组翻倍。
    expect(markup).toContain('共 230 个站点')
    expect(markup).not.toContain('共 460 个站点')
  })

  it('shows a retryable compact bar when favorites fail to load and keeps the list rendered', () => {
    mocks.favorites.isError = true
    const markup = renderPage()

    expect(markup).toContain('常用站点加载失败')
    expect(markup).toContain('<section id="site-category-工具"')
    // 收藏加载失败时列表照常渲染，但星标全部不可操作。
    expect(markup).toContain('aria-disabled="true"')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '常用站点加载失败。',
      retrying: false,
      className: expect.stringContaining('mb-4'),
    })

    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('收藏错误条缺少重试按钮')
    retry()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('locks cached favorites and sorting while favorites fail to load, retrying only the read', () => {
    failFavorites([2, 1])
    const markup = renderPage()

    expect(markup).toContain('常用站点加载失败')
    const favoritesSection = markup.slice(
      markup.indexOf('<section id="site-favorites"'),
      markup.indexOf('<section id="site-category-工具"'),
    )
    // 缓存里的收藏状态与顺序照常展示；星标与手柄保持 aria-disabled。
    expect(buttonTagWithLabel(favoritesSection, '取消常用 site-2.example')).toContain(
      'aria-disabled="true"',
    )
    expect(buttonTagWithLabel(favoritesSection, '取消常用 site-1.example')).toContain(
      'aria-disabled="true"',
    )
    expect(favoritesSection.indexOf('site-2.example')).toBeLessThan(
      favoritesSection.indexOf('site-1.example'),
    )
    expect(buttonTagWithLabel(favoritesSection, '拖动调整「site-2.example」的顺序')).toContain(
      'aria-disabled="true"',
    )
    expect(buttonTagWithLabel(favoritesSection, '拖动调整「site-1.example」的顺序')).toContain(
      'aria-disabled="true"',
    )
    expect(markup).not.toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
    // 普通分组里的同站点星标也保留已收藏标签并锁定。
    const normalSection = markup.slice(markup.indexOf('<section id="site-category-工具"'))
    expect(buttonTagWithLabel(normalSection, '取消常用 site-1.example')).toContain(
      'aria-disabled="true"',
    )

    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('收藏错误条缺少重试按钮')
    retry()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(writeMocks.addSiteFavorite).not.toHaveBeenCalled()
    expect(writeMocks.removeSiteFavorite).not.toHaveBeenCalled()
    expect(writeMocks.reorderSiteFavorites).not.toHaveBeenCalled()
  })

  it('locks cached table stars while favorites fail to load, retrying only the read', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    failFavorites([1])
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('常用站点加载失败')
    // 表格继续显示缓存里的取消常用标签，但星标不可操作。
    expect(buttonTagWithLabel(markup, '取消常用 site-1.example')).toContain('aria-disabled="true"')
    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('收藏错误条缺少重试按钮')
    retry()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(writeMocks.addSiteFavorite).not.toHaveBeenCalled()
    expect(writeMocks.removeSiteFavorite).not.toHaveBeenCalled()
    expect(writeMocks.reorderSiteFavorites).not.toHaveBeenCalled()
  })

  it('keeps cached favorites locked while a manual retry has not succeeded', () => {
    mocks.favorites.data = { siteIds: [2, 1] }
    mocks.favorites.isError = false
    mocks.favorites.isSuccess = false
    // 覆盖重试中 isError 已短暂为 false 的窗口：showError 仍为真，锁不提前解除。
    mocks.retryOverride = (query) =>
      query === mocks.favorites
        ? { retrying: true, showError: true, retry: vi.fn() }
        : { retrying: false, showError: false, retry: vi.fn() }
    const cardMarkup = renderPage()

    expect(mocks.errorStates.at(-1)).toMatchObject({
      variant: 'compact',
      title: '常用站点加载失败。',
      retrying: true,
    })
    const favoritesSection = cardMarkup.slice(
      cardMarkup.indexOf('<section id="site-favorites"'),
      cardMarkup.indexOf('<section id="site-category-工具"'),
    )
    expect(buttonTagWithLabel(favoritesSection, '取消常用 site-2.example')).toContain(
      'aria-disabled="true"',
    )
    expect(buttonTagWithLabel(favoritesSection, '拖动调整「site-2.example」的顺序')).toContain(
      'aria-disabled="true"',
    )
    expect(cardMarkup).not.toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')

    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.favorites.data = { siteIds: [1] }
    const tableMarkup = renderPage()
    expectTableView(tableMarkup)
    expect(mocks.errorStates.at(-1)).toMatchObject({ retrying: true })
    expect(buttonTagWithLabel(tableMarkup, '取消常用 site-1.example')).toContain(
      'aria-disabled="true"',
    )
  })

  it('unlocks favorites and sorting with fresh cached data after a retry succeeds', () => {
    failFavorites([2, 1])
    expect(renderPage()).toContain('aria-disabled="true"')

    succeedFavorites([1, 2])
    const recoveredCard = renderPage()
    expect(recoveredCard).not.toContain('常用站点加载失败')
    expect(recoveredCard).not.toContain('aria-disabled="true"')
    expect(recoveredCard).toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
    const favoritesSection = recoveredCard.slice(
      recoveredCard.indexOf('<section id="site-favorites"'),
      recoveredCard.indexOf('<section id="site-category-工具"'),
    )
    expect(favoritesSection.indexOf('site-1.example')).toBeLessThan(
      favoritesSection.indexOf('site-2.example'),
    )

    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    failFavorites([1])
    const failedTable = renderPage()
    expect(buttonTagWithLabel(failedTable, '取消常用 site-1.example')).toContain(
      'aria-disabled="true"',
    )

    succeedFavorites([1])
    const recoveredTable = renderPage()
    expect(recoveredTable).not.toContain('常用站点加载失败')
    expect(buttonTagWithLabel(recoveredTable, '取消常用 site-1.example')).not.toContain(
      'aria-disabled="true"',
    )
  })

  it('keeps an empty cached favorites list valid while locked on failure', () => {
    failFavorites([])
    const markup = renderPage()

    expect(markup).toContain('常用站点加载失败')
    expect(markup).not.toContain('<section id="site-favorites"')
    expect(markup).toContain('<section id="site-category-工具"')
    expect(buttonTagWithLabel(markup, '加入常用 site-1.example')).toContain('aria-disabled="true"')
  })

  it('keeps table stars wired with favorite state in the table view', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.favorites.data = { siteIds: [1] }
    const markup = renderPage()

    expect(markup).toContain('aria-label="取消常用 site-1.example"')
    expect(markup).toContain('fill-amber-400')
    expect(markup).not.toContain('<section id="site-favorites"')
    expect(markup).not.toContain('aria-disabled="true"')
  })
})

describe('SitesPage favorite reordering', () => {
  it('renders drag handles and the ordering hint when every favorite is displayed', () => {
    mocks.favorites.data = { siteIds: [2, 1] }
    const markup = renderPage()

    expect(markup).toContain('aria-label="拖动调整「site-2.example」的顺序"')
    expect(markup).toContain('aria-label="拖动调整「site-1.example」的顺序"')
    expect(markup).toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
    // 常用分组的展示顺序仍按收藏顺序（site-2 在前）。
    const favoritesSection = markup.slice(
      markup.indexOf('<section id="site-favorites"'),
      markup.indexOf('<section id="site-category-工具"'),
    )
    expect(favoritesSection.indexOf('site-2.example')).toBeLessThan(
      favoritesSection.indexOf('site-1.example'),
    )
  })

  it('disables reordering with a concise reason when filters hide favorites', () => {
    mocks.favorites.data = { siteIds: [1, 2, 3] }
    // 卡片整表结果只剩 site-1：搜索/分类/启用筛选隐藏了常用站点 2、3。
    mocks.card.data = { sites: [listRow(1)], total: 1, page: 1, pageSize: 100 }
    const markup = renderPage()

    expect(markup).toContain('部分常用站点被当前筛选隐藏，暂时无法调整顺序。')
    // 手柄保留但禁用，不出现可排序的操作指引。
    expect(markup).toContain('aria-label="拖动调整「site-1.example」的顺序"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
  })

  it('keeps a single favorite free of handles and hints', () => {
    mocks.favorites.data = { siteIds: [2] }
    const markup = renderPage()

    expect(markup).toContain('<section id="site-favorites"')
    expect(markup).not.toContain('拖动调整')
    expect(markup).not.toContain('拖动左侧手柄，或用键盘调整常用站点顺序。')
  })
})

describe('SitesPage table view', () => {
  it('keeps server pagination and table wiring when the desktop preference is table', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('第 2 / 3 页')
    expect(markup).toContain('每页 20 条')
    expect(markup).toContain('aria-label="启用 site-1.example"')
    expect(markup).toContain('aria-label="查看 site-1.example 的完整备注"')
    // 表格视图不再触发卡片整表查询。
    expect(mocks.cardOptions?.enabled).toBe(false)
    expect(mocks.listOptions?.enabled).toBe(true)
    expect(markup).not.toContain('aria-label="分类导航"')
  })

  it('renders the checkbox column without the batch bar while nothing is selected', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expect(markup).toContain('aria-label="全选本页"')
    expect(markup).toContain('aria-label="选择 site-1.example"')
    // 没有勾选时操作栏与选中行样式都不出现。
    expect(markup).not.toContain('aria-label="批量操作"')
    expect(markup).not.toContain('data-state="selected"')
  })

  it('keeps the pager hidden while a page fallback is pending', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderPage()

    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="skeleton"')
    expect(markup).not.toContain('site-1.example')
  })

  it('shows a retryable error for the paged query without rendering rows', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    const markup = renderPage()

    expect(markup).toContain('站点列表加载失败')
    expect(markup).not.toContain('site-1.example')
    expect(markup).not.toContain('aria-label="站点列表分页"')
    expect(markup).not.toContain('data-slot="skeleton"')

    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('表格视图错误块缺少重试按钮')
    retry()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()
  })

  it('limits the table height in the table view and keeps card view and errors on the plain layout', () => {
    // 表格视图（有数据）：根元素带限高内滚的自适应布局类。
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    expect(renderPage()).toContain(TABLE_FILL_PAGE_CLASS)

    // 表格视图（加载中）：同样启用，表格骨架放进表格槽位，其后是分页占位。
    mocks.query.data = undefined
    mocks.query.isPending = true
    const loading = renderPage()
    expect(loading).toContain(TABLE_FILL_PAGE_CLASS)
    expect(loading).toContain('data-slot="skeleton"')
    const slotAt = loading.indexOf(TABLE_FILL_SLOT_CLASS)
    const frameAt = loading.indexOf('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
    const pagerAt = loading.indexOf('aria-hidden="true"')
    expect(slotAt).toBeGreaterThan(-1)
    expect(frameAt).toBeGreaterThan(slotAt)
    expect(pagerAt).toBeGreaterThan(frameAt)

    // 表格视图（失败）：回到普通布局。
    mocks.query.isPending = false
    mocks.query.isError = true
    expect(renderPage()).not.toContain(TABLE_FILL_PAGE_CLASS)

    // 桌面卡片视图：保持整页滚动，不启用限高布局。
    mocks.query.isError = false
    mocks.query.data = oldData
    mocks.desktopLayout = false
    expect(renderPage()).not.toContain(TABLE_FILL_PAGE_CLASS)
  })

  it('gives the table pagination the center reservation only in the table view', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expect(markup).toContain('min-[90rem]:w-36')
    expect(markup).toContain(
      'flex shrink-0 items-center gap-1.5 sm:gap-2 lg:gap-1.5 min-[90rem]:gap-2',
    )
  })
})

describe('SitesPage batch bar placement', () => {
  beforeEach(() => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('renders the batch bar after the table without reserving bottom space', () => {
    mocks.seedSelection.enabled = true
    const markup = renderPage()
    const barIndex = markup.indexOf('aria-label="批量操作"')
    expect(barIndex).toBeGreaterThan(-1)
    // 操作栏在动画容器之外（transform 会让 fixed 失效）：晚于容器内的表格标记出现。
    expect(barIndex).toBeGreaterThan(markup.indexOf('<table'))
    // 悬浮覆盖层不占文档流：勾选不改变页面高度或底部留白，表格与分页位置不动。
    expect(markup).not.toContain('pb-24')
  })

  it('keeps the page root and pagination unchanged when sites are selected', () => {
    mocks.seedSelection.enabled = false
    const plain = renderPage()
    mocks.seedSelection.enabled = true
    const selected = renderPage()

    expect(selected.match(/^<div[^>]*>/)?.[0]).toBe(plain.match(/^<div[^>]*>/)?.[0])
    const paginationTag = (markup: string) => markup.match(/<nav[^>]*站点列表分页[^>]*>/)?.[0]
    expect(paginationTag(selected)).toBe(paginationTag(plain))
    expect(paginationTag(selected)).toContain('shrink-0')
    expect(selected).not.toContain('pb-24')
  })

  it('does not render the bar or reserve bottom space without any selection', () => {
    const markup = renderPage()
    expect(markup).not.toContain('aria-label="批量操作"')
    expect(markup).not.toContain('pb-24')
  })
})

describe('SitesPage batch bar during primary list failure', () => {
  beforeEach(() => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.seedSelection.enabled = true
  })

  it('shows the bar with the seeded selection on a healthy table', () => {
    const markup = renderPage()

    expect(markup).toContain('aria-label="批量操作"')
    expect(markup).toContain('已选 1 条')
    expect(markup).toContain('aria-label="站点列表分页"')
  })

  it('hides the bar when cached list data fails and keeps it hidden while retrying', () => {
    // 缓存仍在时后台刷新失败：主列表与分页被整块错误替换，操作栏不能继续操作不可见的行。
    mocks.query.data = oldData
    mocks.query.isError = true
    mocks.query.isSuccess = false
    const failed = renderPage()

    expect(failed).toContain('站点列表加载失败')
    expect(failed).not.toContain('aria-label="站点列表分页"')
    expect(failed).not.toContain('aria-label="批量操作"')
    expect(failed).not.toContain('已选 1 条')

    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('表格视图错误块缺少重试按钮')
    retry()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()

    // 无缓存重试期间 isError 可能已短暂变 false，错误块仍展示时操作栏也保持隐藏。
    mocks.retryOverride = (query) =>
      query === mocks.query
        ? { retrying: true, showError: true, retry: vi.fn() }
        : { retrying: false, showError: false, retry: vi.fn() }
    mocks.query.isError = false
    const retrying = renderPage()

    expect(mocks.errorStates.at(-1)).toMatchObject({ retrying: true })
    expect(retrying).toContain('站点列表加载失败')
    expect(retrying).not.toContain('aria-label="批量操作"')
    expect(retrying).not.toContain('已选 1 条')
  })

  it('shows the bar again after the list recovers', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    expect(renderPage()).not.toContain('aria-label="批量操作"')

    mocks.query.isError = false
    mocks.query.isSuccess = true
    const recovered = renderPage()

    expect(recovered).toContain('aria-label="批量操作"')
    expect(recovered).toContain('已选 1 条')
    expect(recovered).toContain('aria-label="站点列表分页"')
  })

  it('keeps the bar when only auxiliary queries fail', () => {
    mocks.toolbarOptions.categoriesFailed = true
    const categoryFailed = renderPage()
    expect(categoryFailed).toContain('aria-label="批量操作"')
    expect(categoryFailed).toContain('已选 1 条')
    expect(categoryFailed).toContain('site-1.example')

    mocks.toolbarOptions.categoriesFailed = false
    mocks.favorites.isError = true
    const favoritesFailed = renderPage()
    expect(favoritesFailed).toContain('aria-label="批量操作"')
    expect(favoritesFailed).toContain('已选 1 条')
    expect(favoritesFailed).toContain('site-1.example')
  })

  it('keeps the bar when only the inactive card list has an old error', () => {
    mocks.card.isError = true
    mocks.card.isSuccess = false
    const markup = renderPage()

    expect(markup).toContain('aria-label="批量操作"')
    expect(markup).toContain('已选 1 条')
    expect(markup).toContain('aria-label="站点列表分页"')
  })
})

describe('SitesPage view preference', () => {
  it('watches the 64rem breakpoint matching lg and passes view wiring to the toolbar', () => {
    renderPage()

    expect(mocks.queriedMedia).toBe('(min-width: 64rem)')
    expect(mocks.toolbar?.desktopLayout).toBe(false)
    expect(mocks.toolbar?.view).toBe('card')
    expect(mocks.toolbar?.onViewChange).toEqual(expect.any(Function))
    expect(mocks.toolbar?.category).toBeNull()
    expect(mocks.toolbar?.active).toBe('all')
  })

  it('wires search composition state through to the toolbar', () => {
    renderPage()

    expect(mocks.toolbar?.onSearchCompositionChange).toBe(mocks.list.setSearchComposing)
  })

  it('defaults to card on desktop when there is no stored preference and does not write', () => {
    mocks.desktopLayout = true
    const storage = stubStorage()
    const markup = renderPage()

    expectCardView(markup)
    expect(mocks.toolbar?.view).toBe('card')
    expect(mocks.toolbar?.desktopLayout).toBe(true)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('falls back to card for invalid stored values or storage read failures', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'grid' } })
    expectCardView(renderPage())
    expect(mocks.toolbar?.view).toBe('card')

    stubStorage({ readError: true })
    expectCardView(renderPage())
    expect(mocks.toolbar?.view).toBe('card')
  })

  it('shows only cards on narrow screens without overwriting the desktop preference', () => {
    mocks.desktopLayout = false
    const storage = stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const narrow = renderPage()

    expectCardView(narrow)
    expect(mocks.toolbar?.desktopLayout).toBe(false)
    expect(mocks.toolbar?.view).toBe('card')
    expect(storage.setItem).not.toHaveBeenCalled()

    // 即使窄屏下收到切换调用，也不覆盖已存桌面偏好。
    toolbarViewChange()('card')
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.items.get('loom-sites-view')).toBe('table')

    // 回到宽屏：恢复原来的桌面选择。
    mocks.desktopLayout = true
    const wide = renderPage()
    expectTableView(wide)
    expect(mocks.toolbar?.view).toBe('table')
    expect(storage.items.get('loom-sites-view')).toBe('table')
  })

  it('persists a desktop selection and keeps filters, pagination, actions and query intact', () => {
    mocks.desktopLayout = true
    mocks.listState = { category: '工具', active: 'active', q: 'nas', page: 2, pageSize: 20 }
    const storage = stubStorage()
    const markup = renderPage()

    expectCardView(markup)
    expect(mocks.toolbar).toMatchObject({
      desktopLayout: true,
      view: 'card',
      category: '工具',
      active: 'active',
    })
    // 卡片视图按当前筛选整表加载，没有分页器。
    expect(mocks.cardOptions?.filters).toEqual({ q: 'nas', category: '工具', active: true })
    expect(markup).not.toContain('aria-label="站点列表分页"')
    expect(markup).toContain('aria-label="编辑 site-1.example"')
    expect(markup).toContain('aria-label="删除 site-1.example"')
    expect(markup).not.toContain('aria-label="启用 site-1.example"')

    toolbarViewChange()('table')
    expect(storage.setItem).toHaveBeenCalledWith('loom-sites-view', 'table')
    expect(storage.items.get('loom-sites-view')).toBe('table')

    // 切换视图不进入列表查询：不改筛选/分页状态。
    expect(mocks.list.setSearchInput).not.toHaveBeenCalled()
    expect(mocks.list.setCategory).not.toHaveBeenCalled()
    expect(mocks.list.setActive).not.toHaveBeenCalled()
    expect(mocks.list.setPage).not.toHaveBeenCalled()
    expect(mocks.list.setPageSize).not.toHaveBeenCalled()
    expect(mocks.list.clearFilters).not.toHaveBeenCalled()
    expect(mocks.listCalls).toBe(1)

    // 刷新后按持久化偏好恢复表格，同时保留原筛选与分页。
    const afterReload = renderPage()
    expectTableView(afterReload)
    expect(mocks.toolbar).toMatchObject({
      desktopLayout: true,
      view: 'table',
      category: '工具',
      active: 'active',
    })
    expect(afterReload).toContain('第 2 / 3 页')
    expect(afterReload).toContain('每页 20 条')
    expect(afterReload).toContain('aria-label="启用 site-1.example"')
    expect(afterReload).toContain('aria-label="编辑 site-1.example"')
    expect(afterReload).toContain('aria-label="删除 site-1.example"')
    expect(afterReload).toContain('aria-label="查看 site-1.example 的完整备注"')
    expect(mocks.listCalls).toBe(2)
  })

  it('does not rewrite storage when selecting the already active view', () => {
    mocks.desktopLayout = true
    const storage = stubStorage()
    renderPage()

    toolbarViewChange()('card')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('does not throw when storage writes fail during a desktop selection', () => {
    mocks.desktopLayout = true
    const storage = stubStorage({ writeError: true })
    renderPage()

    expect(() => toolbarViewChange()('table')).not.toThrow()
    expect(storage.setItem).toHaveBeenCalledWith('loom-sites-view', 'table')
    expect(storage.items.has('loom-sites-view')).toBe(false)
  })

  it('keeps all page-level dialogs mounted in both views and on load failures', () => {
    const markup = renderPage()
    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
    expect(markup).toContain('data-testid="notes-dialog"')
    expect(markup).toContain('data-testid="site-accounts-dialog"')
    expect(markup).toContain('data-description="查看该站点的完整备注"')
    expect(markup).toContain('data-focus-handler="true"')
    expect(markup).toContain('role="status"')

    mocks.card.isError = true
    const failed = renderPage()
    expect(failed).toContain('data-testid="site-form-dialog"')
    expect(failed).toContain('data-testid="site-delete-dialog"')
    expect(failed).toContain('data-testid="notes-dialog"')
    expect(failed).toContain('data-testid="site-accounts-dialog"')

    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const table = renderPage()
    expect(table).toContain('data-testid="site-form-dialog"')
    expect(table).toContain('data-testid="site-delete-dialog"')
    expect(table).toContain('data-testid="notes-dialog"')
    expect(table).toContain('data-testid="site-accounts-dialog"')
  })
})

describe('SitesPage account count entries', () => {
  it('shows the account entry on cards with accounts and keeps none for the rest', () => {
    mocks.card.data = {
      sites: [listRow(1, '工具', 3), listRow(2)],
      total: 2,
      page: 1,
      pageSize: 100,
    }
    const markup = renderPage()

    expect(markup).toContain('aria-label="查看 site-1.example 的账号（3 个）"')
    // 没有账号的站点不出现入口。
    expect(markup).not.toContain('aria-label="查看 site-2.example 的账号')
    expect(markup).toContain('data-testid="site-accounts-dialog"')
  })

  it('shows the account entry column in the table view for sites with accounts', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.data = { sites: [listRow(1, null, 2)], total: 1, page: 1, pageSize: 20 }
    const markup = renderPage()

    expect(markup).toContain('aria-label="查看 site-1.example 的账号（2 个）"')
    expect(markup).toContain('>账号</th>')
    expect(markup).toContain('data-testid="site-accounts-dialog"')
  })
})

describe('SitesPage view-specific primary errors', () => {
  it('ignores an old table list error while the card view is active and healthy', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'card' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    const markup = renderPage()

    expectCardView(markup)
    expect(markup).toContain('site-1.example')
    expect(markup).not.toContain('站点列表加载失败')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('ignores an old card list error while the table view is active and healthy', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.card.isError = true
    mocks.card.isSuccess = false
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).not.toContain('站点列表加载失败')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('keeps the card skeleton when the inactive table query is errored', () => {
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.card.data = undefined
    mocks.card.isPending = true
    const markup = renderPage()

    expect(markup).toContain('data-slot="site-group-skeleton"')
    expect(markup).not.toContain('站点列表加载失败')
    expect(mocks.errorStates).toHaveLength(0)
  })

  it('does not retry the inactive table list when only the category failure is shown in card view', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'card' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.categoriesFailed = true
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选加载失败。',
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retryCategories).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.favorites.refetch).not.toHaveBeenCalled()
  })

  it('does not retry the inactive card list when only favorites fail in table view', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.card.isError = true
    mocks.card.isSuccess = false
    mocks.favorites.isError = true
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '常用站点加载失败。',
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })
})

describe('SitesPage auxiliary error states', () => {
  it('shows one compact category bar outside the toolbar above the usable card list', () => {
    mocks.toolbarOptions.categories = [{ name: '工具', count: 2 }]
    mocks.toolbarOptions.categoriesFailed = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选加载失败。',
      retrying: false,
      className: expect.stringContaining('mb-4'),
    })
    expect(mocks.toolbar?.categories).toEqual([{ name: '工具', count: 2 }])
    expect(markup).toContain('<section id="site-category-工具"')
    expect(markup).not.toContain('站点列表加载失败')
    const toolbarAt = markup.indexOf('data-stub="site-toolbar"')
    const errorAt = markup.indexOf('data-stub="query-error-state"')
    const listAt = markup.indexOf('<section id="site-category-工具"')
    expect(toolbarAt).toBeGreaterThan(-1)
    expect(errorAt).toBeGreaterThan(toolbarAt)
    expect(listAt).toBeGreaterThan(errorAt)
  })

  it('keeps the table and pagination usable when only categories fail', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.toolbarOptions.categoriesFailed = true
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('site-1.example')
    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({ variant: 'compact' })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retryCategories).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.favorites.refetch).not.toHaveBeenCalled()
  })

  it('merges failure in categories and favorites into one compact retry for both', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.toolbarOptions.categoriesFailed = true
    mocks.favorites.isError = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选与常用站点加载失败。',
      retrying: false,
    })
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('site-1.example')
    // 常用站点未知时星标保持不可操作。
    expect(markup).toContain('aria-disabled="true"')
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retryCategories).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
  })

  it('shows only the block when the active list and auxiliary items fail together', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.categoriesFailed = true
    mocks.favorites.isError = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '站点列表加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).toContain('data-stub="site-toolbar"')
    expect(markup).not.toContain('分类筛选加载失败')
    expect(markup).not.toContain('常用站点加载失败')
    expect(markup).not.toContain('site-1.example')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('还没有站点')
    expect(markup).not.toContain('aria-label="站点列表分页"')

    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.toolbarOptions.retryCategories).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()
  })

  it('falls back to the compact bar when the list recovers while auxiliary failures remain', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = false
    mocks.query.isSuccess = true
    mocks.toolbarOptions.categoriesFailed = true
    mocks.favorites.isError = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选与常用站点加载失败。',
    })
    expect(markup).toContain('site-1.example')
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).not.toContain('站点列表加载失败')
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.toolbarOptions.retryCategories).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('keeps the block and retries only still-failed items after categories recover first', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.categoriesFailed = false
    mocks.favorites.isError = true
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
  })

  it('keeps the compact bar visible with retrying feedback during a no-cache category retry', () => {
    mocks.toolbarOptions.categoriesFailed = true
    mocks.toolbarOptions.categoriesRetrying = true
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选加载失败。',
      retrying: true,
    })
    expect(markup).toContain('<section id="site-category-工具"')
  })

  it('keeps the list block visible with retrying feedback while every failed item is in flight', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = false
    mocks.query.isSuccess = false
    mocks.toolbarOptions.categoriesFailed = true
    mocks.toolbarOptions.categoriesRetrying = true
    mocks.retryOverride = (query) => {
      if (query === mocks.query) return { retrying: true, showError: true, retry: vi.fn() }
      return { retrying: false, showError: false, retry: vi.fn() }
    }
    const markup = renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '站点列表加载失败。',
      retrying: true,
    })
    expect(mocks.errorStates[0]?.variant).toBeUndefined()
    expect(markup).not.toContain('分类筛选加载失败')
  })

  it('allows retrying newly failed auxiliary items while another failed item is already retrying', () => {
    mocks.toolbarOptions.categoriesFailed = true
    mocks.toolbarOptions.categoriesRetrying = true
    mocks.favorites.isError = true
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      variant: 'compact',
      title: '分类筛选与常用站点加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
  })

  it('allows retrying a newly failed list while an auxiliary retry is in flight', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    mocks.toolbarOptions.categoriesFailed = true
    mocks.toolbarOptions.categoriesRetrying = true
    renderPage()

    expect(mocks.errorStates).toHaveLength(1)
    expect(mocks.errorStates[0]).toMatchObject({
      title: '站点列表加载失败。',
      retrying: false,
    })
    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
  })
})

describe('SitesPage error retry wiring', () => {
  it('scopes the list retries to the active query keys including filters and pagination', () => {
    mocks.listState = { category: null, active: 'all', q: '', page: 2, pageSize: 20 }
    renderPage()
    const tableScope = mocks.retryCalls.find((call) => call.query === mocks.query)?.scope
    expect(tableScope).toBe(mocks.listState)
    const cardScope = mocks.retryCalls.find((call) => call.query === mocks.card)?.scope
    expect(cardScope).toEqual({ q: undefined, category: undefined, active: undefined })
    expect(cardScope).not.toHaveProperty('page')
    expect(cardScope).not.toHaveProperty('pageSize')

    // 翻页与搜索/筛选变化都会切换表格范围，避免旧范围的重试收尾影响新范围。
    const nextState: SiteListStateMock = {
      ...mocks.listState,
      page: 3,
      q: 'nas',
      category: '工具',
      active: 'active',
    }
    mocks.listState = nextState
    renderPage()
    const latestTableScope = mocks.retryCalls
      .filter((call) => call.query === mocks.query)
      .at(-1)?.scope
    expect(latestTableScope).toBe(nextState)
    expect(latestTableScope).not.toBe(tableScope)
    const latestCardScope = mocks.retryCalls
      .filter((call) => call.query === mocks.card)
      .at(-1)?.scope
    expect(latestCardScope).toEqual({ q: 'nas', category: '工具', active: true })
    expect(latestCardScope).not.toHaveProperty('page')
  })

  it('retries only the failed table list and ignores rapid duplicate triggers', async () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    mocks.query.isError = true
    mocks.query.isSuccess = false
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('表格视图错误块缺少重试按钮')

    retry()
    retry()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.query.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
    expect(mocks.favorites.refetch).not.toHaveBeenCalled()

    // 第一轮结束后仍失败可再次重试，健康项仍不重发。
    await flush()
    retry()
    expect(mocks.query.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.card.refetch).not.toHaveBeenCalled()
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
    expect(mocks.favorites.refetch).not.toHaveBeenCalled()
  })

  it('retries only the failed card list and ignores rapid duplicate triggers', async () => {
    mocks.card.isError = true
    mocks.card.isSuccess = false
    renderPage()
    const retry = mocks.errorStates[0]?.onRetry
    if (typeof retry !== 'function') throw new Error('卡片视图错误块缺少重试按钮')

    retry()
    retry()
    expect(mocks.card.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.card.refetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.favorites.refetch).not.toHaveBeenCalled()

    await flush()
    retry()
    expect(mocks.card.refetch).toHaveBeenCalledTimes(2)
    expect(mocks.query.refetch).not.toHaveBeenCalled()
  })

  it('retries only still-failed auxiliary items after a partial recovery', () => {
    mocks.toolbarOptions.categoriesFailed = true
    mocks.toolbarOptions.categoriesRetrying = true
    mocks.favorites.isError = true
    renderPage()

    mocks.errorStates[0]?.onRetry?.()
    expect(mocks.favorites.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.toolbarOptions.retryCategories).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
    expect(mocks.card.refetch).not.toHaveBeenCalled()
  })
})
