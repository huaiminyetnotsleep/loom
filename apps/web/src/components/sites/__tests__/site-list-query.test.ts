import { describe, expect, it } from 'vitest'
import {
  hasActiveFilters,
  initialSiteListState,
  siteListReducer,
  toSiteListFilters,
  toSiteListParams,
  type SiteListState,
} from '../site-list-query'

const onPage: SiteListState = {
  q: 'nas',
  category: '家庭服务',
  active: 'inactive',
  page: 3,
  pageSize: 50,
}

describe('siteListReducer', () => {
  it('resets to page 1 when the search term changes and trims it', () => {
    const next = siteListReducer(onPage, { type: 'search', q: '  new term  ' })

    expect(next.q).toBe('new term')
    expect(next.page).toBe(1)
    expect(next.category).toBe('家庭服务')
  })

  it('keeps the page when the search term is unchanged', () => {
    expect(siteListReducer(onPage, { type: 'search', q: ' nas ' })).toBe(onPage)
  })

  it('resets to page 1 when the category changes and clears it with other filters', () => {
    const filtered = siteListReducer(onPage, { type: 'category', category: '博客' })
    expect(filtered.category).toBe('博客')
    expect(filtered.page).toBe(1)
    const cleared = siteListReducer(filtered, { type: 'resetFilters' })
    expect(cleared.category).toBeNull()
    expect(cleared.active).toBe('all')
  })

  it('resets to page 1 when the active filter changes', () => {
    const next = siteListReducer(onPage, { type: 'active', active: 'active' })

    expect(next.active).toBe('active')
    expect(next.page).toBe(1)
  })

  it('keeps filters when only the page changes', () => {
    const next = siteListReducer(onPage, { type: 'page', page: 2 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('nas')
    expect(next.category).toBe('家庭服务')
    expect(next.active).toBe('inactive')
  })

  it('resets to page 1 when the page size changes', () => {
    const next = siteListReducer(onPage, { type: 'pageSize', pageSize: 20 })

    expect(next.pageSize).toBe(20)
    expect(next.page).toBe(1)
    expect(next.q).toBe('nas')
    expect(next.category).toBe('家庭服务')
  })

  it('rejects page sizes outside the options and ignores the current value', () => {
    expect(siteListReducer(onPage, { type: 'pageSize', pageSize: 33 })).toBe(onPage)
    expect(siteListReducer(onPage, { type: 'pageSize', pageSize: 0 })).toBe(onPage)
    expect(siteListReducer(onPage, { type: 'pageSize', pageSize: 50 })).toBe(onPage)
  })

  it('clears search, category and active filters when filters reset', () => {
    const next = siteListReducer(onPage, { type: 'resetFilters' })

    expect(next.q).toBe('')
    expect(next.category).toBeNull()
    expect(next.active).toBe('all')
    expect(next.page).toBe(1)
  })

  it('moves to the last page when total shrinks below the current page', () => {
    const next = siteListReducer(onPage, { type: 'clampPage', total: 60, pageSize: 50 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('nas')
  })

  it('moves back to page 1 when the result set becomes empty', () => {
    const next = siteListReducer(onPage, { type: 'clampPage', total: 0, pageSize: 50 })

    expect(next.page).toBe(1)
  })
})

describe('hasActiveFilters', () => {
  it('counts search, category and active as filters', () => {
    expect(hasActiveFilters(initialSiteListState)).toBe(false)
    expect(hasActiveFilters({ ...initialSiteListState, q: 'nas' })).toBe(true)
    expect(hasActiveFilters({ ...initialSiteListState, category: '博客' })).toBe(true)
    expect(hasActiveFilters({ ...initialSiteListState, active: 'inactive' })).toBe(true)
  })
})

describe('toSiteListParams', () => {
  it('omits empty filters and sends the default page size on first load', () => {
    expect(toSiteListParams(initialSiteListState)).toEqual({
      q: undefined,
      category: undefined,
      active: undefined,
      page: 1,
      pageSize: 50,
    })
  })

  it('passes applied filters, the selected page size and maps active to a boolean', () => {
    expect(toSiteListParams(onPage)).toEqual({
      q: 'nas',
      category: '家庭服务',
      active: false,
      page: 3,
      pageSize: 50,
    })
    expect(toSiteListParams({ ...onPage, active: 'active' }).active).toBe(true)
    expect(toSiteListParams({ ...onPage, pageSize: 100 }).pageSize).toBe(100)
  })
})

describe('toSiteListFilters', () => {
  it('returns only the filter part without pagination fields', () => {
    const filters = toSiteListFilters(onPage)

    expect(filters).toEqual({ q: 'nas', category: '家庭服务', active: false })
    expect(filters).not.toHaveProperty('page')
    expect(filters).not.toHaveProperty('pageSize')
    // 参数对象复用同一份筛选结果，两处构造保持一致。
    expect(toSiteListParams(onPage)).toMatchObject(filters)
  })

  it('omits empty filters so the card cache key ignores them', () => {
    expect(toSiteListFilters(initialSiteListState)).toEqual({
      q: undefined,
      category: undefined,
      active: undefined,
    })
  })
})
