import { describe, expect, it, vi } from 'vitest'
import { tagsQueryKey } from '../domains'
import {
  accountEmailsQueryKey,
  accountListQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  buildAccountListSearchParams,
  createAccount,
  listAccountEmails,
  listAccountSites,
  listAccountTags,
  listAccounts,
  removeAccount,
  updateAccount,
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
      site: 3,
      email: 'dev@example.com',
      active: false,
      page: 2,
      pageSize: 50,
    })

    expect(search.toString()).toBe(
      'q=github&tag=work&site=3&email=dev%40example.com&active=false&page=2&pageSize=50',
    )
    expect(buildAccountListSearchParams({ active: true }).toString()).toBe('active=true')
  })

  it('omits empty, blank and undefined values', () => {
    const search = buildAccountListSearchParams({
      q: '   ',
      tag: undefined,
      site: undefined,
      email: undefined,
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

    await listAccounts({
      q: 'git',
      tag: 'work',
      site: 5,
      email: 'dev@example.com',
      active: false,
      page: 3,
      pageSize: 20,
    })
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/accounts?q=git&tag=work&site=5&email=dev%40example.com&active=false&page=3&pageSize=20',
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

describe('listAccountSites', () => {
  it('requests the account-sites endpoint with site counts', async () => {
    mocks.request.mockResolvedValue({ sites: [{ id: 3, name: 'GitHub', count: 2 }] })

    await expect(listAccountSites()).resolves.toEqual({
      sites: [{ id: 3, name: 'GitHub', count: 2 }],
    })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/sites')
  })
})

describe('listAccountEmails', () => {
  it('requests the account-emails endpoint with email counts', async () => {
    mocks.request.mockResolvedValue({ emails: [{ email: 'dev@example.com', count: 2 }] })

    await expect(listAccountEmails()).resolves.toEqual({
      emails: [{ email: 'dev@example.com', count: 2 }],
    })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/emails')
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

  it('keeps account site candidates on their own key', () => {
    expect(accountSitesQueryKey).toEqual(['account-sites'])
    expect(accountSitesQueryKey[0]).not.toBe(accountsQueryKey[0])
    expect(accountSitesQueryKey[0]).not.toBe(accountTagsQueryKey[0])
  })

  it('keeps account email candidates on their own key', () => {
    expect(accountEmailsQueryKey).toEqual(['account-emails'])
    expect(accountEmailsQueryKey[0]).not.toBe(accountsQueryKey[0])
    expect(accountEmailsQueryKey[0]).not.toBe(accountTagsQueryKey[0])
    expect(accountEmailsQueryKey[0]).not.toBe(accountSitesQueryKey[0])
  })
})

describe('createAccount', () => {
  it('posts the normalized input as JSON to the collection', async () => {
    mocks.request.mockResolvedValue({ id: 1 })
    const input = {
      name: 'GitHub 工作号',
      identifier: '007-Dev@example.com',
      email: null,
      tags: ['work'],
      site_ids: [],
      password_location: null,
      notes: null,
      is_active: true,
    }

    await expect(createAccount(input)).resolves.toEqual({ id: 1 })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  })
})

describe('updateAccount', () => {
  it('patches the record with explicit nulls for cleared fields', async () => {
    mocks.request.mockResolvedValue({ id: 7 })
    const patch = {
      name: null,
      identifier: 'ops@example.com',
      email: null,
      tags: [],
      password_location: '1Password / 个人',
      notes: null,
      is_active: false,
    }

    await expect(updateAccount(7, patch)).resolves.toEqual({ id: 7 })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/7', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  })

  it('accepts a toggle patch with only is_active', async () => {
    mocks.request.mockResolvedValue({ id: 7 })

    await updateAccount(7, { is_active: true })
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/7', {
      method: 'PATCH',
      body: JSON.stringify({ is_active: true }),
    })
  })
})

describe('removeAccount', () => {
  it('sends DELETE to the record path and resolves without a body', async () => {
    mocks.request.mockResolvedValue(undefined)

    await expect(removeAccount(9)).resolves.toBeUndefined()
    expect(mocks.request).toHaveBeenCalledWith('/api/accounts/9', { method: 'DELETE' })
  })
})
