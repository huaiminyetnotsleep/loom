import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { operationLogDetailQueryKey } from '@/api'
import { shouldRetryOperationLogDetail } from '../operation-log-query'
import { useOperationLogDetail } from '../use-operation-log-detail'

interface CapturedQueryOptions {
  queryKey: readonly unknown[]
  queryFn: () => Promise<unknown>
  enabled?: boolean
  retry?: unknown
  staleTime?: unknown
  placeholderData?: unknown
}

const mocks = vi.hoisted(() => ({
  options: [] as CapturedQueryOptions[],
  detailCalls: [] as number[],
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getOperationLog: (id: number) => {
      mocks.detailCalls.push(id)
      return Promise.resolve({ id })
    },
  }
})

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQuery: (options: CapturedQueryOptions) => {
      mocks.options.push(options)
      return { data: undefined }
    },
  }
})

function DetailConsumer({ id, enabled }: { id: number; enabled: boolean }) {
  useOperationLogDetail(id, enabled)
  return null
}

function renderDetailConsumer(id: number, enabled: boolean) {
  const client = new QueryClient()
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <DetailConsumer id={id} enabled={enabled} />
    </QueryClientProvider>,
  )
}

describe('useOperationLogDetail', () => {
  it('stays disabled while closed and never fetches until the query function runs', () => {
    mocks.options = []
    mocks.detailCalls = []
    renderDetailConsumer(42, false)
    const options = mocks.options[0]

    expect(options?.queryKey).toEqual(operationLogDetailQueryKey(42))
    expect(options?.enabled).toBe(false)
    expect(options?.retry).toBe(shouldRetryOperationLogDetail)
    expect(options).not.toHaveProperty('placeholderData')
    expect(options).not.toHaveProperty('staleTime')
    expect(mocks.detailCalls).toEqual([])
  })

  it('enables the by-id query when the drawer opens and loads the dedicated detail endpoint', async () => {
    mocks.options = []
    mocks.detailCalls = []
    renderDetailConsumer(7, true)
    const options = mocks.options[0]

    expect(options?.queryKey).toEqual(['operation-logs', 'detail', 7])
    expect(options?.enabled).toBe(true)
    await options?.queryFn()
    expect(mocks.detailCalls).toEqual([7])
  })
})
