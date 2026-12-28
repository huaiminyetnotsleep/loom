import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localDateAt } from '@loom/contracts/time-zone'
import type { SystemTimeZoneState } from '../use-system-settings'
import { useLocalCalendarDate, useSystemLocalDate } from '../use-system-local-date'

const mocks = vi.hoisted(() => ({
  system: {
    status: 'ready',
    timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    updatedAt: 1000,
    retrying: false,
    retry: vi.fn(),
    showError: false,
  } as SystemTimeZoneState,
}))

vi.mock('../use-system-settings', () => ({
  useSystemTimeZone: () => mocks.system,
}))

let captured: { localDate: string | null } | undefined
let systemCaptured: ReturnType<typeof useSystemLocalDate> | undefined

function LocalDateConsumer() {
  captured = { localDate: useLocalCalendarDate(mocks.system.timeZone) }
  return null
}

function SystemLocalDateConsumer() {
  systemCaptured = useSystemLocalDate()
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(Date.UTC(2026, 0, 15, 16, 30, 0))) // 上海 01-16 00:30
  mocks.system = {
    status: 'ready',
    timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    updatedAt: 1000,
    retrying: false,
    retry: vi.fn(),
    showError: false,
  }
  captured = undefined
  systemCaptured = undefined
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useLocalCalendarDate', () => {
  it('computes the local date from the given effective time zone', () => {
    renderToStaticMarkup(<LocalDateConsumer />)
    expect(captured?.localDate).toBe(
      localDateAt(Date.UTC(2026, 0, 15, 16, 30, 0), {
        kind: 'iana',
        name: 'Asia/Shanghai',
      }),
    )
    expect(captured?.localDate).toBe('2026-01-16')
  })

  it('returns null for a null time zone without using the browser or UTC', () => {
    mocks.system = { ...mocks.system, status: 'loading', timeZone: null }
    renderToStaticMarkup(<LocalDateConsumer />)
    expect(captured?.localDate).toBeNull()
  })

  it('supports fixed offsets and invalid zones safely', () => {
    mocks.system = { ...mocks.system, timeZone: { kind: 'fixed-offset', offsetMinutes: -300 } }
    renderToStaticMarkup(<LocalDateConsumer />)
    expect(captured?.localDate).toBe('2026-01-15')

    mocks.system = { ...mocks.system, timeZone: { kind: 'iana', name: 'Not/AZone' } }
    renderToStaticMarkup(<LocalDateConsumer />)
    expect(captured?.localDate).toBeNull()
  })
})

describe('useSystemLocalDate', () => {
  it('exposes shared status, time zone, retry and the local date together', () => {
    renderToStaticMarkup(<SystemLocalDateConsumer />)
    expect(systemCaptured).toMatchObject({
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
      localDate: '2026-01-16',
    })
    expect(systemCaptured?.retry).toBe(mocks.system.retry)
  })

  it('returns a null local date while loading or in error while preserving retry access', () => {
    mocks.system = {
      ...mocks.system,
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      showError: true,
    }
    renderToStaticMarkup(<SystemLocalDateConsumer />)
    expect(systemCaptured).toMatchObject({
      status: 'error',
      timeZone: null,
      localDate: null,
      errorKind: 'unavailable',
    })
    expect(systemCaptured?.retry).toBe(mocks.system.retry)
    systemCaptured?.retry()
    expect(mocks.system.retry).toHaveBeenCalledTimes(1)
  })

  it('keeps the last synced local date while exposing stale refresh state downstream', () => {
    mocks.system = {
      ...mocks.system,
      stale: true,
      refreshErrorKind: 'network',
      updatedAt: 1234,
      showError: true,
    }
    renderToStaticMarkup(<SystemLocalDateConsumer />)
    expect(systemCaptured).toMatchObject({
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
      localDate: '2026-01-16',
      stale: true,
      refreshErrorKind: 'network',
      updatedAt: 1234,
      showError: true,
    })
  })
})
