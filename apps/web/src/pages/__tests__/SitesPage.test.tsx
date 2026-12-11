import { renderToStaticMarkup } from 'react-dom/server'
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

describe('SitesPage list states', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('hides cached rows when a list refresh fails', () => {
    mocks.query.isError = true
    const markup = renderToStaticMarkup(<SitesPage />)
    expect(markup).toContain('站点列表加载失败')
    expect(markup).not.toContain('old.example')
  })

  it('keeps rows hidden and marks busy while the next page is pending for global loading', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderToStaticMarkup(<SitesPage />)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('old.example')
    expect(markup).not.toContain('没有符合条件的站点')
  })

  it('announces the total and renders rows with pagination when data is ready', () => {
    const markup = renderToStaticMarkup(<SitesPage />)
    expect(markup).toContain('共 60 个站点')
    expect(markup).toContain('old.example')
    expect(markup).toContain('aria-label="站点列表分页"')
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 50 条')
  })
})
