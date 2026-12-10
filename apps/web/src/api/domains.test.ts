import { describe, expect, it } from 'vitest'
import { buildDomainListSearchParams, domainListQueryKey, domainsQueryKey } from './domains'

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
