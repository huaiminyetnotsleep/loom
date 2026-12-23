import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  listAccountEmails,
  listAccountSites,
  listAccountTags,
} from '@/api'
import {
  useAccountToolbarOptions,
  type AccountToolbarOptions,
} from '../use-account-toolbar-options'

interface QueryResult {
  data: unknown
}

const mocks = vi.hoisted(() => ({
  tagsQuery: { data: undefined } as QueryResult,
  sitesQuery: { data: undefined } as QueryResult,
  emailsQuery: { data: undefined } as QueryResult,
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
  emailsRetry: {
    retrying: false,
    showError: false,
    retry: vi.fn(),
  },
  result: undefined as AccountToolbarOptions | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    mocks.queryOptions.push(options)
    if (options.queryKey?.[0] === 'account-tags') return mocks.tagsQuery
    if (options.queryKey?.[0] === 'account-sites') return mocks.sitesQuery
    return mocks.emailsQuery
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown) => {
    mocks.retryCalls.push(query)
    if (query === mocks.tagsQuery) return mocks.tagsRetry
    if (query === mocks.sitesQuery) return mocks.sitesRetry
    return mocks.emailsRetry
  },
}))

function OptionsConsumer() {
  mocks.result = useAccountToolbarOptions()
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
  mocks.tagsQuery = { data: undefined }
  mocks.sitesQuery = { data: undefined }
  mocks.emailsQuery = { data: undefined }
  mocks.tagsRetry = { retrying: false, showError: false, retry: vi.fn() }
  mocks.sitesRetry = { retrying: false, showError: false, retry: vi.fn() }
  mocks.emailsRetry = { retrying: false, showError: false, retry: vi.fn() }
})

describe('useAccountToolbarOptions', () => {
  it('runs the tag, site and email candidate queries once with their existing keys and fetchers', () => {
    readOptions()

    expect(mocks.queryOptions).toEqual([
      { queryKey: accountTagsQueryKey, queryFn: listAccountTags },
      { queryKey: accountSitesQueryKey, queryFn: listAccountSites },
      { queryKey: accountEmailsQueryKey, queryFn: listAccountEmails },
    ])
    expect(mocks.retryCalls).toEqual([mocks.tagsQuery, mocks.sitesQuery, mocks.emailsQuery])
  })

  it('returns candidate lists and stable empty arrays while data is absent', () => {
    mocks.tagsQuery.data = { tags: [{ name: 'work', count: 2 }] }
    mocks.sitesQuery.data = { sites: [{ id: 3, name: 'Namecheap', count: 2 }] }
    mocks.emailsQuery.data = { emails: [{ email: 'Dev@Example.com', count: 1 }] }
    const loaded = readOptions()
    expect(loaded.tags).toEqual([{ name: 'work', count: 2 }])
    expect(loaded.sites).toEqual([{ id: 3, name: 'Namecheap', count: 2 }])
    expect(loaded.emails).toEqual([{ email: 'Dev@Example.com', count: 1 }])
    expect(loaded.sitesLoaded).toBe(true)
    expect(loaded.emailsLoaded).toBe(true)

    mocks.tagsQuery.data = undefined
    mocks.sitesQuery.data = undefined
    mocks.emailsQuery.data = undefined
    const first = readOptions()
    const second = readOptions()
    expect(first.tags).toEqual([])
    expect(first.sites).toEqual([])
    expect(first.emails).toEqual([])
    expect(second.tags).toBe(first.tags)
    expect(second.sites).toBe(first.sites)
    expect(second.emails).toBe(first.emails)
    expect(first.sitesLoaded).toBe(false)
    expect(first.emailsLoaded).toBe(false)
  })

  it('treats candidates as loaded only after an authoritative snapshot exists', () => {
    // 尚无数据（加载中、初次失败或重试中）：不能把未取到的候选当成权威快照。
    mocks.sitesQuery = { data: undefined }
    mocks.emailsQuery = { data: undefined }
    const missing = readOptions()
    expect(missing.sitesLoaded).toBe(false)
    expect(missing.emailsLoaded).toBe(false)

    // 已有成功取得的缓存快照（即使后续刷新失败，data 仍在）：仍可判断缺失。
    mocks.sitesQuery = { data: { sites: [] } }
    mocks.emailsQuery = { data: { emails: [] } }
    const cached = readOptions()
    expect(cached.sitesLoaded).toBe(true)
    expect(cached.emailsLoaded).toBe(true)
  })

  it('forwards failure, retrying and retry callbacks independently per candidate', () => {
    const retryTags = vi.fn()
    const retrySites = vi.fn()
    const retryEmails = vi.fn()
    mocks.tagsRetry = { retrying: true, showError: true, retry: retryTags }
    mocks.sitesRetry = { retrying: false, showError: true, retry: retrySites }
    mocks.emailsRetry = { retrying: false, showError: false, retry: retryEmails }
    const first = readOptions()
    expect(first).toMatchObject({
      tagsFailed: true,
      sitesFailed: true,
      emailsFailed: false,
      tagsRetrying: true,
      sitesRetrying: false,
      emailsRetrying: false,
    })
    first.retryTags()
    first.retrySites()
    first.retryEmails()
    expect(retryTags).toHaveBeenCalledTimes(1)
    expect(retrySites).toHaveBeenCalledTimes(1)
    expect(retryEmails).toHaveBeenCalledTimes(1)

    mocks.tagsRetry = { retrying: false, showError: false, retry: vi.fn() }
    mocks.sitesRetry = { retrying: true, showError: true, retry: vi.fn() }
    mocks.emailsRetry = { retrying: true, showError: true, retry: vi.fn() }
    const second = readOptions()
    expect(second).toMatchObject({
      tagsFailed: false,
      sitesFailed: true,
      emailsFailed: true,
      tagsRetrying: false,
      sitesRetrying: true,
      emailsRetrying: true,
    })
  })
})
