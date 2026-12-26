import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchDebouncePending, useListQuery } from '../use-list-query'
import type { ListQueryAction } from '../use-list-query'

interface Effect {
  deps: readonly unknown[] | undefined
  cleanup?: () => void
}

interface PendingEffect {
  index: number
  create: () => void | (() => void)
  deps: readonly unknown[] | undefined
}

interface Runtime {
  states: unknown[]
  stateIndex: number
  memos: { deps: readonly unknown[]; value: unknown }[]
  memoIndex: number
  effects: Effect[]
  effectIndex: number
  pending: PendingEffect[]
  rendering: boolean
  dirty: boolean
  queryKey: string | undefined
  latest: unknown
  run: () => void
}

const holder = vi.hoisted(() => ({ runtime: null as Runtime | null }))

const depsEqual = (previous?: readonly unknown[], next?: readonly unknown[]) =>
  previous !== undefined &&
  next !== undefined &&
  previous.length === next.length &&
  previous.every((value, index) => Object.is(value, next[index]))

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const runtime = holder.runtime
    if (!runtime) throw new Error('runtime not ready')
    const index = runtime.stateIndex++
    if (index >= runtime.states.length) {
      runtime.states[index] = typeof initial === 'function' ? (initial as () => T)() : initial
    }
    const setState = (next: T | ((previous: T) => T)) => {
      const previous = runtime.states[index] as T
      const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next
      if (Object.is(value, previous)) return
      runtime.states[index] = value
      runtime.run()
    }
    return [runtime.states[index] as T, setState] as const
  },
  useEffect: (create: () => void | (() => void), deps?: readonly unknown[]) => {
    const runtime = holder.runtime
    if (!runtime) throw new Error('runtime not ready')
    const index = runtime.effectIndex++
    const previous = runtime.effects[index]
    if (!previous || !depsEqual(previous.deps, deps)) {
      runtime.pending.push({ index, create, deps })
    }
  },
  useMemo: <T>(factory: () => T, deps: readonly unknown[]) => {
    const runtime = holder.runtime
    if (!runtime) throw new Error('runtime not ready')
    const index = runtime.memoIndex++
    const previous = runtime.memos[index]
    if (previous && depsEqual(previous.deps, deps)) return previous.value as T
    const value = factory()
    runtime.memos[index] = { deps, value }
    return value
  },
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: readonly unknown[]; queryFn: () => Promise<unknown> }) => {
    const runtime = holder.runtime
    if (!runtime) throw new Error('runtime not ready')
    const key = JSON.stringify(options.queryKey)
    if (runtime.queryKey !== key) {
      runtime.queryKey = key
      void options.queryFn()
    }
    return { data: undefined }
  },
}))

type Params = { q: string }
type Result = { total: number; pageSize: number }

