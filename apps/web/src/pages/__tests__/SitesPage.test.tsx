import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteToolbarProps } from '@/components/sites/SiteToolbar'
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
  }[]
  total: number
  page: number
  pageSize: number
}

interface PageMocks {
  query: {
    data: SiteListDataMock | undefined
    isError: boolean
    isPending: boolean
    refetch: ReturnType<typeof vi.fn>
  }
  desktopLayout: boolean
  queriedMedia: string | undefined
  listState: SiteListStateMock
  listCalls: number
  list: {
    setSearchInput: ReturnType<typeof vi.fn>
    setCategory: ReturnType<typeof vi.fn>
    setActive: ReturnType<typeof vi.fn>
    setPage: ReturnType<typeof vi.fn>
    setPageSize: ReturnType<typeof vi.fn>
    clearFilters: ReturnType<typeof vi.fn>
  }
  toolbar: SiteToolbarProps | undefined
}

const mocks: PageMocks = vi.hoisted(() => ({
  query: {
    data: undefined,
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  },
  desktopLayout: false,
  queriedMedia: undefined,
  listState: {
    category: null,
    active: 'all',
    q: '',
    page: 2,
    pageSize: 50,
  },
  listCalls: 0,
  list: {
    setSearchInput: vi.fn(),
    setCategory: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
  },
  toolbar: undefined,
}))

