import { beforeEach, describe, expect, it, vi } from 'vitest'
import { taskLogDetailQueryKey } from '@/api'
import { shouldRetryTaskLogDetail } from '../task-log-query'
import { useTaskLogDetail } from '../use-task-log-detail'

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
  refetch: vi.fn(() => Promise.resolve()),
  refs: [] as { current: unknown }[],
  refIndex: 0,
  queryClient: {
    getQueryState: vi.fn(() => undefined),
    getQueryCache: vi.fn(() => ({ subscribe: vi.fn() })),
  },
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    getTaskLog: (id: number) => {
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
      return { data: undefined, refetch: mocks.refetch }
    },
    useQueryClient: () => mocks.queryClient,
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: <T,>(initial: T) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index] as { current: T }
    },
    useCallback: <T extends (...args: never[]) => unknown>(callback: T) => callback,
    useEffect: (create: () => void | (() => void)) => {
      create()
    },
    useSyncExternalStore: <T,>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
  }
})

function renderDetail(id: number, enabled: boolean, refreshToken = 0) {
  mocks.refIndex = 0
  return useTaskLogDetail(id, enabled, refreshToken)
}

beforeEach(() => {
  mocks.options = []
  mocks.detailCalls = []
  mocks.refetch.mockClear()
  mocks.refs = []
  mocks.refIndex = 0
})

describe('useTaskLogDetail', () => {
  it('stays disabled while closed and never fetches until the query function runs', () => {
    renderDetail(42, false)
    const options = mocks.options[0]

    expect(options?.queryKey).toEqual(taskLogDetailQueryKey(42))
    expect(options?.enabled).toBe(false)
    expect(options?.retry).toBe(shouldRetryTaskLogDetail)
    expect(options).not.toHaveProperty('placeholderData')
    expect(options).not.toHaveProperty('staleTime')
    expect(mocks.detailCalls).toEqual([])
    expect(mocks.refetch).not.toHaveBeenCalled()
  })

  it('enables the by-id query when the drawer opens and loads the dedicated detail endpoint', async () => {
    renderDetail(7, true)
    const options = mocks.options[0]

    expect(options?.queryKey).toEqual(['task-logs', 'detail', 7])
    expect(options?.enabled).toBe(true)
    await options?.queryFn()
    expect(mocks.detailCalls).toEqual([7])
  })

  it('refetches once when refreshToken changes while open and ignores unchanged tokens', () => {
    renderDetail(7, true, 0)
    expect(mocks.refetch).not.toHaveBeenCalled()

    renderDetail(7, true, 1)
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.refetch).toHaveBeenLastCalledWith({ cancelRefetch: true })

    // 相同 token 重渲染不重复请求。
    renderDetail(7, true, 1)
    expect(mocks.refetch).toHaveBeenCalledTimes(1)

    renderDetail(7, true, 2)
    expect(mocks.refetch).toHaveBeenCalledTimes(2)
  })

  it('does not refetch an update that happened while closed, and does not refetch on reopen for the same token', () => {
    renderDetail(7, true, 0)
    renderDetail(7, false, 1)
    expect(mocks.refetch).not.toHaveBeenCalled()

    renderDetail(7, true, 1)
    expect(mocks.refetch).not.toHaveBeenCalled()

    renderDetail(7, true, 2)
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
    expect(mocks.refetch).toHaveBeenLastCalledWith({ cancelRefetch: true })
  })
})
