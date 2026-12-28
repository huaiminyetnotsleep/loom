import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OperationLogListTimeBasis } from '@/api'
import { useOperationLogList } from '../use-operation-log-list'

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  listener: null as (() => void) | null,
  cleanup: null as (() => void) | null,
}))

vi.mock('react', () => ({
  useReducer: <S>(_reducer: unknown, initial: S) => [initial, vi.fn()] as const,
  useCallback: <T>(callback: T) => callback,
  useEffect: (create: () => void | (() => void)) => {
    const cleanup = create()
    mocks.cleanup = typeof cleanup === 'function' ? cleanup : null
  },
}))

vi.mock('@/components/shared/use-list-query', () => ({
  useListQuery: () => ({
    searchInput: '',
    setSearchInput: vi.fn(),
    setSearchComposing: vi.fn(),
    query: { refetch: mocks.refetch },
  }),
}))

vi.mock('@/components/system-settings/system-calendar', () => ({
  subscribeBrowserRefresh: (listener: () => void) => {
    mocks.listener = listener
    mocks.subscribe()
    return mocks.unsubscribe
  },
}))

function ListConsumer({ timeBasis }: { timeBasis: OperationLogListTimeBasis | null }) {
  return useOperationLogList(timeBasis)
}

const basis: OperationLogListTimeBasis = {
  localDate: '2026-12-25',
  timeZoneKey: 'iana:Asia/Shanghai',
}

beforeEach(() => {
  mocks.refetch.mockClear()
  mocks.subscribe.mockClear()
  mocks.unsubscribe.mockClear()
  mocks.listener = null
  mocks.cleanup = null
})

describe('useOperationLogList browser refresh subscription', () => {
  it('refetches the active time basis without cancelling in-flight work and cleans up on unmount', () => {
    ListConsumer({ timeBasis: basis })

    expect(mocks.subscribe).toHaveBeenCalledTimes(1)
    expect(mocks.listener).not.toBeNull()
    mocks.listener?.()
    expect(mocks.refetch).toHaveBeenCalledWith({ cancelRefetch: false })

    mocks.cleanup?.()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('does not subscribe while the system time basis is not ready', () => {
    ListConsumer({ timeBasis: null })

    expect(mocks.subscribe).not.toHaveBeenCalled()
    expect(mocks.listener).toBeNull()
    expect(mocks.cleanup).toBeNull()
  })
})
