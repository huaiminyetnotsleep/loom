import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listSiteCategories, siteCategoriesQueryKey } from '@/api'
import { useSiteToolbarOptions, type SiteToolbarOptions } from '../use-site-toolbar-options'

interface QueryResult {
  data: unknown
}

const mocks = vi.hoisted(() => ({
  categoriesQuery: { data: undefined } as QueryResult,
  queryOptions: [] as Record<string, unknown>[],
  retryCalls: [] as unknown[],
  categoriesRetry: {
    retrying: false,
    showError: false,
    retry: vi.fn(),
  },
  result: undefined as SiteToolbarOptions | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: readonly unknown[] }) => {
    mocks.queryOptions.push(options)
    return mocks.categoriesQuery
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown) => {
    mocks.retryCalls.push(query)
    return mocks.categoriesRetry
  },
}))

function OptionsConsumer() {
  mocks.result = useSiteToolbarOptions()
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
  mocks.categoriesQuery = { data: undefined }
  mocks.categoriesRetry = { retrying: false, showError: false, retry: vi.fn() }
})

describe('useSiteToolbarOptions', () => {
  it('runs the category candidate query once with its existing key and fetcher', () => {
    readOptions()

    expect(mocks.queryOptions).toEqual([
      { queryKey: siteCategoriesQueryKey, queryFn: listSiteCategories },
    ])
    expect(mocks.retryCalls).toEqual([mocks.categoriesQuery])
  })

  it('returns category options and a stable empty array while data is absent', () => {
    mocks.categoriesQuery.data = { categories: [{ name: '工具', count: 2 }] }
    const loaded = readOptions()
    expect(loaded.categories).toEqual([{ name: '工具', count: 2 }])

    mocks.categoriesQuery.data = undefined
    const first = readOptions()
    const second = readOptions()
    expect(first.categories).toEqual([])
    expect(second.categories).toBe(first.categories)
  })

  it('forwards failure, retrying and retry callbacks', () => {
    const retryCategories = vi.fn()
    mocks.categoriesRetry = { retrying: true, showError: true, retry: retryCategories }
    const loading = readOptions()
    expect(loading).toMatchObject({
      categoriesFailed: true,
      categoriesRetrying: true,
    })
    loading.retryCategories()
    expect(retryCategories).toHaveBeenCalledTimes(1)

    mocks.categoriesRetry = { retrying: false, showError: false, retry: vi.fn() }
    const healthy = readOptions()
    expect(healthy).toMatchObject({
      categoriesFailed: false,
      categoriesRetrying: false,
    })
  })
})
