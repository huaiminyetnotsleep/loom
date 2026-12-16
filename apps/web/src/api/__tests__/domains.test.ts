import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client'
import {
  buildDomainListSearchParams,
  batchDeleteDomains,
  domainListQueryKey,
  domainSitesQueryKey,
  domainsQueryKey,
  listDomainSites,
  tagsQueryKey,
} from '../domains'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../client')>()),
  request: mocks.request,
}))

// mock 是模块级的：用例之间清掉调用记录，避免相互污染调用次数断言。
beforeEach(() => {
  mocks.request.mockClear()
})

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
      site: 3,
    })

    expect(search.toString()).toBe(
      'status=expiring_soon&q=example.com&sort=expires_on&order=asc&page=2&pageSize=20&tag=hosting&site=3',
    )
  })

  it('omits empty, blank and undefined values', () => {
    const search = buildDomainListSearchParams({
      status: undefined,
      q: '   ',
      page: undefined,
      pageSize: undefined,
      site: undefined,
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

describe('listDomainSites', () => {
  it('requests the domain-sites endpoint with domain counts', async () => {
    mocks.request.mockResolvedValue({ sites: [{ id: 3, name: 'Namecheap', count: 2 }] })

    await expect(listDomainSites()).resolves.toEqual({
      sites: [{ id: 3, name: 'Namecheap', count: 2 }],
    })
    expect(mocks.request).toHaveBeenCalledWith('/api/domain-sites')
  })

  it('keeps the domain site candidates on their own key, separate from lists and tags', () => {
    expect(domainSitesQueryKey).toEqual(['domain-sites'])
    expect(domainSitesQueryKey[0]).not.toBe(domainsQueryKey[0])
    expect(domainSitesQueryKey[0]).not.toBe(tagsQueryKey[0])
  })
})

describe('batchDeleteDomains', () => {
  it('sends one POST carrying every id and name snapshot, and returns the deleted count', async () => {
    mocks.request.mockResolvedValue({ deletedCount: 2 })
    const items = [
      { id: 1, name: 'alpha.example.com' },
      { id: 2, name: 'beta.example.com' },
    ]
    await expect(batchDeleteDomains(items)).resolves.toEqual({ deletedCount: 2 })

    // 一次请求整批删除（不是并发 N 个单删），载荷携带 id 与名称快照。
    expect(mocks.request).toHaveBeenCalledTimes(1)
    expect(mocks.request).toHaveBeenCalledWith('/api/domains/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ domainIds: items }),
    })
  })

  it('propagates the server error so the caller can tell a conflict from other failures', async () => {
    const conflict = new ApiError(409, 'batch_conflict')
    mocks.request.mockRejectedValue(conflict)
    await expect(batchDeleteDomains([{ id: 1, name: 'alpha.example.com' }])).rejects.toBe(conflict)
  })
})
