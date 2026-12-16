import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
    refetch: vi.fn(),
  },
  // 「有勾选」种子：开启后首次新建勾选状态时预置一条已选记录。
  seedSelection: { enabled: false },
  seedItem: { id: 1, name: 'seed.example' },
}))

vi.mock('@/components/domains/use-domain-list', () => ({
  useDomainList: () => ({
    state: {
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
    setSearchInput: vi.fn(),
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

vi.mock('@/components/domains/DomainToolbar', () => ({ DomainToolbar: () => null }))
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

beforeEach(() => {
  mocks.seedSelection.enabled = false
})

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

  it('keeps rows hidden behind a skeleton while the next page is pending', () => {
    mocks.query.data = undefined
    mocks.query.isPending = true
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="skeleton"')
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

describe('DomainsPage fill layout', () => {
  beforeEach(() => {
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('applies the fill layout to the root while data is ready', () => {
    const markup = renderToStaticMarkup(<DomainsPage />)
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
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).toContain('data-slot="skeleton"')
    // 结构与真实内容对应：填满槽位里是表格骨架框架，其后是分页占位。
    const slotAt = markup.indexOf(TABLE_FILL_SLOT_CLASS)
    const frameAt = markup.indexOf('lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden')
    const pagerAt = markup.indexOf('aria-hidden="true"')
    expect(slotAt).toBeGreaterThan(-1)
    expect(frameAt).toBeGreaterThan(slotAt)
    expect(pagerAt).toBeGreaterThan(frameAt)
    // 不再是空白占位块。
    expect(markup).not.toContain('min-h-64')
  })

  it('does not apply the fill layout on error', () => {
    mocks.query.isError = true
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).not.toContain(TABLE_FILL_PAGE_CLASS)
  })
})

describe('DomainsPage batch bar placement', () => {
  beforeEach(() => {
    mocks.seedSelection.enabled = true
    mocks.query.data = oldData
    mocks.query.isError = false
    mocks.query.isPending = false
  })

  it('renders the batch bar after the content container without reserving bottom space', () => {
    const markup = renderToStaticMarkup(<DomainsPage />)
    const barIndex = markup.indexOf('BATCH_BAR')
    expect(barIndex).toBeGreaterThan(-1)
    // 操作栏在动画容器之外（transform 会让 fixed 失效）：晚于容器内的表格标记出现。
    expect(barIndex).toBeGreaterThan(markup.indexOf('<table'))
    // 悬浮覆盖层不占文档流：勾选不改变页面高度或底部留白，表格与分页位置不动。
    expect(markup).not.toContain('pb-24')
  })

  it('does not render the bar or reserve bottom space without any selection', () => {
    mocks.seedSelection.enabled = false
    const markup = renderToStaticMarkup(<DomainsPage />)
    expect(markup).not.toContain('BATCH_BAR')
    expect(markup).not.toContain('pb-24')
  })

  it('keeps the batch bar visible on error and while loading', () => {
    mocks.query.isError = true
    expect(renderToStaticMarkup(<DomainsPage />)).toContain('BATCH_BAR')

    mocks.query.isError = false
    mocks.query.data = undefined
    mocks.query.isPending = true
    expect(renderToStaticMarkup(<DomainsPage />)).toContain('BATCH_BAR')
  })
})
