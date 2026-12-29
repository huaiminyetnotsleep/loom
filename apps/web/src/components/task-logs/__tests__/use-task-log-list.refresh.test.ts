import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskLogListTimeBasis } from '@/api'
import { useTaskLogList } from '../use-task-log-list'

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  listener: null as (() => void) | null,
  cleanup: null as (() => void) | null,
}))

vi.mock('react', () => ({
  useReducer: <S>(_reducer: unknown, initial: S) => [initial, vi.fn()] as const,
  useMemo: <T>(factory: () => T) => factory(),
  useEffect: (create: () => void | (() => void)) => {
    const cleanup = create()
    if (typeof cleanup === 'function') mocks.cleanup = cleanup
  },
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, refetch: mocks.refetch }),
}))

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    listTaskLogs: vi.fn(),
  }
})

vi.mock('@/components/system-settings/system-calendar', () => ({
  subscribeBrowserRefresh: (listener: () => void) => {
    mocks.listener = listener
    mocks.subscribe()
    return mocks.unsubscribe
  },
}))

function ListConsumer({ timeBasis }: { timeBasis: TaskLogListTimeBasis | null }) {
  useTaskLogList(timeBasis)
  return null
}

const basis: TaskLogListTimeBasis = {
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

describe('useTaskLogList browser refresh subscription', () => {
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
