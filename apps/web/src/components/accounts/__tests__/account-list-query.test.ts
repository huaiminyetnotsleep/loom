import { describe, expect, it } from 'vitest'
import {
  accountListReducer,
  hasActiveFilters,
  initialAccountListState,
  toAccountListParams,
  type AccountListState,
} from '../account-list-query'

const onPage: AccountListState = {
  q: 'github',
  tag: 'work',
  site: 7,
  email: 'dev@example.com',
  active: 'inactive',
  page: 3,
  pageSize: 50,
}

describe('accountListReducer', () => {
  it('resets to page 1 when the search term changes and trims it', () => {
    const next = accountListReducer(onPage, { type: 'search', q: '  new term  ' })

    expect(next.q).toBe('new term')
    expect(next.page).toBe(1)
    expect(next.tag).toBe('work')
  })

  it('keeps the page when the search term is unchanged', () => {
    expect(accountListReducer(onPage, { type: 'search', q: ' github ' })).toBe(onPage)
  })

  it('resets to page 1 when the tag changes and clears it with other filters', () => {
    const filtered = accountListReducer(onPage, { type: 'tag', tag: '家庭' })
    expect(filtered.tag).toBe('家庭')
    expect(filtered.page).toBe(1)
    const cleared = accountListReducer(filtered, { type: 'resetFilters' })
    expect(cleared.tag).toBeNull()
    expect(cleared.active).toBe('all')
  })

  it('keeps the state when the tag is unchanged', () => {
    expect(accountListReducer(onPage, { type: 'tag', tag: 'work' })).toBe(onPage)
  })

  it('resets to page 1 when the site filter changes and clears it back to null', () => {
    const filtered = accountListReducer(onPage, { type: 'site', site: 3 })
    expect(filtered.site).toBe(3)
    expect(filtered.page).toBe(1)

    const cleared = accountListReducer(filtered, { type: 'site', site: null })
    expect(cleared.site).toBeNull()
    expect(cleared.page).toBe(1)
  })

  it('keeps the state when the site filter is unchanged', () => {
    expect(accountListReducer(onPage, { type: 'site', site: 7 })).toBe(onPage)
  })

  it('resets to page 1 when the email filter changes and normalizes it to lowercase', () => {
    const filtered = accountListReducer(onPage, { type: 'email', email: 'New@Example.com' })
    expect(filtered.email).toBe('new@example.com')
    expect(filtered.page).toBe(1)

    const cleared = accountListReducer(filtered, { type: 'email', email: null })
    expect(cleared.email).toBeNull()
    expect(cleared.page).toBe(1)
  })

  it('keeps the state when the email filter is unchanged', () => {
    expect(accountListReducer(onPage, { type: 'email', email: 'DEV@EXAMPLE.COM' })).toBe(onPage)
  })

  it('resets to page 1 when the active filter changes', () => {
    const next = accountListReducer(onPage, { type: 'active', active: 'active' })

    expect(next.active).toBe('active')
    expect(next.page).toBe(1)
  })

  it('keeps filters when only the page changes', () => {
    const next = accountListReducer(onPage, { type: 'page', page: 2 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('github')
    expect(next.tag).toBe('work')
    expect(next.active).toBe('inactive')
  })

  it('resets to page 1 when the page size changes', () => {
    const next = accountListReducer(onPage, { type: 'pageSize', pageSize: 20 })

    expect(next.pageSize).toBe(20)
    expect(next.page).toBe(1)
    expect(next.q).toBe('github')
    expect(next.tag).toBe('work')
  })

  it('rejects page sizes outside the options and ignores the current value', () => {
    expect(accountListReducer(onPage, { type: 'pageSize', pageSize: 33 })).toBe(onPage)
    expect(accountListReducer(onPage, { type: 'pageSize', pageSize: 0 })).toBe(onPage)
    expect(accountListReducer(onPage, { type: 'pageSize', pageSize: 50 })).toBe(onPage)
  })

  it('clears search, tag, site, email and active filters when filters reset', () => {
    const next = accountListReducer(onPage, { type: 'resetFilters' })

    expect(next.q).toBe('')
    expect(next.tag).toBeNull()
    expect(next.site).toBeNull()
    expect(next.email).toBeNull()
    expect(next.active).toBe('all')
    expect(next.page).toBe(1)
  })

  it('moves to the last page when total shrinks below the current page', () => {
    const next = accountListReducer(onPage, { type: 'clampPage', total: 60, pageSize: 50 })

    expect(next.page).toBe(2)
    expect(next.q).toBe('github')
  })

  it('moves back to page 1 when the result set becomes empty', () => {
    const next = accountListReducer(onPage, { type: 'clampPage', total: 0, pageSize: 50 })

    expect(next.page).toBe(1)
  })
})

describe('hasActiveFilters', () => {
  it('counts search, tag, site, email and active as filters', () => {
    expect(hasActiveFilters(initialAccountListState)).toBe(false)
    expect(hasActiveFilters({ ...initialAccountListState, q: 'github' })).toBe(true)
    expect(hasActiveFilters({ ...initialAccountListState, tag: 'work' })).toBe(true)
    expect(hasActiveFilters({ ...initialAccountListState, site: 3 })).toBe(true)
    expect(hasActiveFilters({ ...initialAccountListState, email: 'dev@example.com' })).toBe(true)
    expect(hasActiveFilters({ ...initialAccountListState, active: 'inactive' })).toBe(true)
  })
})

describe('toAccountListParams', () => {
  it('omits empty filters and sends the default page size on first load', () => {
    expect(toAccountListParams(initialAccountListState)).toEqual({
      q: undefined,
      tag: undefined,
      site: undefined,
      email: undefined,
      active: undefined,
      page: 1,
      pageSize: 20,
    })
  })

  it('passes applied filters, the selected page size and maps active to a boolean', () => {
    expect(toAccountListParams(onPage)).toEqual({
      q: 'github',
      tag: 'work',
      site: 7,
      email: 'dev@example.com',
      active: false,
      page: 3,
      pageSize: 50,
    })
    expect(toAccountListParams({ ...onPage, active: 'active' }).active).toBe(true)
    expect(toAccountListParams({ ...onPage, pageSize: 100 }).pageSize).toBe(100)
  })
})
