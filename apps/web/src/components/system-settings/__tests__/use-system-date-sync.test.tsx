import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYSTEM_DATE_RECHECK_DELAY_MS } from '../system-date-sync'
import { useSystemDateSync, type UseSystemDateSyncOptions } from '../use-system-date-sync'

interface EffectRecord {
  deps: readonly unknown[]
  setup: () => void | (() => void)
  cleanup: void | (() => void)
}

const mocks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  refIndex: 0,
  effects: [] as (EffectRecord | undefined)[],
  pending: [] as { setup: () => void | (() => void); deps: readonly unknown[] }[],
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: ((initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    }) as typeof actual.useRef,
    useEffect: ((setup: () => void | (() => void), deps?: readonly unknown[]) => {
      mocks.pending.push({ setup, deps: deps ?? [] })
    }) as typeof actual.useEffect,
  }
})

type OptionsWithSpies = UseSystemDateSyncOptions & {
  retrySystemDate: ReturnType<typeof vi.fn>
  refetchList: ReturnType<typeof vi.fn>
}

type OptionOverrides = Omit<
  Partial<UseSystemDateSyncOptions>,
  'retrySystemDate' | 'refetchList'
> & {
  retrySystemDate?: ReturnType<typeof vi.fn>
  refetchList?: ReturnType<typeof vi.fn>
}

function createOptions(overrides: OptionOverrides = {}): OptionsWithSpies {
  return {
    systemBlocked: false,
    localDate: '2026-12-26',
    snapshot: '2026-12-25',
    timeZoneKey: 'iana:Asia/Shanghai',
    systemStale: false,
    retrySystemDate: vi.fn(),
    refetchList: vi.fn(),
    ...overrides,
  }
}

function sameDeps(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  if (a === undefined || a.length !== b.length) return false
  return a.every((dep, index) => Object.is(dep, b[index]))
}

function commitEffects(force = false): void {
  const pending = mocks.pending
  mocks.pending = []
  pending.forEach((effect, index) => {
    const previous = mocks.effects[index]
    if (!force && previous !== undefined && sameDeps(previous.deps, effect.deps)) return
    previous?.cleanup?.()
    mocks.effects[index] = { deps: effect.deps, setup: effect.setup, cleanup: effect.setup() }
  })
}

function renderHook(options: UseSystemDateSyncOptions): void {
  mocks.refIndex = 0
  useSystemDateSync(options)
  commitEffects()
}

function unmount(): void {
  for (const effect of mocks.effects) {
    effect?.cleanup?.()
  }
  mocks.effects = []
  mocks.refs = []
}

/** 模拟 StrictMode 的挂载→清理→再挂载：保留 ref，重跑 effect 清理与 setup。 */
function strictModeRerun(): void {
  for (const effect of mocks.effects) {
    effect?.cleanup?.()
  }
  for (const effect of mocks.effects) {
    if (effect === undefined) continue
    effect.cleanup = effect.setup()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.refs = []
  mocks.effects = []
  mocks.pending = []
})

afterEach(() => {
  unmount()
  vi.useRealTimers()
})

describe('useSystemDateSync wiring', () => {
  it('runs immediate calibration with cancelRefetch false and delayed recheck with true', async () => {
    const options = createOptions()
    renderHook(options)

    expect(options.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(options.refetchList).toHaveBeenCalledTimes(1)
    expect(options.refetchList).toHaveBeenLastCalledWith({ cancelRefetch: false })

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS - 1)
    expect(options.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(options.refetchList).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(options.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(options.refetchList).toHaveBeenCalledTimes(2)
    expect(options.refetchList).toHaveBeenLastCalledWith({ cancelRefetch: true })
  })

  it('keeps the pending timer across same-key rerenders and uses the latest actions', async () => {
    const initial = createOptions()
    renderHook(initial)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS / 2)
    const nextRetry = vi.fn()
    const nextRefetch = vi.fn()
    renderHook(createOptions({ retrySystemDate: nextRetry, refetchList: nextRefetch }))

    expect(initial.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(initial.refetchList).toHaveBeenCalledTimes(1)
    expect(nextRetry).not.toHaveBeenCalled()
    expect(nextRefetch).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS / 2 - 1)
    expect(nextRefetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(nextRetry).toHaveBeenCalledTimes(1)
    expect(nextRefetch).toHaveBeenCalledTimes(1)
    expect(nextRefetch).toHaveBeenCalledWith({ cancelRefetch: true })
    expect(initial.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(initial.refetchList).toHaveBeenCalledTimes(1)
  })

  it('cancels the delayed recheck on unmount', async () => {
    const options = createOptions()
    renderHook(options)
    unmount()

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 3)
    expect(options.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(options.refetchList).toHaveBeenCalledTimes(1)
  })

  it('cancels the delayed recheck after the snapshot aligns', async () => {
    const options = createOptions()
    renderHook(options)

    const aligned = createOptions({
      snapshot: '2026-12-26',
      snapshotTimeZoneKey: 'iana:Asia/Shanghai',
    })
    renderHook(aligned)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 3)
    expect(aligned.retrySystemDate).not.toHaveBeenCalled()
    expect(aligned.refetchList).not.toHaveBeenCalled()
  })

  it('does not refetch on a same-date time zone change when refetchOnTimeZoneChange is false', async () => {
    const options = createOptions({
      localDate: '2026-12-26',
      snapshot: '2026-12-26',
      snapshotTimeZoneKey: 'iana:Asia/Shanghai',
    })
    renderHook({ ...options, refetchOnTimeZoneChange: false })

    const tokyo = createOptions({
      localDate: '2026-12-26',
      snapshot: '2026-12-26',
      snapshotTimeZoneKey: 'iana:Asia/Tokyo',
      timeZoneKey: 'iana:Asia/Tokyo',
    })
    renderHook({ ...tokyo, refetchOnTimeZoneChange: false })

    expect(tokyo.retrySystemDate).not.toHaveBeenCalled()
    expect(tokyo.refetchList).not.toHaveBeenCalled()
  })

  it('survives a StrictMode cleanup and remount without duplicating calibration or budget', async () => {
    const options = createOptions()
    renderHook(options)
    strictModeRerun()

    expect(options.retrySystemDate).toHaveBeenCalledTimes(1)
    expect(options.refetchList).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS)
    expect(options.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(options.refetchList).toHaveBeenCalledTimes(2)
    expect(options.refetchList).toHaveBeenLastCalledWith({ cancelRefetch: true })

    await vi.advanceTimersByTimeAsync(SYSTEM_DATE_RECHECK_DELAY_MS * 3)
    expect(options.retrySystemDate).toHaveBeenCalledTimes(2)
    expect(options.refetchList).toHaveBeenCalledTimes(2)
  })
})