vi.mock('@/components/sites/use-site-list', () => ({
  useSiteList: () => {
    mocks.listCalls += 1
    return {
      state: mocks.listState,
      searchInput: '',
      setSearchInput: mocks.list.setSearchInput,
      setCategory: mocks.list.setCategory,
      setActive: mocks.list.setActive,
      setPage: mocks.list.setPage,
      setPageSize: mocks.list.setPageSize,
      clearFilters: mocks.list.clearFilters,
      query: mocks.query,
    }
  },
}))
vi.mock('@/components/sites/SiteToolbar', () => ({
  SiteToolbar: (props: SiteToolbarProps) => {
    mocks.toolbar = props
    return null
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

const oldData = {
  sites: [
    {
      id: 1,
      name: 'old.example',
      url: 'https://old.example',
      category: null,
      icon_url: null,
      notes: '旧备注',
      is_active: true,
    },
  ],
  total: 60,
  page: 2,
  pageSize: 50,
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

function expectCardView(markup: string) {
  expect(markup).toContain('data-slot="card"')
  expect(markup).not.toContain('data-slot="table"')
}

function expectTableView(markup: string) {
  expect(markup).toContain('data-slot="table"')
  expect(markup).not.toContain('data-slot="card"')
}

function toolbarViewChange(): SiteToolbarProps['onViewChange'] {
  const handler = mocks.toolbar?.onViewChange
  if (typeof handler !== 'function') {
    throw new Error('toolbar onViewChange 未传入')
  }
  return handler
}

beforeEach(() => {
  mocks.query.data = oldData
  mocks.query.isError = false
  mocks.query.isPending = false
  mocks.query.refetch.mockClear()
  mocks.desktopLayout = false
  mocks.queriedMedia = undefined
  mocks.listState = { category: null, active: 'all', q: '', page: 2, pageSize: 50 }
  mocks.listCalls = 0
  mocks.toolbar = undefined
  for (const fn of Object.values(mocks.list)) fn.mockClear()
  stubStorage()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SitesPage list states', () => {
  it('hides cached rows when a list refresh fails', () => {
    mocks.query.isError = true
    const markup = renderPage()
    expect(markup).toContain('站点列表加载失败')
    expect(markup).not.toContain('old.example')
  })

  it('keeps rows hidden and marks busy while the next page is pending for global loading', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderPage()
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('old.example')
    expect(markup).not.toContain('没有符合条件的站点')
  })

  it('announces the total and renders rows with pagination when data is ready', () => {
    const markup = renderPage()
    expect(markup).toContain('共 60 个站点')
    expect(markup).toContain('old.example')
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 50 条')
  })

  it('wires card actions through: link plus edit/delete render without table-only controls', () => {
    const markup = renderPage()

    expect(markup).toContain('href="https://old.example"')
    expect(markup).toContain('aria-label="编辑 old.example"')
    expect(markup).toContain('aria-label="删除 old.example"')
    expect(markup).not.toContain('aria-label="启用 old.example"')
    expect(markup).not.toContain('aria-label="查看 old.example 的完整备注"')
  })

  it('mounts only the card list below the lg breakpoint', () => {
    const markup = renderPage()

    // 窄屏只挂载卡片视图，不再用 CSS 同时保留隐藏的表格副本。
    expectCardView(markup)
    expect(markup).not.toContain('lg:hidden')
    expect(markup).not.toContain('hidden lg:block')
    expect(markup.match(/aria-label="编辑 old\.example"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="删除 old\.example"/g)).toHaveLength(1)
  })

  it('mounts only the table when desktop preference is table', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expectTableView(markup)
    expect(markup.match(/aria-label="编辑 old\.example"/g)).toHaveLength(1)
    expect(markup.match(/aria-label="删除 old\.example"/g)).toHaveLength(1)
    expect(markup).toContain('aria-label="启用 old.example"')
    expect(markup).toContain('aria-label="查看 old.example 的完整备注"')
    expect(markup).toContain('第 2 / 2 页')
  })

  it('mounts the form, delete and notes dialogs with a live region', () => {
    const markup = renderPage()

    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
    expect(markup).toContain('data-testid="notes-dialog"')
    expect(markup).toContain('data-description="查看该站点的完整备注"')
    expect(markup).toContain('data-focus-handler="true"')
    expect(markup).toContain('role="status"')
  })

  it('keeps the dialogs mounted when the list fails to load', () => {
    mocks.query.isError = true
    const markup = renderPage()

    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
    expect(markup).toContain('data-testid="notes-dialog"')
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

  it('defaults to card on desktop when there is no stored preference and does not write', () => {
    mocks.desktopLayout = true
    const storage = stubStorage()
    const markup = renderPage()

    expectCardView(markup)
    expect(mocks.toolbar?.view).toBe('card')
    expect(mocks.toolbar?.desktopLayout).toBe(true)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('restores a stored table preference on desktop', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expectTableView(markup)
    expect(mocks.toolbar?.view).toBe('table')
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
    mocks.listState = { category: '工具', active: 'active', q: 'nas', page: 2, pageSize: 50 }
    const storage = stubStorage()
    const markup = renderPage()

    expectCardView(markup)
    expect(mocks.toolbar).toMatchObject({
      desktopLayout: true,
      view: 'card',
      category: '工具',
      active: 'active',
    })
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('每页 50 条')
    expect(markup).toContain('href="https://old.example"')
    expect(markup).toContain('aria-label="编辑 old.example"')
    expect(markup).toContain('aria-label="删除 old.example"')
    expect(markup).not.toContain('aria-label="启用 old.example"')

    toolbarViewChange()('table')
    expect(storage.setItem).toHaveBeenCalledWith('loom-sites-view', 'table')
    expect(storage.items.get('loom-sites-view')).toBe('table')

    // 切换视图不进入列表查询：不改筛选/分页状态，也不额外请求。
    expect(mocks.list.setSearchInput).not.toHaveBeenCalled()
    expect(mocks.list.setCategory).not.toHaveBeenCalled()
    expect(mocks.list.setActive).not.toHaveBeenCalled()
    expect(mocks.list.setPage).not.toHaveBeenCalled()
    expect(mocks.list.setPageSize).not.toHaveBeenCalled()
    expect(mocks.list.clearFilters).not.toHaveBeenCalled()
    expect(mocks.query.refetch).not.toHaveBeenCalled()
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
    expect(afterReload).toContain('第 2 / 2 页')
    expect(afterReload).toContain('每页 50 条')
    expect(afterReload).toContain('aria-label="启用 old.example"')
    expect(afterReload).toContain('aria-label="编辑 old.example"')
    expect(afterReload).toContain('aria-label="删除 old.example"')
    expect(afterReload).toContain('aria-label="查看 old.example 的完整备注"')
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

  it('keeps all page-level dialogs mounted on desktop table view', () => {
    mocks.desktopLayout = true
    stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const markup = renderPage()

    expectTableView(markup)
    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
    expect(markup).toContain('data-testid="notes-dialog"')
  })
})
