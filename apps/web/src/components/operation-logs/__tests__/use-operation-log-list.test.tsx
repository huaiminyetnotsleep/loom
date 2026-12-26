import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OperationLogListParams } from '@/api'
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

function ListConsumer() {
  useOperationLogList()
  return null
}

describe('useOperationLogList', () => {
  it('requests the default last-7-days list with default paging and no placeholder data', async () => {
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

    renderToStaticMarkup(<ListConsumer />)

    const options = capturedOptions()
    expect(options).toBeDefined()
    if (!options) throw new Error('useQuery 未被调用')
    const expectedParams = toOperationLogListParams(initialOperationLogListState)
    expect(options.queryKey).toEqual(['operation-logs', 'list', expectedParams])
    expect(options).not.toHaveProperty('placeholderData')
    expect(options).not.toHaveProperty('staleTime')
    expect(options.enabled).toBe(true)
    expect(mocks.listCalls).toHaveLength(0)

    const result = await options.queryFn()
    expect(mocks.listCalls).toEqual([expectedParams])
    expect(result).toEqual(response)
  })
})
