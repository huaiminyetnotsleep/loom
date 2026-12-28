import { describe, expect, it } from 'vitest'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  describeOperationLogTime,
  formatOperationLogOffset,
  formatOperationLogTime,
} from '../operation-log-time'

const iana = (name: string): EffectiveTimeZone => ({ kind: 'iana', name })
const fixed = (offsetMinutes: number): EffectiveTimeZone => ({
  kind: 'fixed-offset',
  offsetMinutes,
})

const NEW_YORK = iana('America/New_York')
const KOLKATA = iana('Asia/Kolkata')
const KATHMANDU = iana('Asia/Kathmandu')
const ST_JOHNS = iana('America/St_Johns')
const UTC = iana('UTC')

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

    // 纽约 2026-11-01 结束夏令时：01:59:59 EDT 之后回到 01:00:00 EST；
    // 重复小时内的两条记录按各自实际偏移区分。
    expect(describeOperationLogTime('2026-11-01T05:30:00.000Z', NEW_YORK)).toEqual({
      local: '2026-11-01 01:30:00',
      utc: '2026-11-01 05:30:00',
      timezone: 'UTC-04:00',
    })
    expect(describeOperationLogTime('2026-11-01T06:30:00.000Z', NEW_YORK)).toEqual({
      local: '2026-11-01 01:30:00',
      utc: '2026-11-01 06:30:00',
      timezone: 'UTC-05:00',
    })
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

  it('renders negative, half-hour and 45-minute offsets while keeping the UTC instant unchanged', () => {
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

  it('supports legacy fixed offsets including zero and nonzero without region inference', () => {
    expect(describeOperationLogTime('2026-12-25T00:00:00.000Z', fixed(0))).toEqual({
      local: '2026-12-25 00:00:00',
      utc: '2026-12-25 00:00:00',
      timezone: 'UTC+00:00',
    })
    expect(describeOperationLogTime('2026-12-25T00:00:00.000Z', fixed(330))).toEqual({
      local: '2026-12-25 05:30:00',
      utc: '2026-12-25 00:00:00',
      timezone: 'UTC+05:30',
    })
    expect(describeOperationLogTime('2026-12-25T00:00:00.000Z', fixed(480))).toEqual({
      local: '2026-12-25 08:00:00',
      utc: '2026-12-25 00:00:00',
      timezone: 'UTC+08:00',
    })
    expect(describeOperationLogTime('2026-12-25T00:00:00.000Z', fixed(-210))).toEqual({
      local: '2026-12-24 20:30:00',
      utc: '2026-12-25 00:00:00',
      timezone: 'UTC-03:30',
    })
    expect(describeOperationLogTime('2026-12-25T02:00:00.000Z', fixed(-300))).toEqual({
      local: '2026-12-24 21:00:00',
      utc: '2026-12-25 02:00:00',
      timezone: 'UTC-05:00',
    })
    // 固定偏移不跟随夏令时变化。
    expect(describeOperationLogTime('2026-07-01T12:00:00.000Z', fixed(-300)).timezone).toBe(
      'UTC-05:00',
    )
  })

  it('formats UTC system zone and offset labels consistently', () => {
    expect(describeOperationLogTime('2026-12-25T00:00:00.000Z', UTC)).toEqual({
      local: '2026-12-25 00:00:00',
      utc: '2026-12-25 00:00:00',
      timezone: 'UTC+00:00',
    })
    expect(formatOperationLogOffset(0)).toBe('UTC+00:00')
    expect(formatOperationLogOffset(-330)).toBe('UTC-05:30')
    expect(formatOperationLogOffset(345)).toBe('UTC+05:45')
  })

  it('keeps list/card display time identical to the detail local time for the same instant', () => {
    const instants = [
      ['2026-03-08T06:59:59.000Z', NEW_YORK],
      ['2026-03-08T07:00:00.000Z', NEW_YORK],
      ['2026-11-01T05:59:59.000Z', NEW_YORK],
      ['2026-11-01T06:00:00.000Z', NEW_YORK],
      ['2026-12-25T20:00:00.000Z', KOLKATA],
      ['2026-12-25T16:30:45.000Z', KATHMANDU],
      ['2026-12-25T16:30:45.000Z', ST_JOHNS],
      ['2026-12-25T16:30:45.000Z', UTC],
      ['2026-12-25T16:30:45.000Z', fixed(0)],
      ['2026-12-25T16:30:45.000Z', fixed(-300)],
    ] as const
    for (const [iso, timeZone] of instants) {
      const detail = describeOperationLogTime(iso, timeZone)
      expect(formatOperationLogTime(iso, timeZone)).toBe(detail.local)
    }
  })

  it('does not fall back to the host time zone or throw when the system time zone is missing or invalid', () => {
    const iso = '2026-12-25T16:30:45.000Z'
    expect(describeOperationLogTime(iso, null)).toEqual({
      local: '—',
      utc: '2026-12-25 16:30:45',
      timezone: '—',
    })
    expect(formatOperationLogTime(iso, null)).toBe('—')
    expect(describeOperationLogTime(iso, { kind: 'iana', name: 'Not/AZone' })).toEqual({
      local: '—',
      utc: '2026-12-25 16:30:45',
      timezone: '—',
    })
    expect(describeOperationLogTime(iso, fixed(9000))).toEqual({
      local: '—',
      utc: '2026-12-25 16:30:45',
      timezone: '—',
    })
  })

  it('returns friendly placeholders for invalid timestamps instead of Invalid Date', () => {
    expect(formatOperationLogTime('not-a-date', NEW_YORK)).toBe('—')
    expect(describeOperationLogTime('not-a-date', NEW_YORK)).toEqual({
      local: '—',
      utc: null,
      timezone: '—',
    })
  })

  it('keeps historical four-digit years for both detail UTC and local display', () => {
    expect(describeOperationLogTime('0001-01-01T00:00:00.000Z', UTC)).toEqual({
      local: '0001-01-01 00:00:00',
      utc: '0001-01-01 00:00:00',
      timezone: 'UTC+00:00',
    })
    expect(formatOperationLogTime('0001-01-01T00:00:00.000Z', fixed(0))).toBe('0001-01-01 00:00:00')
  })
})
