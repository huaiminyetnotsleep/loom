import { describe, expect, it } from 'vitest'
import { formatZonedClock } from '../time-zone-clock'

describe('formatZonedClock', () => {
  it('formats date, padded time and offset for an IANA zone', () => {
    const display = formatZonedClock(Date.UTC(2026, 0, 15, 4, 5, 6), {
      kind: 'iana',
      name: 'Asia/Shanghai',
    })
    expect(display).toMatchObject({
      localDate: '2026-01-15',
      timeText: '12:05:06',
      fullText: '2026-01-15 12:05:06',
      offsetMinutes: 480,
      offsetLabel: 'UTC+8',
    })
  })

  it('reflects DST at the given instant', () => {
    const winter = formatZonedClock(Date.UTC(2026, 0, 15, 17, 0, 0), {
      kind: 'iana',
      name: 'America/New_York',
    })
    const summer = formatZonedClock(Date.UTC(2026, 6, 15, 16, 0, 0), {
      kind: 'iana',
      name: 'America/New_York',
    })
    expect(winter).toMatchObject({ fullText: '2026-01-15 12:00:00', offsetLabel: 'UTC-5' })
    expect(summer).toMatchObject({ fullText: '2026-07-15 12:00:00', offsetLabel: 'UTC-4' })
  })

  it('formats legacy fixed offsets including zero without region lookup', () => {
    expect(
      formatZonedClock(Date.UTC(2026, 0, 15, 0, 0, 0), {
        kind: 'fixed-offset',
        offsetMinutes: 0,
      }),
    ).toMatchObject({ fullText: '2026-01-15 00:00:00', offsetLabel: 'UTC+0' })

    expect(
      formatZonedClock(Date.UTC(2026, 0, 15, 0, 0, 0), {
        kind: 'fixed-offset',
        offsetMinutes: 345,
      }),
    ).toMatchObject({ fullText: '2026-01-15 05:45:00', offsetLabel: 'UTC+5:45' })
  })

  it('returns null for invalid zones or instants', () => {
    expect(formatZonedClock(Date.now(), { kind: 'iana', name: 'Not/AZone' })).toBeNull()
    expect(formatZonedClock(Number.NaN, { kind: 'iana', name: 'UTC' })).toBeNull()
  })
})
