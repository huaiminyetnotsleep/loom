import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
    refetch: vi.fn(),
  },
}))

vi.mock('@/components/domains/use-domain-list', () => ({
  useDomainList: () => ({
    state: { status: 'all', tag: null, q: '', sort: 'id', order: 'asc', page: 2, pageSize: 20 },
    searchInput: '',
    setSearchInput: vi.fn(),
    setStatus: vi.fn(),
    setTag: vi.fn(),
    setSort: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    clearFilters: vi.fn(),
    query: mocks.query,
  }),
}))
vi.mock('@/components/domains/DomainToolbar', () => ({ DomainToolbar: () => null }))
vi.mock('@/components/domains/DomainFormDialog', () => ({ DomainFormDialog: () => null }))
vi.mock('@/components/domains/DomainDeleteDialog', () => ({ DomainDeleteDialog: () => null }))
vi.mock('@/components/domains/DomainBatchBar', () => ({ DomainBatchBar: () => null }))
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

describe('DomainsPage list states', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('hides cached rows when a list refresh fails', () => {
    mocks.query.isError = true
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).toContain('域名列表加载失败')
    expect(markup).not.toContain('old.example')
  })

  it('keeps rows hidden and marks busy while the next page is pending for global loading', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('old.example')
    expect(markup).not.toContain('没有符合条件的域名')
  })

  it('renders rows with pagination and the page size select when data is ready', () => {
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).toContain('old.example')
    expect(markup).toContain('aria-label="域名列表分页"')
    expect(markup).toContain('第 2 / 2 页')
    expect(markup).toContain('aria-label="每页条数"')
    expect(markup).toContain('每页 20 条')
  })
})
