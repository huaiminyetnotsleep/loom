import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addLocalDays,
  localDateAt,
  localDayStart,
  type EffectiveTimeZone,
} from '@loom/contracts/time-zone'
import {
  createLocalDayRefresh,
  localDateAtSafe,
  msUntilNextLocalDay,
  nextLocalDayBoundary,
  subscribeBrowserRefresh,
  type LocalDayTimerApi,
} from '../system-calendar'

const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }
const FIXED_EIGHT: EffectiveTimeZone = { kind: 'fixed-offset', offsetMinutes: 480 }

afterEach(() => {
  vi.unstubAllGlobals()
})

function fakeTimers() {
  let nextHandle = 1
  const scheduled = new Map<number, { delay: number; callback: () => void }>()
  const api: LocalDayTimerApi & {
    scheduled: Map<number, { delay: number; callback: () => void }>
    fire: (handle: number) => void
  } = {
    scheduled,
    set(callback, delay) {
      const handle = nextHandle
      nextHandle += 1
      scheduled.set(handle, { delay, callback })
      return handle
    },
    clear(handle) {
      scheduled.delete(Number(handle))
    },
    fire(handle) {
      const entry = scheduled.get(handle)
      if (!entry) return
      scheduled.delete(handle)
      entry.callback()
    },
  }
  return api
}

describe('nextLocalDayBoundary', () => {
  it('matches the contract next local day start for ordinary days', () => {
    const instant = Date.UTC(2026, 0, 15, 3, 30)
    const today = localDateAt(instant, NEW_YORK)
    const expected = localDayStart(addLocalDays(today, 1), NEW_YORK).getTime()
    expect(nextLocalDayBoundary(instant, NEW_YORK)).toBe(expected)
  })

  it('uses real calendar boundaries rather than adding 24 hours across DST transitions', () => {
    // 纽约 2026-03-08 凌晨 2 点跳到 3 点（23 小时日，从当地 00:00 EST 起算）。
    const springDayStart = Date.UTC(2026, 2, 8, 5, 0)
    const springDeadline = nextLocalDayBoundary(springDayStart, NEW_YORK)
    expect(springDeadline - springDayStart).toBe(23 * 60 * 60 * 1000)
    expect(localDateAt(springDeadline, NEW_YORK)).toBe('2026-03-09')

    // 纽约 2026-11-01 回拨（25 小时日，从当地 00:00 EDT 起算）。
    const fallDayStart = Date.UTC(2026, 10, 1, 4, 0)
    const fallDeadline = nextLocalDayBoundary(fallDayStart, NEW_YORK)
    expect(fallDeadline - fallDayStart).toBe(25 * 60 * 60 * 1000)
    expect(localDateAt(fallDeadline, NEW_YORK)).toBe('2026-11-02')
  })

  it('supports fixed offsets and always returns a future instant', () => {
    const instant = Date.UTC(2026, 0, 15, 12, 0)
    const boundary = nextLocalDayBoundary(instant, FIXED_EIGHT)
    expect(boundary).toBeGreaterThan(instant)
    expect(msUntilNextLocalDay(instant, FIXED_EIGHT)).toBe(boundary - instant)
    expect(msUntilNextLocalDay(new Date(instant), FIXED_EIGHT)).toBe(boundary - instant)
  })

  it('rejects invalid instants and returns null from the safe helper for invalid zones', () => {
    expect(() => nextLocalDayBoundary(Number.NaN, NEW_YORK)).toThrow(RangeError)
    expect(localDateAtSafe(Date.UTC(2026, 0, 15), { kind: 'iana', name: 'Not/AZone' })).toBeNull()
    expect(localDateAtSafe(Date.UTC(2026, 0, 15), null)).toBeNull()
    expect(localDateAtSafe(Date.UTC(2026, 0, 15), FIXED_EIGHT)).toBe('2026-01-15')
  })
})

