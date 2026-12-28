import { describe, expect, it } from 'vitest'
import {
  addLocalDays,
  initialTimeZoneSetting,
  localDateAt,
  localDayStart,
  parseLegacyOffsetTimeZone,
  parseTimeZoneSetting,
  resolveLocalDateTime,
  UTC_TIME_ZONE,
  zonedDateTimeAt,
  type EffectiveTimeZone,
  type FixedOffsetTimeZone,
  type TimeZoneSetting,
} from '@loom/contracts/time-zone'

const iana = (name: string): TimeZoneSetting => {
  const setting = parseTimeZoneSetting(name)
  if (setting === null) throw new RangeError(`test time zone not accepted: ${name}`)
  return setting
}

const fixed = (offsetMinutes: number): FixedOffsetTimeZone => {
  const zone = parseLegacyOffsetTimeZone(offsetMinutes)
  if (zone === null) throw new RangeError(`test offset not accepted: ${offsetMinutes}`)
  return zone
}

const instantIso = (localDate: string, localTime: string, timeZone: EffectiveTimeZone) =>
  resolveLocalDateTime(localDate, localTime, timeZone).toISOString()

const utcInstant = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) => {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

describe('time zone setting contract', () => {
  it('accepts canonical IANA names and normalizes UTC aliases to UTC', () => {
    for (const name of ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT', 'Zulu', 'GMT0', '  UTC  ']) {
      expect(parseTimeZoneSetting(name), name).toEqual(UTC_TIME_ZONE)
    }
    expect(parseTimeZoneSetting('Asia/Shanghai')).toEqual({ kind: 'iana', name: 'Asia/Shanghai' })
    expect(parseTimeZoneSetting('america/new_york')).toEqual({
      kind: 'iana',
      name: 'America/New_York',
    })
    const sameZone = (firstName: string, secondName: string) => {
      const first = iana(firstName)
      const second = iana(secondName)
      expect(parseTimeZoneSetting(first.name), firstName).toEqual(first)
      expect(parseTimeZoneSetting(second.name), secondName).toEqual(second)
      for (const instant of ['2024-01-15T12:00:00Z', '2024-07-15T12:00:00Z']) {
        expect(zonedDateTimeAt(Date.parse(instant), first), `${firstName} ${instant}`).toEqual(
          zonedDateTimeAt(Date.parse(instant), second),
        )
      }
    }
    sameZone('US/Eastern', 'America/New_York')
    sameZone('Asia/Kolkata', 'Asia/Calcutta')
    sameZone('Europe/Kyiv', 'Europe/Kiev')
    sameZone('Canada/Eastern', 'America/Toronto')
  })

  it('rejects non-strings, raw offsets, offset-like names, abbreviations and unknown names', () => {
    const invalid: unknown[] = [
      null,
      undefined,
      0,
      480,
      true,
      {},
      ['UTC'],
      '',
      '   ',
      'Mars/Olympus',
      'America/Not_A_City',
      'Etc/Unknown',
      'Invalid/Zone',
      '+08:00',
      '-05:30',
      '+0800',
      'UTC+8',
      'GMT+8',
      'UTC-05:00',
      'GMT+0',
      'Etc/GMT+8',
      'Etc/GMT-8',
      'Etc/GMT+0',
      'SystemV/EST5',
      'SystemV/EST5EDT',
      'systemv/est5',
      'systemv/est5edt',
      'SystemV/CST6',
      'EST',
      'CET',
      'PST8PDT',
      'America/New_York/',
      'America//New_York',
      'America/New York',
      `America/${'x'.repeat(80)}`,
    ]
    for (const value of invalid) {
      expect(parseTimeZoneSetting(value), String(value)).toBeNull()
    }
  })

  it('initializes fresh installs from the browser zone once and falls back to UTC', () => {
    expect(initialTimeZoneSetting()).toEqual(UTC_TIME_ZONE)
    for (const value of [undefined, null, '', '   ', 'Not/AZone', '+08:00', 'Etc/GMT+8', 480]) {
      expect(initialTimeZoneSetting(value), String(value)).toEqual(UTC_TIME_ZONE)
    }
    expect(initialTimeZoneSetting('Asia/Shanghai')).toEqual({
      kind: 'iana',
      name: 'Asia/Shanghai',
    })
    const eastern = initialTimeZoneSetting('US/Eastern')
    expect(eastern.kind).toBe('iana')
    expect(eastern).toEqual(iana('US/Eastern'))
    expect(eastern.name).not.toBe('UTC')
  })

  it('parses legacy fixed offsets only inside -840..840 and normalizes zero to +0', () => {
    expect(parseLegacyOffsetTimeZone(480)).toEqual({ kind: 'fixed-offset', offsetMinutes: 480 })
    expect(parseLegacyOffsetTimeZone(-330)).toEqual({
      kind: 'fixed-offset',
      offsetMinutes: -330,
    })
    expect(parseLegacyOffsetTimeZone(-840)?.offsetMinutes).toBe(-840)
    expect(parseLegacyOffsetTimeZone(840)?.offsetMinutes).toBe(840)
    const zero = parseLegacyOffsetTimeZone(-0)
    expect(zero).toEqual({ kind: 'fixed-offset', offsetMinutes: 0 })
    expect(Object.is(zero?.offsetMinutes, 0)).toBe(true)
    expect(parseLegacyOffsetTimeZone(0)).toEqual({ kind: 'fixed-offset', offsetMinutes: 0 })

    for (const value of [
      -841,
      841,
      1.5,
      -0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '480',
      null,
      undefined,
      true,
      {},
    ]) {
      expect(parseLegacyOffsetTimeZone(value), String(value)).toBeNull()
    }
  })
})

describe('effective time zone object validation', () => {
  it('rejects malformed, empty, unknown and disallowed effective time zones consistently', () => {
    const invalidZones: unknown[] = [
      { kind: 'iana', name: '+08:00' },
      { kind: 'iana', name: '-05:30' },
      { kind: 'iana', name: 'EST' },
      { kind: 'iana', name: 'Etc/GMT+8' },
      { kind: 'iana', name: 'SystemV/EST5' },
      { kind: 'iana', name: 'systemv/est5edt' },
      { kind: 'iana', name: '' },
      { kind: 'iana', name: '   ' },
      { kind: 'iana', name: null },
      { kind: 'fixed-offset', offsetMinutes: 900 },
      { kind: 'fixed-offset', offsetMinutes: -841 },
      { kind: 'fixed-offset', offsetMinutes: 1.5 },
      { kind: 'unknown', name: 'UTC' },
      {},
      null,
      undefined,
      'UTC',
      [],
    ]
    for (const zone of invalidZones) {
      const invalid = zone as EffectiveTimeZone
      expect(() => zonedDateTimeAt(0, invalid), String(zone)).toThrow(RangeError)
      expect(() => localDateAt(0, invalid), String(zone)).toThrow(RangeError)
      expect(() => resolveLocalDateTime('2024-01-01', '00:00', invalid)).toThrow(RangeError)
      expect(() => localDayStart('2024-01-01', invalid)).toThrow(RangeError)
    }
  })

  it('accepts valid direct IANA, alias, UTC and fixed-offset objects', () => {
    const instant = Date.parse('2024-07-04T04:00:00Z')
    expect(zonedDateTimeAt(instant, { kind: 'iana', name: 'US/Eastern' })).toEqual(
      zonedDateTimeAt(instant, iana('America/New_York')),
    )
    expect(zonedDateTimeAt(instant, { kind: 'iana', name: 'UTC' })).toMatchObject({
      localDate: '2024-07-04',
      hour: 4,
      offsetMinutes: 0,
    })
    expect(
      resolveLocalDateTime('2024-01-01', '00:00', {
        kind: 'fixed-offset',
        offsetMinutes: -330,
      }).toISOString(),
    ).toBe('2024-01-01T05:30:00.000Z')
    expect(localDayStart('2024-01-01', { kind: 'iana', name: 'Asia/Shanghai' }).toISOString()).toBe(
      '2023-12-31T16:00:00.000Z',
    )
  })
})

describe('instant to local calendar date, wall clock and offset', () => {
  it('returns wall clock fields and offset for a normal instant', () => {
    expect(zonedDateTimeAt(Date.parse('2024-06-15T12:34:56.789Z'), iana('Asia/Shanghai'))).toEqual({
      localDate: '2024-06-15',
      year: 2024,
      month: 6,
      day: 15,
      hour: 20,
      minute: 34,
      second: 56,
      offsetMinutes: 480,
    })
    const utc = zonedDateTimeAt(Date.parse('2024-06-15T12:34:56.789Z'), UTC_TIME_ZONE)
    expect(utc).toEqual({
      localDate: '2024-06-15',
      year: 2024,
      month: 6,
      day: 15,
      hour: 12,
      minute: 34,
      second: 56,
      offsetMinutes: 0,
    })
    expect(Object.is(utc.offsetMinutes, 0)).toBe(true)
  })

  it('uses the offset in effect at the instant across DST', () => {
    const summer = zonedDateTimeAt(Date.parse('2024-07-04T04:00:00Z'), iana('America/New_York'))
    expect(summer).toMatchObject({
      localDate: '2024-07-04',
      hour: 0,
      minute: 0,
      second: 0,
      offsetMinutes: -240,
    })
    const winter = zonedDateTimeAt(Date.parse('2024-01-15T05:00:00Z'), iana('America/New_York'))
    expect(winter).toMatchObject({
      localDate: '2024-01-15',
      hour: 0,
      minute: 0,
      second: 0,
      offsetMinutes: -300,
    })
  })

  it('handles non-whole-hour offsets', () => {
    expect(zonedDateTimeAt(Date.parse('2024-01-01T18:15:00Z'), iana('Asia/Kathmandu'))).toEqual({
      localDate: '2024-01-02',
      year: 2024,
      month: 1,
      day: 2,
      hour: 0,
      minute: 0,
      second: 0,
      offsetMinutes: 345,
    })
    expect(zonedDateTimeAt(Date.parse('2024-01-01T18:30:00Z'), iana('Asia/Kolkata'))).toMatchObject(
      {
        localDate: '2024-01-02',
        hour: 0,
        offsetMinutes: 330,
      },
    )
  })

  it('handles UTC+14 and negative-offset time zones across the date line', () => {
    const beforeMidnight = zonedDateTimeAt(
      Date.parse('2023-12-31T09:59:59Z'),
      iana('Pacific/Kiritimati'),
    )
    expect(beforeMidnight).toMatchObject({
      localDate: '2023-12-31',
      hour: 23,
      minute: 59,
      second: 59,
      offsetMinutes: 840,
    })
    const newYear = zonedDateTimeAt(Date.parse('2023-12-31T10:00:00Z'), iana('Pacific/Kiritimati'))
    expect(newYear).toMatchObject({
      localDate: '2024-01-01',
      hour: 0,
      minute: 0,
      second: 0,
      offsetMinutes: 840,
    })
    const midway = zonedDateTimeAt(Date.parse('2024-01-01T10:00:00Z'), iana('Pacific/Midway'))
    expect(midway).toMatchObject({
      localDate: '2023-12-31',
      hour: 23,
      minute: 0,
      second: 0,
      offsetMinutes: -660,
    })
    expect(localDateAt(Date.parse('2024-01-01T10:00:00Z'), iana('Pacific/Midway'))).toBe(
      '2023-12-31',
    )
  })

  it('uses fixed offsets without applying DST rules and returns positive zero', () => {
    const shifted = zonedDateTimeAt(Date.parse('2024-03-10T05:00:00Z'), fixed(-330))
    expect(shifted).toEqual({
      localDate: '2024-03-09',
      year: 2024,
      month: 3,
      day: 9,
      hour: 23,
      minute: 30,
      second: 0,
      offsetMinutes: -330,
    })
    expect(zonedDateTimeAt(Date.parse('2024-01-01T00:00:00Z'), fixed(0))).toMatchObject({
      localDate: '2024-01-01',
      hour: 0,
      offsetMinutes: 0,
    })
    const zero = zonedDateTimeAt(Date.parse('2024-01-01T00:00:00Z'), fixed(0)).offsetMinutes
    expect(Object.is(zero, 0)).toBe(true)
    expect(zonedDateTimeAt(Date.parse('2024-01-01T00:00:00Z'), fixed(345))).toMatchObject({
      localDate: '2024-01-01',
      hour: 5,
      minute: 45,
      offsetMinutes: 345,
    })
  })

  it('handles leap years, year boundaries and pure date strings without host drift', () => {
    expect(localDateAt(Date.parse('2024-12-31T16:00:00Z'), iana('Asia/Shanghai'))).toBe(
      '2025-01-01',
    )
    expect(localDateAt(Date.parse('2024-12-31T16:00:00Z'), UTC_TIME_ZONE)).toBe('2024-12-31')
    expect(localDateAt(Date.parse('2024-02-29T12:00:00Z'), UTC_TIME_ZONE)).toBe('2024-02-29')
    expect(localDateAt(Date.parse('2024-02-29T04:00:00Z'), iana('America/Los_Angeles'))).toBe(
      '2024-02-28',
    )
  })

  it('rejects invalid instants and unsupported years', () => {
    expect(() => zonedDateTimeAt(new Date(Number.NaN), UTC_TIME_ZONE)).toThrow(RangeError)
    expect(() => zonedDateTimeAt(Number.POSITIVE_INFINITY, UTC_TIME_ZONE)).toThrow(RangeError)
    expect(() => zonedDateTimeAt(Number.NEGATIVE_INFINITY, UTC_TIME_ZONE)).toThrow(RangeError)
    expect(() => localDateAt(Number.NaN, fixed(0))).toThrow(RangeError)
    const yearZero = new Date(0)
    yearZero.setUTCFullYear(0, 0, 1)
    expect(() => zonedDateTimeAt(yearZero, UTC_TIME_ZONE)).toThrow(RangeError)
    const yearTenThousand = new Date(0)
    yearTenThousand.setUTCFullYear(10000, 0, 1)
    expect(() => zonedDateTimeAt(yearTenThousand, UTC_TIME_ZONE)).toThrow(RangeError)
  })
})

describe('resolving local date and HH:mm into a real instant', () => {
  it('resolves ordinary local times for IANA and fixed offsets', () => {
    expect(instantIso('2024-06-15', '12:34', iana('Asia/Shanghai'))).toBe(
      '2024-06-15T04:34:00.000Z',
    )
    expect(instantIso('2024-06-15', '12:34', fixed(330))).toBe('2024-06-15T07:04:00.000Z')
    expect(instantIso('2024-06-15', '12:34', UTC_TIME_ZONE)).toBe('2024-06-15T12:34:00.000Z')
    expect(instantIso('2024-01-01', '00:00', fixed(-840))).toBe('2024-01-01T14:00:00.000Z')
    expect(instantIso('2024-01-01', '00:00', fixed(840))).toBe('2023-12-31T10:00:00.000Z')
  })

  it('shifts nonexistent spring-forward times forward by the gap (New York 02:30 -> 03:30)', () => {
    const ny = iana('America/New_York')
    expect(instantIso('2024-03-10', '02:00', ny)).toBe('2024-03-10T07:00:00.000Z')
    expect(instantIso('2024-03-10', '02:30', ny)).toBe('2024-03-10T07:30:00.000Z')
    expect(instantIso('2024-03-10', '02:59', ny)).toBe('2024-03-10T07:59:00.000Z')
    expect(zonedDateTimeAt(resolveLocalDateTime('2024-03-10', '02:30', ny), ny)).toMatchObject({
      localDate: '2024-03-10',
      hour: 3,
      minute: 30,
      offsetMinutes: -240,
    })
    expect(instantIso('2024-03-10', '01:59', ny)).toBe('2024-03-10T06:59:00.000Z')
    expect(instantIso('2024-03-10', '03:00', ny)).toBe('2024-03-10T07:00:00.000Z')
  })

  it('returns the first occurrence for fall-back overlaps (New York 01:30)', () => {
    const ny = iana('America/New_York')
    const first = resolveLocalDateTime('2024-11-03', '01:30', ny)
    expect(first.toISOString()).toBe('2024-11-03T05:30:00.000Z')
    expect(zonedDateTimeAt(first, ny)).toMatchObject({ hour: 1, minute: 30, offsetMinutes: -240 })
    const second = new Date('2024-11-03T06:30:00.000Z')
    expect(zonedDateTimeAt(second, ny)).toMatchObject({
      localDate: '2024-11-03',
      hour: 1,
      minute: 30,
      offsetMinutes: -300,
    })
    expect(instantIso('2024-11-03', '01:00', ny)).toBe('2024-11-03T05:00:00.000Z')
    expect(instantIso('2024-11-03', '02:00', ny)).toBe('2024-11-03T07:00:00.000Z')
  })

  it('handles Lord Howe 30-minute DST gaps and overlaps', () => {
    const lordHowe = iana('Australia/Lord_Howe')
    expect(instantIso('2024-10-06', '02:00', lordHowe)).toBe('2024-10-05T15:30:00.000Z')
    expect(instantIso('2024-10-06', '02:15', lordHowe)).toBe('2024-10-05T15:45:00.000Z')
    expect(
      zonedDateTimeAt(resolveLocalDateTime('2024-10-06', '02:15', lordHowe), lordHowe),
    ).toMatchObject({
      localDate: '2024-10-06',
      hour: 2,
      minute: 45,
      offsetMinutes: 660,
    })
    const first = resolveLocalDateTime('2024-04-07', '01:45', lordHowe)
    expect(first.toISOString()).toBe('2024-04-06T14:45:00.000Z')
    expect(zonedDateTimeAt(first, lordHowe)).toMatchObject({
      hour: 1,
      minute: 45,
      offsetMinutes: 660,
    })
    const second = new Date('2024-04-06T15:15:00.000Z')
    expect(zonedDateTimeAt(second, lordHowe)).toMatchObject({
      hour: 1,
      minute: 45,
      offsetMinutes: 630,
    })
    expect(zonedDateTimeAt(Date.parse('2024-07-01T00:00:00Z'), lordHowe)).toMatchObject({
      hour: 10,
      minute: 30,
      offsetMinutes: 630,
    })
  })

  it('finds the true day start when a gap crosses midnight (Toronto 1919)', () => {
    for (const name of ['America/Toronto', 'America/Nassau', 'Canada/Eastern']) {
      const zone = iana(name)
      const boundary = localDayStart('1919-03-31', zone)
      expect(boundary.toISOString(), name).toBe('1919-03-31T04:30:00.000Z')
      expect(localDateAt(boundary.getTime() - 1, zone), name).toBe('1919-03-30')
      expect(localDateAt(boundary, zone), name).toBe('1919-03-31')
      expect(zonedDateTimeAt(boundary, zone), name).toMatchObject({
        localDate: '1919-03-31',
        year: 1919,
        month: 3,
        day: 31,
        hour: 0,
        minute: 30,
        second: 0,
        offsetMinutes: -240,
      })
      expect(localDayStart('1919-04-01', zone).getTime() - boundary.getTime(), name).toBe(
        23.5 * 60 * 60 * 1000,
      )
      expect(instantIso('1919-03-31', '00:00', zone), name).toBe('1919-03-31T05:00:00.000Z')
      expect(instantIso('1919-03-30', '23:45', zone), name).toBe('1919-03-31T04:45:00.000Z')
    }
  })

  it('distinguishes a midnight gap day boundary from the previous day', () => {
    const saoPaulo = iana('America/Sao_Paulo')
    const start = localDayStart('2018-11-04', saoPaulo)
    expect(start.toISOString()).toBe('2018-11-04T03:00:00.000Z')
    expect(zonedDateTimeAt(start, saoPaulo)).toMatchObject({
      localDate: '2018-11-04',
      hour: 1,
      minute: 0,
      offsetMinutes: -120,
    })
    expect(localDayStart('2018-11-03', saoPaulo).toISOString()).toBe('2018-11-03T03:00:00.000Z')
    expect(localDayStart('2018-11-05', saoPaulo).toISOString()).toBe('2018-11-05T02:00:00.000Z')
    const dayLength =
      localDayStart('2018-11-05', saoPaulo).getTime() -
      localDayStart('2018-11-04', saoPaulo).getTime()
    expect(dayLength).toBe(23 * 60 * 60 * 1000)
  })

  it('handles midnight transitions in both directions for local day starts', () => {
    const havana = iana('America/Havana')
    const fallStart = localDayStart('2024-11-03', havana)
    expect(fallStart.toISOString()).toBe('2024-11-03T04:00:00.000Z')
    expect(zonedDateTimeAt(fallStart, havana)).toMatchObject({
      localDate: '2024-11-03',
      hour: 0,
      minute: 0,
      offsetMinutes: -240,
    })
    expect(localDayStart('2024-11-04', havana).getTime() - fallStart.getTime()).toBe(
      25 * 60 * 60 * 1000,
    )
    const spring = resolveLocalDateTime('2024-03-10', '00:00', havana)
    expect(spring.toISOString()).toBe('2024-03-10T05:00:00.000Z')
    expect(zonedDateTimeAt(spring, havana)).toMatchObject({
      localDate: '2024-03-10',
      hour: 1,
      minute: 0,
      offsetMinutes: -240,
    })
  })

  it('shifts whole-day gaps forward without looping and keeps the local date pure', () => {
    const apia = iana('Pacific/Apia')
    expect(instantIso('2011-12-30', '00:00', apia)).toBe('2011-12-30T10:00:00.000Z')
    const noon = resolveLocalDateTime('2011-12-30', '12:00', apia)
    expect(noon.toISOString()).toBe('2011-12-30T22:00:00.000Z')
    expect(zonedDateTimeAt(noon, apia)).toMatchObject({
      localDate: '2011-12-31',
      hour: 12,
      minute: 0,
      offsetMinutes: 840,
    })
    expect(localDateAt(Date.parse('2011-12-30T10:00:00Z'), apia)).toBe('2011-12-31')
    expect(localDayStart('2011-12-30', apia).toISOString()).toBe('2011-12-30T10:00:00.000Z')
    expect(localDayStart('2011-12-31', apia).toISOString()).toBe('2011-12-30T10:00:00.000Z')
    expect(addLocalDays('2011-12-29', 1)).toBe('2011-12-30')
    expect(addLocalDays('2011-12-29', 2)).toBe('2011-12-31')
  })

  it('crosses midnight and new year correctly in positive and negative zones', () => {
    expect(instantIso('2025-01-01', '00:00', iana('Asia/Shanghai'))).toBe(
      '2024-12-31T16:00:00.000Z',
    )
    expect(instantIso('2024-12-31', '23:30', iana('America/Los_Angeles'))).toBe(
      '2025-01-01T07:30:00.000Z',
    )
    expect(instantIso('2024-01-02', '00:00', iana('Pacific/Kiritimati'))).toBe(
      '2024-01-01T10:00:00.000Z',
    )
    expect(instantIso('2024-01-01', '00:00', iana('Pacific/Midway'))).toBe(
      '2024-01-01T11:00:00.000Z',
    )
    const roundTrip = resolveLocalDateTime('2024-02-29', '12:00', iana('America/New_York'))
    expect(localDateAt(roundTrip, iana('America/New_York'))).toBe('2024-02-29')
  })

  it('derives tomorrow from the local calendar date instead of adding 24 hours', () => {
    const ny = iana('America/New_York')
    const springStart = localDayStart('2024-03-10', ny)
    const springNext = localDayStart(addLocalDays('2024-03-10', 1), ny)
    expect(addLocalDays('2024-03-10', 1)).toBe('2024-03-11')
    expect(springNext.getTime() - springStart.getTime()).toBe(23 * 60 * 60 * 1000)
    const fallStart = localDayStart('2024-11-03', ny)
    const fallNext = localDayStart(addLocalDays('2024-11-03', 1), ny)
    expect(addLocalDays('2024-11-03', 1)).toBe('2024-11-04')
    expect(fallNext.getTime() - fallStart.getTime()).toBe(25 * 60 * 60 * 1000)
  })

  it('supports valid extreme years 1, 99 and 9999', () => {
    expect(instantIso('0001-01-01', '00:00', UTC_TIME_ZONE)).toBe('0001-01-01T00:00:00.000Z')
    expect(instantIso('0099-12-31', '23:59', UTC_TIME_ZONE)).toBe('0099-12-31T23:59:00.000Z')
    expect(instantIso('9999-12-31', '23:59', UTC_TIME_ZONE)).toBe('9999-12-31T23:59:00.000Z')
    expect(zonedDateTimeAt(utcInstant(1, 1, 1), UTC_TIME_ZONE)).toMatchObject({
      localDate: '0001-01-01',
      year: 1,
      hour: 0,
    })
    expect(zonedDateTimeAt(utcInstant(99, 12, 31, 23, 59, 59), UTC_TIME_ZONE)).toMatchObject({
      localDate: '0099-12-31',
      year: 99,
      hour: 23,
      minute: 59,
      second: 59,
    })
    expect(zonedDateTimeAt(utcInstant(9999, 12, 31, 23, 59, 59), UTC_TIME_ZONE)).toMatchObject({
      localDate: '9999-12-31',
      year: 9999,
      hour: 23,
      minute: 59,
      second: 59,
    })
    expect(addLocalDays('0001-01-01', 1)).toBe('0001-01-02')
    expect(addLocalDays('0099-12-31', 1)).toBe('0100-01-01')
    expect(addLocalDays('9999-12-30', 1)).toBe('9999-12-31')
    for (const year of ['0001', '0099', '9999']) {
      for (const name of ['UTC', 'Asia/Shanghai', 'America/New_York', 'Pacific/Kiritimati']) {
        const zone = iana(name)
        const date = `${year}-06-15`
        const resolved = resolveLocalDateTime(date, '12:34', zone)
        expect(zonedDateTimeAt(resolved, zone), `${name} ${date}`).toMatchObject({
          localDate: date,
          hour: 12,
          minute: 34,
          second: 0,
        })
        expect(localDayStart(date, zone).getTime(), `${name} ${date}`).toBeLessThanOrEqual(
          resolved.getTime(),
        )
      }
    }
  })

  it('supports leap years and rejects impossible or malformed dates and times', () => {
    expect(addLocalDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addLocalDays('2024-02-29', 1)).toBe('2024-03-01')
    expect(addLocalDays('2023-02-28', 1)).toBe('2023-03-01')
    expect(addLocalDays('2000-02-28', 1)).toBe('2000-02-29')
    expect(addLocalDays('1900-02-28', 1)).toBe('1900-03-01')
    expect(addLocalDays('2024-12-31', 1)).toBe('2025-01-01')
    expect(addLocalDays('2025-01-01', -1)).toBe('2024-12-31')
    expect(addLocalDays('2024-03-01', -1)).toBe('2024-02-29')

    for (const date of [
      '2024-02-30',
      '2023-02-29',
      '1900-02-29',
      '2024-13-01',
      '2024-00-10',
      '2024-01-00',
      '2024-04-31',
      '0000-01-01',
      '2024-1-01',
      '2024-01-01 ',
      '',
    ]) {
      expect(() => resolveLocalDateTime(date, '09:00', UTC_TIME_ZONE), date).toThrow(RangeError)
      expect(() => addLocalDays(date, 1), date).toThrow(RangeError)
    }
    for (const time of [
      '24:00',
      '9:00',
      '09:60',
      '12:60',
      '09:00:00',
      ' 09:00',
      '09:00 ',
      '',
      'ab:cd',
    ]) {
      expect(() => resolveLocalDateTime('2024-01-01', time, UTC_TIME_ZONE), time).toThrow(
        RangeError,
      )
    }
    for (const days of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 4_000_001, -4_000_001]) {
      expect(() => addLocalDays('2024-01-01', days), String(days)).toThrow(RangeError)
    }
    expect(() => addLocalDays('9999-12-31', 1)).toThrow(RangeError)
    expect(() => addLocalDays('0001-01-01', -1)).toThrow(RangeError)
  })

  it('produces identical results regardless of the host TZ', () => {
    const ny = iana('America/New_York')
    const snapshot = () => ({
      wall: zonedDateTimeAt(Date.parse('2024-03-10T07:00:00Z'), ny),
      gap: instantIso('2024-03-10', '02:30', ny),
      overlap: instantIso('2024-11-03', '01:30', ny),
      localDate: localDateAt(Date.parse('2024-01-01T10:00:00Z'), iana('Pacific/Kiritimati')),
      nextDate: addLocalDays('2024-02-29', 1),
      dayStart: localDayStart('2024-03-11', ny).toISOString(),
      fixed: zonedDateTimeAt(Date.parse('2024-01-01T00:00:00Z'), fixed(345)),
      apia: instantIso('2011-12-30', '12:00', iana('Pacific/Apia')),
    })
    const originalTz = process.env.TZ
    try {
      const results = ['UTC', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati'].map(
        (hostTz) => {
          process.env.TZ = hostTz
          return snapshot()
        },
      )
      expect(results[1]).toEqual(results[0])
      expect(results[2]).toEqual(results[0])
      expect(results[3]).toEqual(results[0])
      expect(results[0].gap).toBe('2024-03-10T07:30:00.000Z')
      expect(results[0].overlap).toBe('2024-11-03T05:30:00.000Z')
    } finally {
      if (originalTz === undefined) delete process.env.TZ
      else process.env.TZ = originalTz
    }
  })
})
