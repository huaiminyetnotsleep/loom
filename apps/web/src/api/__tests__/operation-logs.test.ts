import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildOperationLogListSearchParams,
  getOperationLog,
  listOperationLogs,
  operationLogDetailQueryKey,
  operationLogListQueryKey,
  operationLogsQueryKey,
} from '../operation-logs'
import { setUnauthorizedHandler } from '../client'
import { queryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth'

vi.mock('@/components/shared/app-toast', () => ({ dismiss: vi.fn() }))

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const unauthorized = vi.fn()

beforeEach(() => {
  queryClient.clear()
  useAuthStore.setState({
    initialized: true,
    isSetup: true,
    authStateUnavailable: false,
    isAuthenticated: true,
  })
  setUnauthorizedHandler(unauthorized)
  unauthorized.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('operation log query keys', () => {
  it('shares one prefix for list and detail keys and distinguishes parameters and ids', () => {
    const paramsA = { range: '7d' as const, page: 1, pageSize: 20 }
    const paramsB = { range: '7d' as const, page: 2, pageSize: 20 }
    const listA = operationLogListQueryKey(paramsA)
    const listB = operationLogListQueryKey(paramsB)
    const detailOne = operationLogDetailQueryKey(1)
    const detailTwo = operationLogDetailQueryKey(2)

    expect(listA.slice(0, operationLogsQueryKey.length)).toEqual([...operationLogsQueryKey])
    expect(detailOne.slice(0, operationLogsQueryKey.length)).toEqual([...operationLogsQueryKey])
    expect(listA).not.toEqual(listB)
    expect(detailOne).not.toEqual(detailTwo)
    expect(listA).not.toEqual(detailOne)
  })

  it('isolates list caches by system local date and effective time zone even with identical params', () => {
    const params = { range: 'today' as const, page: 1, pageSize: 20 }
    const base = { localDate: '2026-12-25', timeZoneKey: 'iana:Asia/Shanghai' }
    const nextDay = { ...base, localDate: '2026-12-26' }
    const sameDateOtherZone = { ...base, timeZoneKey: 'fixed:0' }
    const key = operationLogListQueryKey(params, base)

    expect(operationLogListQueryKey(params, base)).toEqual(key)
    expect(operationLogListQueryKey(params, nextDay)).not.toEqual(key)
    expect(operationLogListQueryKey(params, sameDateOtherZone)).not.toEqual(key)
    expect(operationLogListQueryKey(params)).not.toEqual(key)
  })

  it('leaves caches clearable through the shared query client on logout/session expiry', () => {
    const client = new QueryClient()
    const listKey = operationLogListQueryKey({ range: '7d', page: 1, pageSize: 20 })
    client.setQueryData(listKey, { logs: [], total: 0 })
    client.setQueryData(operationLogDetailQueryKey(7), { id: 7 })
    client.clear()
    expect(client.getQueryData(listKey)).toBeUndefined()
    expect(client.getQueryData(operationLogDetailQueryKey(7))).toBeUndefined()
  })
})

describe('buildOperationLogListSearchParams', () => {
  it('serializes every supported parameter without browser time zone offset', () => {
    const search = buildOperationLogListSearchParams({
      range: 'today',
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      q: '  example.com  ',
      page: 2,
      pageSize: 50,
    })

    expect(Object.fromEntries(search.entries())).toEqual({
      range: 'today',
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      q: 'example.com',
      page: '2',
      pageSize: '50',
    })
    expect(search.has('tzOffset')).toBe(false)
    expect(buildOperationLogListSearchParams({ range: 'today' }).has('tzOffset')).toBe(false)
    expect(buildOperationLogListSearchParams({ range: 'today', page: 1 }).get('page')).toBe('1')
  })

  it('omits empty, blank and undefined fields', () => {
    const search = buildOperationLogListSearchParams({
      range: undefined,
      result: undefined,
      module: undefined,
      action: undefined,
      q: '   ',
      page: undefined,
      pageSize: undefined,
    })
    expect(search.toString()).toBe('')
  })

  it('keeps literal search text (including % _ \\ and 253 characters) without client-side reinterpretation', () => {
    const special = '  a_b%c\\d*?  '
    const search = buildOperationLogListSearchParams({ q: special, range: '7d' })
    expect(search.get('q')).toBe('a_b%c\\d*?')

    const longest = 'a'.repeat(253)
    const longestSearch = buildOperationLogListSearchParams({ q: longest, range: '7d' })
    expect(longestSearch.get('q')).toBe(longest)
    expect(longestSearch.get('q')).toHaveLength(253)
  })
})

describe('operation log requests', () => {
  it('GETs the list with the built query string and same-origin credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        logs: [],
        total: 0,
        page: 2,
        pageSize: 50,
        range: 'today',
        from: '2026-12-24T16:00:00.000Z',
        to: '2026-12-25T16:00:00.000Z',
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await listOperationLogs({
      range: 'today',
      result: 'partial',
      module: 'sites',
      action: 'set_accounts',
      q: '站点 A',
      page: 2,
      pageSize: 50,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      '/api/operation-logs?range=today&result=partial&module=sites&action=set_accounts&q=%E7%AB%99%E7%82%B9+A&page=2&pageSize=50',
    )
    expect(url).not.toContain('tzOffset')
    expect(init.credentials).toBe('same-origin')
  })

  it('falls back to the bare list endpoint when there are no query parameters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}))
    vi.stubGlobal('fetch', fetchMock)

    await listOperationLogs()

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/operation-logs')
  })

  it('GETs a single detail by id through the dedicated endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { id: 42 }))
    vi.stubGlobal('fetch', fetchMock)

    await getOperationLog(42)

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/operation-logs/42')
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).credentials).toBe('same-origin')
  })

  it('expires the session and clears cached operation logs when list or detail returns 401', async () => {
    setUnauthorizedHandler(() => useAuthStore.getState().expire())
    const listKey = operationLogListQueryKey({ range: '7d', page: 1, pageSize: 20 })
    const detailKey = operationLogDetailQueryKey(101)
    queryClient.setQueryData(listKey, { logs: [{ id: 101 }], total: 1 })
    queryClient.setQueryData(detailKey, { id: 101 })
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(401, { error: 'unauthorized' })))
    vi.stubGlobal('fetch', fetchMock)

    await expect(listOperationLogs({ range: '7d', page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 401,
    })
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(queryClient.getQueryData(listKey)).toBeUndefined()
    expect(queryClient.getQueryData(detailKey)).toBeUndefined()

    useAuthStore.setState({ isAuthenticated: true })
    queryClient.setQueryData(detailKey, { id: 101 })
    await expect(getOperationLog(101)).rejects.toMatchObject({ status: 401 })
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(queryClient.getQueryData(detailKey)).toBeUndefined()
  })
})
