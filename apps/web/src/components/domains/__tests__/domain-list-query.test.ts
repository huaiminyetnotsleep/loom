import { describe, expect, it } from 'vitest'
import { clampPage } from '@/components/shared/clamp-page'
import {
  domainListReducer,
  hasActiveFilters,
  initialDomainListState,
  toDomainListParams,
  type DomainListState,
} from '../domain-list-query'

const onPage: DomainListState = {
  q: 'example',
  status: 'active',
  tag: 'work',
  site: 3,
  sort: 'name',
  order: 'desc',
  page: 3,
  pageSize: 20,
}

describe('domainListReducer', () => {
  it('resets to page 1 when the search term changes and trims it', () => {
    const next = domainListReducer(onPage, { type: 'search', q: '  new term  ' })

    expect(next.q).toBe('new term')
    expect(next.page).toBe(1)
    expect(next.status).toBe('active')
  })

  it('keeps the page when the search term is unchanged', () => {
    expect(domainListReducer(onPage, { type: 'search', q: ' example ' })).toBe(onPage)
  })

  it('resets to page 1 when status changes', () => {
    const next = domainListReducer(onPage, { type: 'status', status: 'expired' })

    expect(next.status).toBe('expired')
    expect(next.page).toBe(1)
  })

  it('resets to page 1 when the tag changes and clears it with other filters', () => {
    const filtered = domainListReducer(onPage, { type: 'tag', tag: 'personal' })
    expect(filtered.tag).toBe('personal')
    expect(filtered.page).toBe(1)
    const cleared = domainListReducer(filtered, { type: 'resetFilters' })
    expect(cleared.tag).toBeNull()
  })

  it('resets to page 1 when the site filter changes and keeps it on other actions', () => {
    const filtered = domainListReducer(onPage, { type: 'site', site: 9 })
    expect(filtered.site).toBe(9)
    expect(filtered.page).toBe(1)
    // 取消站点筛选（null）同样回到第 1 页。
    const cleared = domainListReducer(filtered, { type: 'site', site: null })
    expect(cleared.site).toBeNull()
    expect(cleared.page).toBe(1)
    // 相同取值不动状态。
    expect(domainListReducer(onPage, { type: 'site', site: 3 })).toBe(onPage)
    // 翻页与改每页条数保留站点筛选。
    expect(domainListReducer(onPage, { type: 'page', page: 2 }).site).toBe(3)
  })

  it('resets to page 1 when sorting changes', () => {
    const next = domainListReducer(onPage, {
      type: 'sort',
      sort: 'expires_on',
      order: 'asc',
    })

    expect(next.sort).toBe('expires_on')
    expect(next.order).toBe('asc')
    expect(next.page).toBe(1)
  })

  it('keeps filters when only the page changes', () => {
    const next = domainListReducer(onPage, { type: 'page', page: 2 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('example')
    expect(next.status).toBe('active')
    expect(next.sort).toBe('name')
  })

  it('resets to page 1 when the page size changes', () => {
    const next = domainListReducer(onPage, { type: 'pageSize', pageSize: 100 })

    expect(next.pageSize).toBe(100)
    expect(next.page).toBe(1)
    expect(next.q).toBe('example')
    expect(next.status).toBe('active')
  })

  it('rejects page sizes outside the options and ignores the current value', () => {
    expect(domainListReducer(onPage, { type: 'pageSize', pageSize: 33 })).toBe(onPage)
    expect(domainListReducer(onPage, { type: 'pageSize', pageSize: 0 })).toBe(onPage)
    expect(domainListReducer(onPage, { type: 'pageSize', pageSize: 20 })).toBe(onPage)
  })

  it('clears search and status but keeps sorting when filters reset', () => {
    const next = domainListReducer(onPage, { type: 'resetFilters' })

    expect(next.q).toBe('')
    expect(next.status).toBe('all')
    expect(next.page).toBe(1)
    expect(next.tag).toBeNull()
    expect(next.site).toBeNull()
    expect(next.sort).toBe('name')
    expect(next.order).toBe('desc')
  })

  it('moves to the last page when total shrinks below the current page', () => {
    const next = domainListReducer(onPage, { type: 'clampPage', total: 40, pageSize: 20 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('example')
  })

  it('moves back to page 1 when the result set becomes empty', () => {
    const next = domainListReducer(onPage, { type: 'clampPage', total: 0, pageSize: 20 })

    expect(next.page).toBe(1)
  })
})

describe('clampPage', () => {
  it('keeps pages inside the available range', () => {
    expect(clampPage(5, 41, 20)).toBe(3)
    expect(clampPage(2, 20, 20)).toBe(1)
    expect(clampPage(1, 0, 20)).toBe(1)
    expect(clampPage(0, 41, 20)).toBe(1)
    expect(clampPage(2, 21, 20)).toBe(2)
  })
})

describe('hasActiveFilters', () => {
  it('counts search, status, tag and site as filters', () => {
    expect(hasActiveFilters(initialDomainListState)).toBe(false)
    expect(hasActiveFilters({ ...initialDomainListState, q: 'example' })).toBe(true)
    expect(hasActiveFilters({ ...initialDomainListState, status: 'expired' })).toBe(true)
    expect(hasActiveFilters({ ...initialDomainListState, tag: 'work' })).toBe(true)
    expect(hasActiveFilters({ ...initialDomainListState, site: 3 })).toBe(true)
    expect(hasActiveFilters({ ...initialDomainListState, sort: 'name', order: 'asc' })).toBe(false)
  })
})

describe('toDomainListParams', () => {
  it('omits empty filters and sends the default page size on first load', () => {
    expect(toDomainListParams(initialDomainListState)).toEqual({
      q: undefined,
      status: undefined,
      tag: undefined,
      site: undefined,
      sort: 'id',
      order: 'asc',
      page: 1,
      pageSize: 20,
    })
  })

  it('passes applied filters and the selected page size through', () => {
    expect(toDomainListParams(onPage)).toEqual({
      q: 'example',
      status: 'active',
      tag: 'work',
      site: 3,
      sort: 'name',
      order: 'desc',
      page: 3,
      pageSize: 20,
    })
    expect(toDomainListParams({ ...onPage, pageSize: 100 }).pageSize).toBe(100)
  })
})
