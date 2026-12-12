import { describe, expect, it, vi } from 'vitest'
import { tagsQueryKey } from '../domains'
import {
  accountListQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  buildAccountListSearchParams,
  listAccountTags,
  listAccounts,
} from '../accounts'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../client')>()),
  request: mocks.request,
}))

describe('buildAccountListSearchParams', () => {
  it('serializes provided query parameters', () => {
    const search = buildAccountListSearchParams({
      q: 'github',
      tag: 'work',
      active: false,
      page: 2,
      pageSize: 50,
    })

    expect(search.toString()).toBe('q=github&tag=work&active=false&page=2&pageSize=50')
    expect(buildAccountListSearchParams({ active: true }).toString()).toBe('active=true')
  })

  it('omits empty, blank and undefined values', () => {
    const search = buildAccountListSearchParams({
      q: '   ',
      tag: undefined,
      active: undefined,
      page: undefined,
      pageSize: undefined,
    })

    expect(search.toString()).toBe('')
  })

  it('trims the search term and encodes reserved characters', () => {
    const search = buildAccountListSearchParams({ q: '  中文 & test  ' })

    expect(search.get('q')).toBe('中文 & test')
    expect(search.toString()).toContain('q=%E4%B8%AD%E6%96%87+%26+test')
  })
})

describe('listAccounts', () => {
  it('requests the accounts collection without a query string by default', async () => {
    mocks.request.mockResolvedValue({ accounts: [], total: 0, page: 1, pageSize: 50 })

    await expect(listAccounts()).resolves.toEqual({
      accounts: [],
      total: 0,
      page: 1,
      pageSize: 50,
    })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts')
  })

  it('appends the serialized filters to the request path', async () => {
    mocks.request.mockResolvedValue({ accounts: [], total: 0, page: 1, pageSize: 50 })

    await listAccounts({ q: 'git', tag: 'work', active: false, page: 3, pageSize: 20 })
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/accounts?q=git&tag=work&active=false&page=3&pageSize=20',
    )
  })
})

describe('listAccountTags', () => {
  it('requests the account-specific tag counts endpoint', async () => {
    mocks.request.mockResolvedValue({ tags: [{ name: 'work', count: 2 }] })

    await expect(listAccountTags()).resolves.toEqual({ tags: [{ name: 'work', count: 2 }] })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/tags')
  })
})

describe('query keys', () => {
  it('extends the accounts prefix so future invalidations still match', () => {
    const key = accountListQueryKey({ page: 2, q: 'git' })

    expect(key[0]).toBe(accountsQueryKey[0])
    expect(key).toEqual(['accounts', { page: 2, q: 'git' }])
  })

  it('keeps account tags separate from domain tags', () => {
    expect(accountTagsQueryKey).toEqual(['account-tags'])
    expect(accountTagsQueryKey).not.toEqual(tagsQueryKey)
    expect(accountTagsQueryKey[0]).not.toBe(accountsQueryKey[0])
  })
})
