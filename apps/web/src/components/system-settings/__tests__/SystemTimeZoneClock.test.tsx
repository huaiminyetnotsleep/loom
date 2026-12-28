import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemTimeZoneClock } from '../SystemTimeZoneClock'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(Date.UTC(2026, 0, 15, 4, 5, 6)))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SystemTimeZoneClock', () => {
  it('renders the current instant in the effective IANA zone with offset', () => {
    const markup = renderToStaticMarkup(
      <SystemTimeZoneClock timeZone={{ kind: 'iana', name: 'Asia/Shanghai' }} />,
    )
    expect(markup).toContain('2026-01-15 12:05:06')
    expect(markup).toContain('UTC+8')
  })

  it('reflects DST for the current instant', () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 6, 15, 16, 0, 0)))
    const markup = renderToStaticMarkup(
      <SystemTimeZoneClock timeZone={{ kind: 'iana', name: 'America/New_York' }} />,
    )
    expect(markup).toContain('2026-07-15 12:00:00')
    expect(markup).toContain('UTC-4')
  })

  it('renders legacy fixed offsets including UTC+0 and tolerates missing zones', () => {
    const fixed = renderToStaticMarkup(
      <SystemTimeZoneClock timeZone={{ kind: 'fixed-offset', offsetMinutes: 0 }} />,
    )
    expect(fixed).toContain('2026-01-15 04:05:06')
    expect(fixed).toContain('UTC+0')

    expect(renderToStaticMarkup(<SystemTimeZoneClock timeZone={null} />)).toBe('')
    const invalid = renderToStaticMarkup(
      <SystemTimeZoneClock timeZone={{ kind: 'iana', name: 'Not/AZone' }} />,
    )
    expect(invalid).toContain('无法显示该时区的时间')
  })
})
