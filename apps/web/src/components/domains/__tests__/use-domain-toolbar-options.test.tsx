import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { domainSitesQueryKey, listDomainSites, listTags, tagsQueryKey } from '@/api'
import { useDomainToolbarOptions, type DomainToolbarOptions } from '../use-domain-toolbar-options'

const mocks = vi.hoisted(() => ({
  tagsQuery: {
    data: undefined as { tags: { name: string; count: number }[] } | undefined,
    isError: false,
    refetch: vi.fn(),
  },
  sitesQuery: {
    data: undefined as { sites: { id: number; name: string; count: number }[] } | undefined,
    isError: false,
    refetch: vi.fn(),
  },
  queryOptions: [] as Record<string, unknown>[],
  retryCalls: [] as unknown[],
  tagsRetry: {
    retrying: false,
    showError: false,
    retry: vi.fn(),
  },
  sitesRetry: {
    retrying: false,
    showError: false,
    retry: vi.fn(),
  },
  result: undefined as DomainToolbarOptions | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    mocks.queryOptions.push(options)
    return options.queryKey?.[0] === 'tags' ? mocks.tagsQuery : mocks.sitesQuery
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown) => {
    mocks.retryCalls.push(query)
    return query === mocks.tagsQuery ? mocks.tagsRetry : mocks.sitesRetry
  },
}))

function OptionsConsumer() {
  mocks.result = useDomainToolbarOptions()
  return null
}

function readOptions() {
  mocks.queryOptions = []
  mocks.retryCalls = []
  renderToStaticMarkup(<OptionsConsumer />)
  const result = mocks.result
  if (!result) throw new Error('options hook did not render')
  return result
}

beforeEach(() => {
  mocks.tagsQuery = { data: undefined, isError: false, refetch: vi.fn() }
  mocks.sitesQuery = { data: undefined, isError: false, refetch: vi.fn() }
  mocks.tagsRetry = { retrying: false, showError: false, retry: vi.fn() }
  mocks.sitesRetry = { retrying: false, showError: false, retry: vi.fn() }
})

describe('useDomainToolbarOptions', () => {
  it('runs the tag and site candidate queries once with their existing keys and fetchers', () => {
    readOptions()

    expect(mocks.queryOptions).toEqual([
      { queryKey: tagsQueryKey, queryFn: listTags },
      { queryKey: domainSitesQueryKey, queryFn: listDomainSites },
    ])
    expect(mocks.retryCalls).toEqual([mocks.tagsQuery, mocks.sitesQuery])
  })

  it('returns candidate lists and stable empty arrays while data is absent', () => {
    mocks.tagsQuery.data = { tags: [{ name: 'work', count: 2 }] }
    mocks.sitesQuery.data = { sites: [{ id: 3, name: 'Namecheap', count: 2 }] }
    const loaded = readOptions()
    expect(loaded.tags).toEqual([{ name: 'work', count: 2 }])
    expect(loaded.sites).toEqual([{ id: 3, name: 'Namecheap', count: 2 }])

    mocks.tagsQuery.data = undefined
    mocks.sitesQuery.data = undefined
    const first = readOptions()
    const second = readOptions()
    expect(first.tags).toEqual([])
    expect(first.sites).toEqual([])
    expect(second.tags).toBe(first.tags)
    expect(second.sites).toBe(first.sites)
  })

  it('forwards failure, retrying and retry callbacks independently per candidate', () => {
    const retryTags = vi.fn()
    const retrySites = vi.fn()
    mocks.tagsRetry = { retrying: true, showError: true, retry: retryTags }
    mocks.sitesRetry = { retrying: false, showError: false, retry: retrySites }
    const first = readOptions()
    expect(first).toMatchObject({
      tagsFailed: true,
      sitesFailed: false,
      tagsRetrying: true,
      sitesRetrying: false,
    })
    first.retryTags()
    first.retrySites()
    expect(retryTags).toHaveBeenCalledTimes(1)
    expect(retrySites).toHaveBeenCalledTimes(1)

    mocks.tagsRetry = { retrying: false, showError: false, retry: vi.fn() }
    mocks.sitesRetry = { retrying: true, showError: true, retry: vi.fn() }
    const second = readOptions()
    expect(second).toMatchObject({
      tagsFailed: false,
      sitesFailed: true,
      tagsRetrying: false,
      sitesRetrying: true,
    })
  })
})
