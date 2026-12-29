import { describe, expect, it } from 'vitest'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  describeTaskLogTime,
  formatTaskLogDuration,
  formatTaskLogOffset,
  formatTaskLogTime,
} from '../task-log-time'

const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }
const NEW_YORK: EffectiveTimeZone = { kind: 'iana', name: 'America/New_York' }
const FIXED_345: EffectiveTimeZone = { kind: 'fixed-offset', offsetMinutes: 345 }
const FIXED_NEG: EffectiveTimeZone = { kind: 'fixed-offset', offsetMinutes: -300 }

describe('task log time formatting', () => {
  it('formats real-instant offsets in IANA zones including DST changes and non-hour fixed offsets', () => {
    const iso = '2026-12-25T12:00:00.000Z'
    expect(formatTaskLogTime(iso, SHANGHAI)).toBe('2026-12-25 20:00:00')
    expect(formatTaskLogTime(iso, NEW_YORK)).toBe('2026-12-25 07:00:00')
    expect(formatTaskLogTime('2026-07-01T12:00:00.000Z', NEW_YORK)).toBe('2026-07-01 08:00:00')
    expect(formatTaskLogTime(iso, FIXED_345)).toBe('2026-12-25 17:45:00')
    expect(formatTaskLogTime(iso, FIXED_NEG)).toBe('2026-12-25 07:00:00')
    expect(formatTaskLogOffset(345)).toBe('UTC+05:45')
    expect(formatTaskLogOffset(-300)).toBe('UTC-05:00')
    expect(formatTaskLogOffset(0)).toBe('UTC+00:00')
  })

  it('describes local time, offset and UTC and never falls back to host time zone', () => {
    const iso = '2026-12-25T12:00:00.000Z'
    expect(describeTaskLogTime(iso, SHANGHAI)).toEqual({
      local: '2026-12-25 20:00:00',
      utc: '2026-12-25 12:00:00',
      timezone: 'UTC+08:00',
    })
    expect(describeTaskLogTime(iso, NEW_YORK)).toEqual({
      local: '2026-12-25 07:00:00',
      utc: '2026-12-25 12:00:00',
      timezone: 'UTC-05:00',
    })
    expect(describeTaskLogTime(iso, null)).toEqual({
      local: '—',
      utc: '2026-12-25 12:00:00',
      timezone: '—',
    })
    expect(formatTaskLogTime(iso, null)).toBe('—')
  })

  it('handles null and invalid timestamps with a placeholder', () => {
    expect(describeTaskLogTime(null, SHANGHAI)).toEqual({
      local: '—',
      utc: null,
      timezone: '—',
    })
    expect(describeTaskLogTime(undefined, SHANGHAI).local).toBe('—')
    expect(describeTaskLogTime('not-a-date', SHANGHAI)).toEqual({
      local: '—',
      utc: null,
      timezone: '—',
    })
    expect(formatTaskLogTime(null, SHANGHAI)).toBe('—')
    expect(formatTaskLogTime('not-a-date', SHANGHAI)).toBe('—')
  })
})

describe('formatTaskLogDuration', () => {
  it('keeps 0 as zero and missing or invalid values as placeholder', () => {
    expect(formatTaskLogDuration(null)).toBe('—')
    expect(formatTaskLogDuration(undefined)).toBe('—')
    expect(formatTaskLogDuration(Number.NaN)).toBe('—')
    expect(formatTaskLogDuration(Number.POSITIVE_INFINITY)).toBe('—')
    expect(formatTaskLogDuration(-1)).toBe('—')
    expect(formatTaskLogDuration(0)).toBe('0 毫秒')
    expect(formatTaskLogDuration(999)).toBe('999 毫秒')
  })

  it('formats seconds, minutes and hours readably', () => {
    expect(formatTaskLogDuration(1000)).toBe('1 秒')
    expect(formatTaskLogDuration(1500)).toBe('1.5 秒')
    expect(formatTaskLogDuration(59949)).toBe('59.9 秒')
    expect(formatTaskLogDuration(60_000)).toBe('1 分 0 秒')
    expect(formatTaskLogDuration(90_000)).toBe('1 分 30 秒')
    expect(formatTaskLogDuration(3_600_000)).toBe('1 小时 0 分 0 秒')
    expect(formatTaskLogDuration(3_661_000)).toBe('1 小时 1 分 1 秒')
  })
})
