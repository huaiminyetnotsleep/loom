import { describe, expect, it } from 'vitest'
import { formatOperationLogLocalTime } from '@/lib/local-time'
import { describeOperationLogTime } from '../operation-log-time'

const NEW_YORK = 'America/New_York'
const KOLKATA = 'Asia/Kolkata'
const KATHMANDU = 'Asia/Kathmandu'
const ST_JOHNS = 'America/St_Johns'

describe('operation log time formatting', () => {
  it('uses each instant actual local offset across spring-forward and fall-back DST transitions', () => {
    // 纽约 2026-03-08 进入夏令时：01:59:59 EST(UTC-05:00) 之后是 03:00:00 EDT(UTC-04:00)。
    expect(describeOperationLogTime('2026-03-08T06:59:59.000Z', NEW_YORK)).toEqual({
      local: '2026-03-08 01:59:59',
      utc: '2026-03-08 06:59:59',
      timezone: 'UTC-05:00',
    })
    expect(describeOperationLogTime('2026-03-08T07:00:00.000Z', NEW_YORK)).toEqual({
      local: '2026-03-08 03:00:00',
      utc: '2026-03-08 07:00:00',
      timezone: 'UTC-04:00',
    })

    // 纽约 2026-11-01 结束夏令时：01:59:59 EDT 之后回到 01:00:00 EST。
    expect(describeOperationLogTime('2026-11-01T05:59:59.000Z', NEW_YORK)).toEqual({
      local: '2026-11-01 01:59:59',
      utc: '2026-11-01 05:59:59',
      timezone: 'UTC-04:00',
    })
    expect(describeOperationLogTime('2026-11-01T06:00:00.000Z', NEW_YORK)).toEqual({
      local: '2026-11-01 01:00:00',
      utc: '2026-11-01 06:00:00',
      timezone: 'UTC-05:00',
    })
  })

  it('renders non-whole-hour offsets and date rollovers while keeping the UTC instant unchanged', () => {
    expect(describeOperationLogTime('2026-12-25T20:00:00.000Z', KOLKATA)).toEqual({
      local: '2026-12-26 01:30:00',
      utc: '2026-12-25 20:00:00',
      timezone: 'UTC+05:30',
    })
    expect(describeOperationLogTime('2026-12-25T16:30:45.000Z', KATHMANDU)).toEqual({
      local: '2026-12-25 22:15:45',
      utc: '2026-12-25 16:30:45',
      timezone: 'UTC+05:45',
    })
    expect(describeOperationLogTime('2026-12-25T16:30:45.000Z', ST_JOHNS)).toEqual({
      local: '2026-12-25 13:00:45',
      utc: '2026-12-25 16:30:45',
      timezone: 'UTC-03:30',
    })
  })

  it('keeps list/card local time identical to the detail local time for the same instant', () => {
    const instants = [
      ['2026-03-08T06:59:59.000Z', NEW_YORK],
      ['2026-03-08T07:00:00.000Z', NEW_YORK],
      ['2026-11-01T05:59:59.000Z', NEW_YORK],
      ['2026-11-01T06:00:00.000Z', NEW_YORK],
      ['2026-12-25T20:00:00.000Z', KOLKATA],
      ['2026-12-25T16:30:45.000Z', KATHMANDU],
    ] as const
    for (const [iso, timeZone] of instants) {
      const detail = describeOperationLogTime(iso, timeZone)
      expect(formatOperationLogLocalTime(iso, timeZone)).toBe(detail.local)
    }
  })

  it('uses the browser local zone by default and stays consistent between list and detail helpers', () => {
    const iso = '2026-12-25T16:30:45.000Z'
    const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(formatOperationLogLocalTime(iso)).toBe(formatOperationLogLocalTime(iso, localZone))
    expect(describeOperationLogTime(iso)).toEqual(describeOperationLogTime(iso, localZone))
    expect(formatOperationLogLocalTime(iso)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })

  it('returns friendly placeholders for invalid timestamps instead of Invalid Date', () => {
    expect(formatOperationLogLocalTime('not-a-date', NEW_YORK)).toBe('—')
    expect(describeOperationLogTime('not-a-date', NEW_YORK)).toEqual({
      local: '—',
      utc: null,
      timezone: '—',
    })
  })
})