function setup() {
  const state = { q: '', page: 1 }
  const fetched: string[] = []
  const fetcher = async (params: Params): Promise<Result> => {
    fetched.push(params.q)
    return { total: 0, pageSize: 20 }
  }
  const dispatch = (action: ListQueryAction) => {
    if (action.type === 'search') {
      state.q = action.q
      runtime.run()
    }
  }
  const runtime: Runtime = {
    states: [],
    stateIndex: 0,
    memos: [],
    memoIndex: 0,
    effects: [],
    effectIndex: 0,
    pending: [],
    rendering: false,
    dirty: false,
    queryKey: undefined,
    latest: undefined,
    run: () => {
      if (runtime.rendering) {
        runtime.dirty = true
        return
      }
      runtime.rendering = true
      do {
        runtime.dirty = false
        runtime.stateIndex = 0
        runtime.memoIndex = 0
        runtime.effectIndex = 0
        runtime.pending = []
        runtime.latest = useListQuery<{ q: string; page: number }, Params, Result>({
          state,
          dispatch,
          toParams: (current) => ({ q: current.q }),
          queryKey: (params) => ['test-list', params.q],
          fetcher,
        })
        const pending = runtime.pending
        runtime.pending = []
        for (const item of pending) {
          runtime.effects[item.index]?.cleanup?.()
          const cleanup = item.create()
          runtime.effects[item.index] = {
            deps: item.deps,
            cleanup: typeof cleanup === 'function' ? cleanup : undefined,
          }
        }
      } while (runtime.dirty)
      runtime.rendering = false
    },
  }
  holder.runtime = runtime
  runtime.run()
  // 首屏以空搜索词发起一次查询，之后只记录输入引起的请求。
  fetched.length = 0

  const latest = () =>
    runtime.latest as ReturnType<typeof useListQuery<{ q: string; page: number }, Params, Result>>

  return {
    input: (value: string) => latest().setSearchInput(value),
    composing: (value: boolean) => latest().setSearchComposing(value),
    fetched,
    advance: (milliseconds: number) => {
      vi.advanceTimersByTime(milliseconds)
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  holder.runtime = null
  vi.useRealTimers()
})

describe('searchDebouncePending', () => {
  it('reports a gap only while the trimmed input differs from the committed term', () => {
    // 输入框现值与已提交词一致：不在防抖间隙。
    expect(searchDebouncePending('git', 'git')).toBe(false)
    // 搜索词提交前会去首尾空格：仅空格差异不算变化。
    expect(searchDebouncePending('  git  ', 'git')).toBe(false)
    // 纯空白输入去空格后与空搜索词一致：防抖定时器都不会启动，不在间隙。
    expect(searchDebouncePending('   ', '')).toBe(false)
    // 刚开始输入新词：列表仍是旧结果，处于防抖间隙；清空输入同理。
    expect(searchDebouncePending('gith', 'git')).toBe(true)
    expect(searchDebouncePending('', 'git')).toBe(true)
  })
})

describe('useListQuery debounce and IME composition', () => {
  it('debounces ordinary typing, trims the term and keeps clear behavior unchanged', () => {
    const view = setup()

    view.input('git')
    view.advance(299)
    expect(view.fetched).toEqual([])
    view.input('  git hub  ')
    view.advance(299)
    expect(view.fetched).toEqual([])
    view.advance(1)
    expect(view.fetched).toEqual(['git hub'])

    view.input('')
    view.advance(300)
    expect(view.fetched).toEqual(['git hub', ''])

    // 防抖计时器未到期就清空回已提交词：取消待发请求，不额外发请求。
    view.input('next')
    view.advance(100)
    view.input('')
    view.advance(1000)
    expect(view.fetched).toEqual(['git hub', ''])
  })

  it('sends no request while composing and exactly one committed value when Chrome ends after the final input', () => {
    const view = setup()

    view.composing(true)
    view.input('ni')
    view.advance(1000)
    expect(view.fetched).toEqual([])
    // Chrome：最后一次 input 带着上屏文本发生在 compositionend 之前。
    view.input('你好')
    view.advance(1000)
    expect(view.fetched).toEqual([])
    view.composing(false)
    view.advance(299)
    expect(view.fetched).toEqual([])
    view.advance(1)
    expect(view.fetched).toEqual(['你好'])
    view.advance(5000)
    expect(view.fetched).toEqual(['你好'])
  })

  it('sends no request while composing and exactly one committed value when Safari ends before the final input', () => {
    const view = setup()

    view.composing(true)
    view.input('ni')
    view.advance(1000)
    expect(view.fetched).toEqual([])
    // Safari：compositionend 先到，最终上屏的 input 稍后到；中间拼音不能发出去。
    view.composing(false)
    view.advance(50)
    expect(view.fetched).toEqual([])
    view.input('你好')
    view.advance(299)
    expect(view.fetched).toEqual([])
    view.advance(1)
    expect(view.fetched).toEqual(['你好'])
    view.advance(5000)
    expect(view.fetched).toEqual(['你好'])
  })

  it('pauses a pending debounce when composition starts and resumes with the final text once it ends', () => {
    const view = setup()

    view.input('ab')
    view.advance(200)
    view.composing(true)
    view.advance(1000)
    expect(view.fetched).toEqual([])
    view.composing(false)
    view.advance(299)
    expect(view.fetched).toEqual([])
    view.advance(1)
    expect(view.fetched).toEqual(['ab'])
  })
})
