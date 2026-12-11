import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SitesPage from '../SitesPage'

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as
      | {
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
      | undefined,
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  },
}))

vi.mock('@/components/sites/use-site-list', () => ({
  useSiteList: () => ({
    state: { category: null, active: 'all', q: '', page: 2, pageSize: 50 },
    searchInput: '',
    setSearchInput: vi.fn(),
    setCategory: vi.fn(),
    setActive: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: mocks.query,
  }),
}))
vi.mock('@/components/sites/SiteToolbar', () => ({ SiteToolbar: () => null }))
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

const oldData = {
  sites: [
    {
      id: 1,
      name: 'old.example',
      url: 'https://old.example',
      category: null,
      icon_url: null,
      notes: null,
      is_active: true,
    },
  ],
  total: 60,
  page: 2,
  pageSize: 50,
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <SitesPage />
    </QueryClientProvider>,
  )
}

describe('SitesPage list states', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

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

  it('wires the row actions through: the switch and edit/delete buttons render for each row', () => {
    const markup = renderPage()

    expect(markup).toContain('aria-label="启用 old.example"')
    expect(markup).toContain('aria-label="编辑 old.example"')
    expect(markup).toContain('aria-label="删除 old.example"')
  })

  it('mounts both the card list and table containers for the 1024px breakpoint switch', () => {
    const markup = renderPage()

    // 窄屏卡片与宽屏表格各有一个包裹容器，切换断点时不重复渲染页面级状态。
    expect(markup).toContain('lg:hidden')
    expect(markup).toContain('hidden lg:block')
    // 两种视图共用同一组行操作回调，各渲染一次编辑与删除按钮。
    expect(markup.match(/aria-label="编辑 old\.example"/g)).toHaveLength(2)
    expect(markup.match(/aria-label="删除 old\.example"/g)).toHaveLength(2)
    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
  })

  it('mounts the form and delete dialogs with live region and alert wiring', () => {
    const markup = renderPage()

    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
    expect(markup).toContain('role="status"')
  })

  it('keeps the dialogs mounted when the list fails to load', () => {
    mocks.query.isError = true
    const markup = renderPage()

    expect(markup).toContain('data-testid="site-form-dialog"')
    expect(markup).toContain('data-testid="site-delete-dialog"')
  })
})
