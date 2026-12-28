import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OperationLogListParams, OperationLogListTimeBasis } from '@/api'
import { initialOperationLogListState, toOperationLogListParams } from '../operation-log-list-query'
import { useOperationLogList } from '../use-operation-log-list'

interface CapturedQueryOptions {
  queryKey: readonly unknown[]
  queryFn: () => Promise<unknown>
  enabled?: boolean
  retry?: unknown
  staleTime?: unknown
  placeholderData?: unknown
}

const mocks = vi.hoisted(() => ({
  options: undefined as CapturedQueryOptions | undefined,
  listCalls: [] as OperationLogListParams[],
  listResult: undefined as unknown,
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    listOperationLogs: (params: OperationLogListParams) => {
      mocks.listCalls.push(params)
      return Promise.resolve(mocks.listResult)
    },
  }
})

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQuery: (options: CapturedQueryOptions) => {
      mocks.options = options
      return { data: undefined }
    },
  }
})

function capturedOptions(): CapturedQueryOptions | undefined {
  return mocks.options
}

function ListConsumer({ timeBasis }: { timeBasis: OperationLogListTimeBasis | null }) {
  useOperationLogList(timeBasis)
  return null
}

const basis: OperationLogListTimeBasis = {
  localDate: '2026-12-25',
  timeZoneKey: 'iana:Asia/Shanghai',
}

describe('useOperationLogList', () => {
  it('requests the default last-7-days list with time basis key, no browser offset and no placeholder data', async () => {
    mocks.options = undefined
    mocks.listCalls = []
    const response = {
      logs: [],
      total: 0,
      page: 1,
      pageSize: 20,
      range: '7d',
      from: '2026-12-18T00:00:00.000Z',
      to: '2026-12-25T00:00:00.000Z',
    }
    mocks.listResult = response

    renderToStaticMarkup(<ListConsumer timeBasis={basis} />)

    const options = capturedOptions()
    expect(options).toBeDefined()
    if (!options) throw new Error('useQuery 未被调用')
    const expectedParams = toOperationLogListParams(initialOperationLogListState)
    expect(expectedParams).not.toHaveProperty('tzOffset')
    expect(options.queryKey).toEqual(['operation-logs', 'list', expectedParams, basis])
    expect(options).not.toHaveProperty('placeholderData')
    expect(options).not.toHaveProperty('staleTime')
    expect(options.enabled).toBe(true)
    expect(mocks.listCalls).toHaveLength(0)

    const result = await options.queryFn()
    expect(mocks.listCalls).toEqual([expectedParams])
    expect(result).toEqual(response)
  })

  it('isolates query keys by local date and effective time zone and stays disabled before ready', () => {
    renderToStaticMarkup(<ListConsumer timeBasis={basis} />)
    const firstKey = capturedOptions()?.queryKey
    const sameKeyRender = (() => {
      renderToStaticMarkup(<ListConsumer timeBasis={{ ...basis }} />)
      return capturedOptions()?.queryKey
    })()
    expect(sameKeyRender).toEqual(firstKey)

    renderToStaticMarkup(<ListConsumer timeBasis={{ ...basis, localDate: '2026-12-26' }} />)
    expect(capturedOptions()?.queryKey).not.toEqual(firstKey)

    renderToStaticMarkup(<ListConsumer timeBasis={{ ...basis, timeZoneKey: 'iana:UTC' }} />)
    expect(capturedOptions()?.queryKey).not.toEqual(firstKey)
    expect(capturedOptions()?.queryKey).not.toEqual([
      'operation-logs',
      'list',
      toOperationLogListParams(initialOperationLogListState),
      basis,
    ])

    renderToStaticMarkup(<ListConsumer timeBasis={null} />)
    expect(capturedOptions()?.enabled).toBe(false)
    expect(capturedOptions()?.queryKey).toEqual([
      'operation-logs',
      'list',
      toOperationLogListParams(initialOperationLogListState),
      null,
    ])
  })
})
