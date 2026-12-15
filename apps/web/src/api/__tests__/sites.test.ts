import { describe, expect, it, vi } from 'vitest'
import {
  buildSiteListSearchParams,
  createSite,
  listSites,
  removeSite,
  siteListQueryKey,
  sitesQueryKey,
  updateSite,
} from '../sites'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../client')>()),
  request: mocks.request,
}))

describe('buildSiteListSearchParams', () => {
  it('serializes provided query parameters', () => {
    const search = buildSiteListSearchParams({
      q: 'example.com',
      category: '博客',
      active: false,
      page: 2,
      pageSize: 50,
    })

    expect(search.toString()).toBe(
      'q=example.com&category=%E5%8D%9A%E5%AE%A2&active=false&page=2&pageSize=50',
    )
  })

  it('omits empty, blank and undefined values', () => {
    const search = buildSiteListSearchParams({
      q: '   ',
      category: undefined,
      active: undefined,
      page: undefined,
      pageSize: undefined,
    })

    expect(search.toString()).toBe('')
  })

  it('serializes the active filter as a string boolean', () => {
    expect(buildSiteListSearchParams({ active: true }).get('active')).toBe('true')
    expect(buildSiteListSearchParams({ active: false }).get('active')).toBe('false')
  })

  it('trims the search term and category and encodes reserved characters', () => {
    const search = buildSiteListSearchParams({ q: '  中文 & test  ', category: ' dev blog ' })

    expect(search.get('q')).toBe('中文 & test')
    expect(search.get('category')).toBe('dev blog')
    expect(search.toString()).toContain('q=%E4%B8%AD%E6%96%87+%26+test')
  })
})

describe('siteListQueryKey', () => {
  it('extends the shared prefix so existing invalidations still match', () => {
    const key = siteListQueryKey({ page: 2, q: 'example' })

    expect(key[0]).toBe(sitesQueryKey[0])
    expect(key).toEqual(['sites', { page: 2, q: 'example' }])
  })
})

describe('listSites', () => {
  it('requests /api/sites without a query string by default', async () => {
    mocks.request.mockResolvedValue({ sites: [], total: 0, page: 1, pageSize: 50 })
    await listSites()
    expect(mocks.request).toHaveBeenCalledWith('/api/sites', undefined)
  })

  it('appends the built search params', async () => {
    mocks.request.mockResolvedValue({ sites: [], total: 0, page: 1, pageSize: 50 })
    await listSites({ q: 'nas', active: true, page: 3 })
    expect(mocks.request).toHaveBeenCalledWith('/api/sites?q=nas&active=true&page=3', undefined)
  })

  it('forwards request options such as an abort signal', async () => {
    mocks.request.mockResolvedValue({ sites: [], total: 0, page: 1, pageSize: 50 })
    const controller = new AbortController()
    await listSites({ q: 'nas' }, { signal: controller.signal })
    expect(mocks.request).toHaveBeenCalledWith('/api/sites?q=nas', {
      signal: controller.signal,
    })
  })
})

describe('createSite', () => {
  it('posts the site body to /api/sites', async () => {
    mocks.request.mockResolvedValue({ id: 1 })
    const input = {
      name: 'Home NAS',
      url: 'http://nas.local:5000',
      category: '家庭服务',
      icon_url: null,
      notes: null,
    }
    await createSite(input)
    expect(mocks.request).toHaveBeenCalledWith('/api/sites', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  })
})

describe('updateSite', () => {
  it('patches the given fields to /api/sites/:id', async () => {
    mocks.request.mockResolvedValue({ id: 7 })
    await updateSite(7, { is_active: false, category: null })
    expect(mocks.request).toHaveBeenCalledWith('/api/sites/7', {
      method: 'PATCH',
      body: JSON.stringify({ is_active: false, category: null }),
    })
  })
})

describe('removeSite', () => {
  it('deletes /api/sites/:id', async () => {
    mocks.request.mockResolvedValue(undefined)
    await removeSite(9)
    expect(mocks.request).toHaveBeenCalledWith('/api/sites/9', { method: 'DELETE' })
  })
})