describe('createLocalDayRefresh', () => {
  it('schedules the next boundary, recomputes the date and reschedules on boundary', () => {
    const timers = fakeTimers()
    let nowMs = Date.UTC(2026, 2, 8, 5, 0) // 纽约 03-08 00:00 EST（23 小时日）
    const changes: (string | null)[] = []
    const controller = createLocalDayRefresh({
      timeZone: NEW_YORK,
      now: () => nowMs,
      timers,
      onChange: (date) => changes.push(date),
    })

    expect(changes).toEqual(['2026-03-08'])
    expect(timers.scheduled.size).toBe(1)
    const first = [...timers.scheduled.entries()][0]
    expect(first?.[1].delay).toBe(23 * 60 * 60 * 1000)

    // 正常到日界：跳到次日 00:00 后触发，日期更新并重排下一天。
    nowMs = nextLocalDayBoundary(nowMs, NEW_YORK)
    timers.fire(first?.[0] ?? 0)
    expect(changes).toEqual(['2026-03-08', '2026-03-09'])
    expect(timers.scheduled.size).toBe(1)

    controller.dispose()
    expect(timers.scheduled.size).toBe(0)
  })

  it('recovers from sleep by computing the real date instead of stepping +1 day', () => {
    const timers = fakeTimers()
    let nowMs = Date.UTC(2026, 0, 15, 3, 30)
    const changes: (string | null)[] = []
    const controller = createLocalDayRefresh({
      timeZone: NEW_YORK,
      now: () => nowMs,
      timers,
      onChange: (date) => changes.push(date),
    })
    const handle = [...timers.scheduled.keys()][0] ?? 0

    // 机器休眠了 3 天多，定时器醒来时已过了多个自然日。
    nowMs = Date.UTC(2026, 0, 19, 15, 0)
    timers.fire(handle)

    expect(changes).toEqual(['2026-01-14', '2026-01-19'])
    const rescheduled = [...timers.scheduled.entries()][0]
    // 当地 01-19 10:00 EST 到 01-20 00:00 EST 还有 14 小时。
    expect(rescheduled?.[1].delay).toBe(14 * 60 * 60 * 1000)
    controller.dispose()
  })

  it('recalibrates immediately on external resume events and replaces the pending timer', () => {
    const timers = fakeTimers()
    let nowMs = Date.UTC(2026, 0, 15, 3, 30)
    const external: { listener: (() => void) | null } = { listener: null }
    let unsubscribed = 0
    const changes: (string | null)[] = []
    const controller = createLocalDayRefresh({
      timeZone: NEW_YORK,
      now: () => nowMs,
      timers,
      subscribe: (listener) => {
        external.listener = listener
        return () => {
          unsubscribed += 1
        }
      },
      onChange: (date) => changes.push(date),
    })
    const initialHandle = [...timers.scheduled.keys()][0]
    expect(initialHandle).toBeDefined()

    nowMs = Date.UTC(2026, 0, 17, 12, 0)
    external.listener?.()

    expect(changes).toEqual(['2026-01-14', '2026-01-17'])
    expect(timers.scheduled.has(initialHandle ?? 0)).toBe(false)
    expect(timers.scheduled.size).toBe(1)

    controller.dispose()
    expect(unsubscribed).toBe(1)
    expect(timers.scheduled.size).toBe(0)
    // 清理后重复 dispose 与外部事件都不会再产生副作用。
    controller.dispose()
    external.listener?.()
    expect(unsubscribed).toBe(1)
    expect(timers.scheduled.size).toBe(0)
  })

  it('emits null and schedules nothing when no time zone is available', () => {
    const timers = fakeTimers()
    const changes: (string | null)[] = []
    const controller = createLocalDayRefresh({
      timeZone: null,
      timers,
      onChange: (date) => changes.push(date),
    })
    expect(changes).toEqual([null])
    expect(timers.scheduled.size).toBe(0)
    controller.dispose()
  })
})

describe('subscribeBrowserRefresh', () => {
  it('recalibrates on focus, visible transitions and pageshow, and cleans up listeners', () => {
    const listeners = new Map<string, Set<() => void>>()
    const makeTarget = () => ({
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set<() => void>()
        set.add(listener)
        listeners.set(type, set)
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener)
      },
    })
    const documentStub = { ...makeTarget(), visibilityState: 'hidden' as DocumentVisibilityState }
    const windowStub = makeTarget()
    vi.stubGlobal('document', documentStub)
    vi.stubGlobal('window', windowStub)

    const calls: string[] = []
    const unsubscribe = subscribeBrowserRefresh(() => calls.push('refresh'))
    const emit = (type: string) => {
      for (const listener of [...(listeners.get(type) ?? [])]) listener()
    }

    emit('focus')
    emit('visibilitychange')
    documentStub.visibilityState = 'visible'
    emit('visibilitychange')
    emit('pageshow')
    expect(calls).toHaveLength(3)

    unsubscribe()
    emit('focus')
    emit('visibilitychange')
    emit('pageshow')
    expect(calls).toHaveLength(3)
  })
})
