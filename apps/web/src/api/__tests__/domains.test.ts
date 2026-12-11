import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client'
import {
  buildDomainListSearchParams,
  domainListQueryKey,
  domainsQueryKey,
  removeDomains,
} from '../domains'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../client')>()),
  request: mocks.request,
}))

describe('buildDomainListSearchParams', () => {
  it('serializes provided query parameters', () => {
    const search = buildDomainListSearchParams({
      status: 'expiring_soon',
      q: 'example.com',
      sort: 'expires_on',
      order: 'asc',
      page: 2,
      pageSize: 20,
      tag: 'hosting',
    })

    expect(search.toString()).toBe(
      'status=expiring_soon&q=example.com&sort=expires_on&order=asc&page=2&pageSize=20&tag=hosting',
    )
  })

  it('omits empty, blank and undefined values', () => {
    const search = buildDomainListSearchParams({
      status: undefined,
      q: '   ',
      page: undefined,
      pageSize: undefined,
    })

    expect(search.toString()).toBe('')
  })

  it('trims the search term and encodes reserved characters', () => {
    const search = buildDomainListSearchParams({ q: '  中文 & test  ' })

    expect(search.get('q')).toBe('中文 & test')
    expect(search.toString()).toContain('q=%E4%B8%AD%E6%96%87+%26+test')
  })
})

describe('domainListQueryKey', () => {
  it('extends the shared prefix so existing invalidations still match', () => {
    const key = domainListQueryKey({ page: 2, q: 'example' })

    expect(key[0]).toBe(domainsQueryKey[0])
    expect(key).toEqual(['domains', { page: 2, q: 'example' }])
  })
})

describe('removeDomains', () => {
  it('counts every fulfilled request as deleted', async () => {
    mocks.request.mockResolvedValue(undefined)
    await expect(removeDomains([1, 2])).resolves.toEqual({ deleted: [1, 2], failed: [] })
  })

  it('counts 404 responses as deleted because the record is already gone', async () => {
    mocks.request
      .mockRejectedValueOnce(new ApiError(404, 'not_found'))
      .mockResolvedValueOnce(undefined)
    await expect(removeDomains([7, 8])).resolves.toEqual({ deleted: [7, 8], failed: [] })
  })

  it('collects non-404 failures without aborting the rest', async () => {
    mocks.request
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError(500, 'request_failed'))
      .mockResolvedValueOnce(undefined)
    await expect(removeDomains([1, 2, 3])).resolves.toEqual({ deleted: [1, 3], failed: [2] })
  })
})
